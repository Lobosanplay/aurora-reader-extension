import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

class Utterance {
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onpause: (() => void) | null = null;
  onresume: (() => void) | null = null;
  constructor(readonly text: string) {}
}

class AudioContextStub {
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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('voice journey through widget and worker messaging', () => {
  it('separates both uploads and resumes only after answer playback and an explicit click', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:8000');
    vi.stubEnv('VITE_TRANSLATION_LANGUAGES', 'en,es');
    const [{ AssistantWidget }, { useReaderStore }] = await Promise.all([
      import('../src/components/AssistantWidget'), import('../src/stores/reader-store')
    ]);
    const context = new AudioContextStub();
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.stubGlobal('AudioContext', vi.fn(() => context));
    // jsdom's Blob lacks arrayBuffer; real Chromium implements it.
    vi.stubGlobal('Blob', class extends Blob {
      arrayBuffer(): Promise<ArrayBuffer> {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(this);
        });
      }
    });
    const spoken: Utterance[] = [];
    const synth = { getVoices: () => [], speak: vi.fn((utterance: Utterance) => { spoken.push(utterance); }),
      cancel: vi.fn() };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
    vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
    const sendMessage = vi.fn(async (message: { action: string; operation?: string; requestId: string;
      payload?: { bytes?: number[]; question?: string; context?: { current_chunk?: string } } }) => {
      if (message.action !== 'AURORA_API_REQUEST') throw new Error('Unexpected cancellation.');
      if (message.operation === 'transcribe') {
        expect(message.payload?.bytes?.slice(0, 4)).toEqual([82, 73, 70, 70]);
        expect(message.payload?.question).toBeUndefined();
        return { requestId: message.requestId, ok: true, data: { text: 'What is next?', language: 'en' } };
      }
      if (message.operation === 'ask') {
        expect(message.payload).toMatchObject({ question: 'What happens next?',
          context: { current_chunk: 'Second passage.' } });
        expect(message.payload?.bytes).toBeUndefined();
        return { requestId: message.requestId, ok: true,
          data: { answer: 'A short answer.', source: 'page', context_sufficient: true } };
      }
      throw new Error('Unexpected operation.');
    });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({ url: 'https://example.test/story', title: 'Story', language: 'en',
      chunks: [{ id: 'one', index: 0, originalText: 'First passage.' },
        { id: 'two', index: 1, originalText: 'Second passage.' }] });
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const mount = document.createElement('div');
    shadow.append(mount);
    document.body.append(host);
    const root = createRoot(mount);
    const click = (selector: string): void => {
      const button = shadow.querySelector<HTMLButtonElement>(selector);
      expect(button, selector).not.toBeNull();
      flushSync(() => button!.click());
    };
    try {
      flushSync(() => root.render(<AssistantWidget onClose={vi.fn()} onRetry={vi.fn()} />));
      click('.aurora-controls .aurora-primary');
      spoken[0].onstart?.();
      spoken[0].onend?.();
      expect(useReaderStore.getState()).toMatchObject({ pendingIndex: 1, chunkIndex: 0 });
      click('.aurora-voice > button');
      await vi.waitFor(() => expect(useReaderStore.getState().voiceStatus).toBe('recording'));
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(synth.cancel).toHaveBeenCalled();
      context.processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(.25) } });
      click('.aurora-voice [role="group"] > button');
      expect(stopTrack).toHaveBeenCalledOnce();
      expect(sendMessage).not.toHaveBeenCalled();
      click('.aurora-voice .aurora-consent-actions button:first-child');
      await vi.waitFor(() => expect((shadow.querySelector('textarea') as HTMLTextAreaElement).value).toBe('What is next?'));
      expect(sendMessage).toHaveBeenCalledTimes(1);
      expect(useReaderStore.getState().questionStatus).toBe('idle');
      const field = shadow.querySelector('textarea') as HTMLTextAreaElement;
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'What happens next?');
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
      flushSync(() => (shadow.querySelector('form') as HTMLFormElement)
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      expect(useReaderStore.getState().questionStatus).toBe('awaiting_consent');
      expect(sendMessage).toHaveBeenCalledTimes(1);
      click('.aurora-question > .aurora-consent .aurora-consent-actions button:first-child');
      await vi.waitFor(() => expect(useReaderStore.getState().questionStatus).toBe('starting_answer'));
      expect(sendMessage).toHaveBeenCalledTimes(2);
      expect(spoken[2].text).toBe('A short answer.');
      flushSync(() => spoken[2].onstart?.());
      expect(useReaderStore.getState()).toMatchObject({ questionStatus: 'answering',
        status: 'paused', chunkIndex: 0, pendingIndex: 1 });
      flushSync(() => spoken[2].onend?.());
      expect(useReaderStore.getState()).toMatchObject({ questionStatus: 'ready',
        status: 'paused', chunkIndex: 0, pendingIndex: 1 });
      expect(spoken).toHaveLength(3);
      click('.aurora-controls .aurora-primary');
      expect(spoken[3].text).toBe('Second passage.');
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });
});
