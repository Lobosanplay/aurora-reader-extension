import { AudioRecorder } from './audio-recorder';
import { BackgroundApi } from './messaging';
import { CAPTURE_SECONDS } from './pcm-wav';
import { useReaderStore } from '../stores/reader-store';
import { ApiClientError } from './api-errors';

export class VoiceSession {
  private readonly recorder = new AudioRecorder();
  private controller: AbortController | null = null;
  private clip: Blob | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: () => void;
  private disposed = false;

  constructor(private readonly api: Pick<BackgroundApi, 'transcribe'> = new BackgroundApi()) {
    this.unsubscribe = useReaderStore.subscribe((state, previous) => {
      if (state.sessionId !== previous.sessionId || state.voiceOperation !== previous.voiceOperation) this.cleanup();
    });
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    const state = useReaderStore.getState();
    const operation = state.beginVoice();
    if (!operation) return;
    const session = state.sessionId;
    const valid = (): boolean => {
      const current = useReaderStore.getState();
      return !this.disposed && current.sessionId === session && current.voiceOperation === operation;
    };
    try {
      await this.recorder.start(() => { if (valid()) this.finish(); }, () => {
        if (!valid() || useReaderStore.getState().voiceStatus !== 'recording') return;
        this.cleanup();
        useReaderStore.getState().voiceFailed(operation, 'The microphone disconnected. Reconnect it and try again.');
      });
      if (!valid()) { this.recorder.cancel(); return; }
      useReaderStore.getState().voiceStarted(operation);
      this.timer = setTimeout(() => { if (valid()) this.finish(); }, CAPTURE_SECONDS * 1000);
    } catch (error) {
      if (valid()) useReaderStore.getState().voiceFailed(operation,
        error instanceof Error ? error.message : 'Unable to start the microphone.');
    }
  }

  finish(): void {
    const state = useReaderStore.getState();
    if (state.voiceStatus !== 'recording') return;
    try {
      this.clip = this.recorder.stop();
      state.voiceRecorded(state.voiceOperation);
    } catch {
      this.clip = null;
      state.voiceFailed(state.voiceOperation, 'Recording was empty or could not be encoded. Try again.');
    } finally {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async upload(): Promise<string | null> {
    const state = useReaderStore.getState();
    if (!this.clip || state.voiceStatus !== 'awaiting_consent' || this.disposed) return null;
    const { sessionId, voiceOperation } = state;
    const clip = this.clip;
    this.clip = null;
    const controller = new AbortController();
    this.controller = controller;
    state.voiceUploading(voiceOperation);
    const valid = (): boolean => {
      const current = useReaderStore.getState();
      return !this.disposed && !controller.signal.aborted && current.sessionId === sessionId &&
        current.voiceOperation === voiceOperation && current.voiceStatus === 'transcribing';
    };
    try {
      const response = await this.api.transcribe(clip, { signal: controller.signal });
      if (!valid()) return null;
      useReaderStore.getState().voiceTranscribed(voiceOperation);
      return response.text;
    } catch (error) {
      if (valid()) useReaderStore.getState().voiceFailed(voiceOperation,
        error instanceof ApiClientError
          ? error.category === 'provider_unavailable' ? 'Transcription provider unavailable. Type your question instead.'
            : error.category === 'timeout' || error.category === 'provider_timeout'
              ? 'Transcription timed out. Try again or type your question.'
              : error.category === 'validation' ? 'The server rejected this recording. Try again.'
                : 'Transcription failed. Check the backend or type your question.'
          : 'Transcription failed. Try again or type your question.');
      return null;
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  cancel(): void { useReaderStore.getState().cancelVoice(); }

  private cleanup(): void {
    this.recorder.cancel();
    this.controller?.abort();
    this.controller = null;
    this.clip = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  dispose(): void {
    this.disposed = true;
    this.cleanup();
    this.unsubscribe();
    if (useReaderStore.getState().voiceStatus !== 'idle') useReaderStore.getState().cancelVoice();
  }
}
