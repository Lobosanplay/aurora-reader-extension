import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioRecorder } from '../src/services/audio-recorder';

class FakeContext {
  sampleRate = 48_000;
  state = 'running';
  destination = {} as AudioNode;
  processor = { onaudioprocess: null as ((event: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null,
    connect: vi.fn(), disconnect: vi.fn() };
  source = { connect: vi.fn(), disconnect: vi.fn() };
  sink = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  createMediaStreamSource = vi.fn(() => this.source);
  createScriptProcessor = vi.fn(() => this.processor);
  createGain = vi.fn(() => this.sink);
  resume = vi.fn().mockResolvedValue(undefined);
  close = vi.fn().mockResolvedValue(undefined);
}

describe('microphone recorder cleanup', () => {
  let context: FakeContext;
  let stopTrack: ReturnType<typeof vi.fn>;
  let getUserMedia: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    context = new FakeContext();
    stopTrack = vi.fn();
    getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    vi.stubGlobal('AudioContext', vi.fn(() => context));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  });
  afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaDevices'); });

  it('uses explicit audio capture, stops tracks and emits PCM on Stop', async () => {
    const recorder = new AudioRecorder();
    await recorder.start(vi.fn());
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1 }, video: false });
    expect(context.sink.gain.value).toBe(0);
    context.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(.25) } });
    const audio = recorder.stop();
    expect(audio.type).toBe('audio/wav');
    expect(audio.size).toBeGreaterThan(44);
    expect(stopTrack).toHaveBeenCalled();
    expect(context.processor.onaudioprocess).toBeNull();
    expect(context.close).toHaveBeenCalled();
    expect(() => recorder.stop()).toThrow();
  });
  it('releases late permission grants after cancellation without starting processing', async () => {
    let grant!: (value: { getTracks: () => { stop: () => void }[] }) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const recorder = new AudioRecorder();
    const start = recorder.start(vi.fn());
    recorder.cancel();
    grant({ getTracks: () => [{ stop: stopTrack }] });
    await expect(start).rejects.toThrow('cancelled');
    expect(stopTrack).toHaveBeenCalled();
    expect(context.createMediaStreamSource).not.toHaveBeenCalled();
  });
  it('does not allow duplicate permission prompts or let an old grant cancel a new recording', async () => {
    let grant!: (value: { getTracks: () => { stop: () => void }[] }) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const recorder = new AudioRecorder();
    const pending = recorder.start(vi.fn());
    await expect(recorder.start(vi.fn())).rejects.toThrow('already active');
    recorder.cancel();
    await recorder.start(vi.fn());
    grant({ getTracks: () => [{ stop: vi.fn() }] });
    await expect(pending).rejects.toThrow('cancelled');
    context.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048) } });
    expect(recorder.stop().size).toBeGreaterThan(44);
  });
  it('reports denied permission and unavailable APIs without keeping tracks', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    await expect(new AudioRecorder().start(vi.fn())).rejects.toThrow('denied');
    Reflect.deleteProperty(navigator, 'mediaDevices');
    await expect(new AudioRecorder().start(vi.fn())).rejects.toThrow('unavailable');
  });
  it('releases tracks when audio processing fails to start', async () => {
    context.state = 'suspended';
    await expect(new AudioRecorder().start(vi.fn())).rejects.toThrow('blocked');
    expect(stopTrack).toHaveBeenCalled();
  });
  it('signals the duration limit and caps samples even if the next frame extends past it', async () => {
    const onLimit = vi.fn();
    const recorder = new AudioRecorder();
    await recorder.start(onLimit);
    context.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(48_000 * 20 + 10) } });
    await Promise.resolve();
    expect(onLimit).toHaveBeenCalledOnce();
    expect(recorder.stop().size).toBeLessThanOrEqual(44 + 16_000 * 20 * 2);
  });
  it('notifies when the microphone track ends and detaches its listener on cancellation', async () => {
    const track = new EventTarget() as EventTarget & { stop: ReturnType<typeof vi.fn> };
    track.stop = vi.fn();
    getUserMedia.mockResolvedValueOnce({ getTracks: () => [track] });
    const onEnded = vi.fn();
    const recorder = new AudioRecorder();
    await recorder.start(vi.fn(), onEnded);
    track.dispatchEvent(new Event('ended'));
    expect(onEnded).toHaveBeenCalledOnce();
    recorder.cancel();
    track.dispatchEvent(new Event('ended'));
    expect(onEnded).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
  });
});
