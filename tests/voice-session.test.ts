import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReaderStore } from '../src/stores/reader-store';

const recorder = vi.hoisted(() => ({
  start: vi.fn(), stop: vi.fn(), cancel: vi.fn()
}));
vi.mock('../src/services/audio-recorder', () => ({
  AudioRecorder: class { start = recorder.start; stop = recorder.stop; cancel = recorder.cancel; }
}));
import { VoiceSession } from '../src/services/voice-session';

const article = { url: 'https://example.test/article', title: 'Article', language: 'en',
  chunks: [{ id: 'one', index: 0, originalText: 'A passage.' }] };
const clip = new Blob(['RIFF audio'], { type: 'audio/wav' });

describe('voice transcription session', () => {
  let session: VoiceSession;
  let transcribe: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.clearAllMocks();
    recorder.start.mockResolvedValue(undefined);
    recorder.stop.mockReturnValue(clip);
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument(article);
    useReaderStore.getState().started(0);
    transcribe = vi.fn().mockResolvedValue({ text: 'What happened?', language: 'en' });
    session = new VoiceSession({ transcribe });
  });
  afterEach(() => session.dispose());

  it('records after a gesture, holds audio locally until consent, and preserves the checkpoint', async () => {
    await session.start();
    expect(useReaderStore.getState()).toMatchObject({ voiceStatus: 'recording', status: 'paused', chunkIndex: 0 });
    session.finish();
    expect(recorder.stop).toHaveBeenCalledOnce();
    expect(transcribe).not.toHaveBeenCalled();
    expect(useReaderStore.getState().voiceStatus).toBe('awaiting_consent');
    expect(await session.upload()).toBe('What happened?');
    expect(transcribe).toHaveBeenCalledWith(clip, { signal: expect.any(AbortSignal) });
    expect(useReaderStore.getState()).toMatchObject({ voiceStatus: 'idle', questionStatus: 'idle', chunkIndex: 0 });
  });

  it('discarding audio, Stop and same-URL replacement invalidate consent and requests', async () => {
    await session.start();
    session.finish();
    session.cancel();
    expect(await session.upload()).toBeNull();
    expect(transcribe).not.toHaveBeenCalled();
    await session.start();
    session.finish();
    let resolve!: (value: { text: string; language: string }) => void;
    transcribe.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = session.upload();
    const signal = transcribe.mock.calls[0][1].signal as AbortSignal;
    useReaderStore.getState().stop();
    expect(signal.aborted).toBe(true);
    resolve({ text: 'Stale', language: 'en' });
    expect(await pending).toBeNull();
    await session.start();
    session.finish();
    const second = session.upload();
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({ ...article, title: 'Replacement' });
    expect(await second).toBeNull();
    expect(useReaderStore.getState().voiceStatus).toBe('idle');
  });

  it('cancels a pending permission request on Stop and ignores the late grant', async () => {
    let grant!: () => void;
    recorder.start.mockImplementationOnce(() => new Promise<void>((resolve) => { grant = resolve; }));
    const pending = session.start();
    expect(useReaderStore.getState().voiceStatus).toBe('requesting');
    useReaderStore.getState().stop();
    grant();
    await pending;
    expect(useReaderStore.getState().voiceStatus).toBe('idle');
    expect(recorder.cancel).toHaveBeenCalled();
  });

  it('reports failure without retaining a clip or asking a question', async () => {
    recorder.start.mockRejectedValueOnce(new Error('Microphone access was denied.'));
    await session.start();
    expect(useReaderStore.getState()).toMatchObject({ voiceStatus: 'error',
      voiceError: 'Microphone access was denied.', questionStatus: 'idle' });
    await session.start();
    session.finish();
    transcribe.mockRejectedValueOnce(new Error('server details'));
    expect(await session.upload()).toBeNull();
    expect(useReaderStore.getState().voiceError).not.toContain('server details');
    expect(useReaderStore.getState().questionStatus).toBe('idle');
  });
  it('stops recording and shows an error when the microphone disconnects', async () => {
    await session.start();
    const onEnded = recorder.start.mock.calls[0][1] as () => void;
    onEnded();
    expect(recorder.cancel).toHaveBeenCalled();
    expect(useReaderStore.getState()).toMatchObject({
      voiceStatus: 'error', voiceError: 'The microphone disconnected. Reconnect it and try again.'
    });
    expect(await session.upload()).toBeNull();
    expect(transcribe).not.toHaveBeenCalled();
  });
  it('clears the duration timer when WAV encoding fails', async () => {
    vi.useFakeTimers();
    try {
      recorder.stop.mockImplementationOnce(() => { throw new Error('invalid audio'); });
      await session.start();
      expect(vi.getTimerCount()).toBe(1);
      session.finish();
      expect(vi.getTimerCount()).toBe(0);
      expect(useReaderStore.getState().voiceStatus).toBe('error');
    } finally {
      vi.useRealTimers();
    }
  });
});
