import { describe, expect, it } from 'vitest';
import { CAPTURE_SECONDS, encodePcmWav, OUTPUT_RATE } from '../src/services/pcm-wav';

describe('bounded PCM WAV encoding', () => {
  it('writes a real mono 16-bit RIFF/WAVE payload and resamples to 16 kHz', async () => {
    const audio = encodePcmWav([new Float32Array([0, 1, -1, .5])], 32_000);
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(audio);
    });
    const view = new DataView(buffer);
    const four = (at: number): string => String.fromCharCode(...new Uint8Array(view.buffer, at, 4));
    expect(audio.type).toBe('audio/wav');
    expect(four(0)).toBe('RIFF');
    expect(four(8)).toBe('WAVE');
    expect(four(12)).toBe('fmt ');
    expect(four(36)).toBe('data');
    expect(view.getUint32(4, true)).toBe(audio.size - 8);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(OUTPUT_RATE);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(audio.size - 44);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(-32768);
  });
  it('rejects empty, invalid-rate and over-limit recordings', () => {
    expect(() => encodePcmWav([], 48_000)).toThrow();
    expect(() => encodePcmWav([new Float32Array(1)], 0)).toThrow();
    expect(() => encodePcmWav([new Float32Array(8_000 * CAPTURE_SECONDS + 1)], 8_000)).toThrow();
  });
});
