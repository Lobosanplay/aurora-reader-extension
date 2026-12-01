import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  start: vi.fn(), finish: vi.fn(), upload: vi.fn(), cancel: vi.fn(), dispose: vi.fn()
}));
vi.mock('../src/services/voice-session', () => ({
  VoiceSession: class {
    start = actions.start; finish = actions.finish; upload = actions.upload;
    cancel = actions.cancel; dispose = actions.dispose;
  }
}));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe('voice question controls', () => {
  it('requires audio consent, inserts editable text, and never submits a question automatically', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:8000');
    vi.stubEnv('VITE_TRANSLATION_LANGUAGES', 'en,es');
    const [{ QuestionControls }, { useReaderStore }, { strings }] = await Promise.all([
      import('../src/components/QuestionControls'),
      import('../src/stores/reader-store'),
      import('../src/components/strings')
    ]);
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({ url: 'https://example.test/a', title: 'Article', language: 'en',
      chunks: [{ id: 'a', index: 0, originalText: 'A passage.' }] });
    actions.start.mockImplementation(() => { useReaderStore.getState().beginVoice(); useReaderStore.getState()
      .voiceStarted(useReaderStore.getState().voiceOperation); });
    actions.finish.mockImplementation(() => useReaderStore.getState().voiceRecorded(useReaderStore.getState().voiceOperation));
    actions.cancel.mockImplementation(() => useReaderStore.getState().cancelVoice());
    actions.upload.mockImplementation(async () => {
      const operation = useReaderStore.getState().voiceOperation;
      useReaderStore.getState().voiceUploading(operation);
      useReaderStore.getState().voiceTranscribed(operation);
      return 'What is this?';
    });
    const mount = document.createElement('div');
    document.body.append(mount);
    const root = createRoot(mount);
    const interrupt = vi.fn();
    flushSync(() => root.render(<QuestionControls labels={strings.en} interrupt={interrupt} speakAnswer={vi.fn()} />));
    flushSync(() => (mount.querySelector('.aurora-voice > button') as HTMLButtonElement).click());
    expect(interrupt).toHaveBeenCalledOnce();
    expect(mount.textContent).toContain('Microphone recording');
    flushSync(() => (mount.querySelector('.aurora-voice [role="group"] > button') as HTMLButtonElement).click());
    expect(actions.upload).not.toHaveBeenCalled();
    expect(mount.textContent).toContain('Send this recording for transcription?');
    flushSync(() => (mount.querySelector('.aurora-voice .aurora-consent-actions button:first-child') as HTMLButtonElement).click());
    await vi.waitFor(() => expect((mount.querySelector('textarea') as HTMLTextAreaElement).value).toBe('What is this?'));
    expect(useReaderStore.getState().questionStatus).toBe('idle');
    expect(mount.textContent).not.toContain('Share this question and page excerpts?');
    flushSync(() => {
      const field = mount.querySelector('textarea') as HTMLTextAreaElement;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'Edited question?');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect((mount.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Edited question?');
    flushSync(() => root.unmount());
    mount.remove();
    expect(actions.dispose).toHaveBeenCalledOnce();
  });

  it('discards the clip without upload when consent is declined', async () => {
    const [{ QuestionControls }, { useReaderStore }, { strings }] = await Promise.all([
      import('../src/components/QuestionControls'),
      import('../src/stores/reader-store'),
      import('../src/components/strings')
    ]);
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({ url: 'https://example.test/b', title: 'Article', language: 'en',
      chunks: [{ id: 'b', index: 0, originalText: 'A passage.' }] });
    const operation = useReaderStore.getState().beginVoice();
    useReaderStore.getState().voiceStarted(operation);
    useReaderStore.getState().voiceRecorded(operation);
    actions.cancel.mockImplementation(() => useReaderStore.getState().cancelVoice());
    const mount = document.createElement('div');
    document.body.append(mount);
    const root = createRoot(mount);
    flushSync(() => root.render(<QuestionControls labels={strings.en} interrupt={vi.fn()} speakAnswer={vi.fn()} />));
    flushSync(() => (mount.querySelector('.aurora-voice .aurora-consent-actions button:last-child') as HTMLButtonElement).click());
    expect(actions.upload).not.toHaveBeenCalled();
    expect(useReaderStore.getState().voiceStatus).toBe('idle');
    flushSync(() => root.unmount());
    mount.remove();
  });
  it('never inserts a late transcript after Stop or same-URL article replacement', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:8000');
    vi.stubEnv('VITE_TRANSLATION_LANGUAGES', 'en,es');
    const [{ QuestionControls }, { useReaderStore }, { strings }] = await Promise.all([
      import('../src/components/QuestionControls'),
      import('../src/stores/reader-store'),
      import('../src/components/strings')
    ]);
    const article = { url: 'https://example.test/article', title: 'Original', language: 'en',
      chunks: [{ id: 'one', index: 0, originalText: 'Original passage.' }] };
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument(article);
    const mount = document.createElement('div');
    document.body.append(mount);
    const root = createRoot(mount);
    flushSync(() => root.render(<QuestionControls labels={strings.en} interrupt={vi.fn()} speakAnswer={vi.fn()} />));
    try {
      for (const invalidate of [() => useReaderStore.getState().stop(), () => {
        useReaderStore.getState().beginExtraction();
        useReaderStore.getState().setDocument({ ...article, title: 'Replacement' });
      }]) {
        let operation = 0;
        flushSync(() => {
          operation = useReaderStore.getState().beginVoice();
          useReaderStore.getState().voiceStarted(operation);
          useReaderStore.getState().voiceRecorded(operation);
        });
        let finish!: (text: string) => void;
        actions.upload.mockImplementationOnce(() => {
          useReaderStore.getState().voiceUploading(operation);
          return new Promise<string>((resolve) => { finish = resolve; });
        });
        flushSync(() => (mount.querySelector('.aurora-voice .aurora-consent-actions button:first-child') as HTMLButtonElement).click());
        flushSync(invalidate);
        finish('Stale private transcript');
        await Promise.resolve();
        expect((mount.querySelector('textarea') as HTMLTextAreaElement).value).toBe('');
      }
    } finally {
      flushSync(() => root.unmount());
      mount.remove();
    }
  });
});
