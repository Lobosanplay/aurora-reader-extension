import { CAPTURE_SECONDS, encodePcmWav } from './pcm-wav';

export class AudioRecorder {
  private generation = 0;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private tracks: MediaStreamTrack[] = [];
  private trackEnded: (() => void) | null = null;
  private frames: Float32Array[] = [];
  private count = 0;
  private active = false;
  private requesting = false;

  async start(onLimit: () => void, onEnded: () => void = () => undefined): Promise<void> {
    if (this.active || this.requesting || this.stream) throw new Error('A recording is already active.');
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      throw new Error('Microphone capture is unavailable in this browser.');
    }
    const token = ++this.generation;
    this.requesting = true;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      if (token !== this.generation) throw new Error('Recording cancelled.');
      context = new AudioContext();
      // ScriptProcessor is supported in Chromium but deprecated. No remote
      // AudioWorklet code or extra MV3 entrypoint is introduced for this MVP.
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(2048, 1, 1);
      const sink = context.createGain();
      sink.gain.value = 0;
      processor.onaudioprocess = (event) => {
        if (!this.active || token !== this.generation) return;
        const input = event.inputBuffer.getChannelData(0);
        const available = Math.max(0, Math.floor(context!.sampleRate * CAPTURE_SECONDS) - this.count);
        if (available) {
          const frame = input.slice(0, available);
          this.frames.push(frame);
          this.count += frame.length;
        }
        if (input.length >= available) queueMicrotask(() => {
          if (token === this.generation && this.active) onLimit();
        });
      };
      source.connect(processor);
      processor.connect(sink);
      sink.connect(context.destination);
      this.stream = stream;
      this.context = context;
      this.source = source;
      this.processor = processor;
      this.sink = sink;
      this.tracks = stream.getTracks();
      this.trackEnded = () => {
        if (token === this.generation && this.active) onEnded();
      };
      this.tracks.forEach((track) => track.addEventListener?.('ended', this.trackEnded!));
      await context.resume();
      if (token !== this.generation) throw new Error('Recording cancelled.');
      if (context.state !== 'running') throw new Error('The browser blocked microphone audio processing.');
      if (this.tracks.some((track) => track.readyState === 'ended')) {
        throw new Error('The microphone disconnected. Reconnect it and try again.');
      }
      this.requesting = false;
      this.active = true;
    } catch (error) {
      const cancelled = token !== this.generation;
      stream?.getTracks().forEach((track) => track.stop());
      if (context) void context.close().catch(() => undefined);
      if (!cancelled) this.release();
      if (cancelled) throw new Error('Recording cancelled.');
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        throw new Error('Microphone access was denied. Allow it for this page and try again.');
      }
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        throw new Error('No microphone was found.');
      }
      throw error instanceof Error ? error : new Error('Unable to start the microphone.');
    }
  }

  stop(): Blob {
    if (!this.active || !this.context) throw new Error('No recording is in progress.');
    const frames = this.frames;
    const rate = this.context.sampleRate;
    this.release();
    return encodePcmWav(frames, rate);
  }

  cancel(): void { this.release(); }

  private release(): void {
    this.generation++;
    this.active = false;
    this.requesting = false;
    if (this.processor) this.processor.onaudioprocess = null;
    this.source?.disconnect();
    this.processor?.disconnect();
    this.sink?.disconnect();
    if (this.trackEnded) this.tracks.forEach((track) => track.removeEventListener?.('ended', this.trackEnded!));
    this.tracks = [];
    this.trackEnded = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.context) void this.context.close().catch(() => undefined);
    this.stream = null;
    this.context = null;
    this.source = null;
    this.processor = null;
    this.sink = null;
    this.frames = [];
    this.count = 0;
  }
}
