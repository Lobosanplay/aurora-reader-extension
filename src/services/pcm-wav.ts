export const CAPTURE_SECONDS = 20;
export const OUTPUT_RATE = 16_000;
export const MAX_WAV_BYTES = 5_000_000;

// Mono, 16-bit little-endian PCM. Bounded below the server's 60s/5MB ceiling.
export function encodePcmWav(frames: Float32Array[], inputRate: number): Blob {
  if (!Number.isFinite(inputRate) || inputRate < 8_000 || inputRate > 192_000) throw new Error('Unsupported microphone sample rate.');
  const count = frames.reduce((total, frame) => total + frame.length, 0);
  if (!count || count > inputRate * CAPTURE_SECONDS) throw new Error('Recording is empty or too long.');
  const outputCount = Math.ceil(count * OUTPUT_RATE / inputRate);
  const byteLength = 44 + outputCount * 2;
  if (byteLength > MAX_WAV_BYTES) throw new Error('Recording exceeds the upload limit.');
  const input = new Float32Array(count);
  let offset = 0;
  for (const frame of frames) { input.set(frame, offset); offset += frame.length; }
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  const label = (start: number, value: string): void => {
    for (let index = 0; index < value.length; index++) view.setUint8(start + index, value.charCodeAt(index));
  };
  label(0, 'RIFF'); view.setUint32(4, byteLength - 8, true); label(8, 'WAVE');
  label(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, OUTPUT_RATE, true);
  view.setUint32(28, OUTPUT_RATE * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); label(36, 'data'); view.setUint32(40, outputCount * 2, true);
  for (let index = 0; index < outputCount; index++) {
    const source = index * inputRate / OUTPUT_RATE;
    const first = Math.floor(source);
    const sample = input[first] * (1 - (source - first)) + (input[Math.min(first + 1, count - 1)] ?? input[first]) * (source - first);
    const bounded = Math.max(-1, Math.min(1, Number.isFinite(sample) ? sample : 0));
    view.setInt16(44 + index * 2, bounded < 0 ? Math.round(bounded * 32768) : Math.round(bounded * 32767), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
