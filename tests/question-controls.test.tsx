import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

describe('contextual question controls', () => {
  it('asks only after separate consent, shows provenance, and keeps reading paused', async () => {
    vi.stubEnv('VITE_TRANSLATION_LANGUAGES', 'en,es');
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:8000');
    const [{ QuestionControls }, { useReaderStore }, { strings }] = await Promise.all([
      import('../src/components/QuestionControls'),
      import('../src/stores/reader-store'),
      import('../src/components/strings')
    ]);
    const sendMessage = vi.fn(async (message: { requestId: string }) => ({
      requestId: message.requestId, ok: true,
      data: { answer: 'A brief answer.', source: 'page', context_sufficient: true }
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({
      url: 'https://example.test/article', title: 'Article', language: 'en',
      chunks: [{ id: 'one', index: 0, originalText: 'The private first passage.' },
        { id: 'two', index: 1, originalText: 'The following passage.' }]
    });
    useReaderStore.getState().started(0);
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const mount = document.createElement('div');
    shadow.append(mount);
    document.body.append(host);
    const root = createRoot(mount);
    const interrupt = vi.fn(() => useReaderStore.getState().pause());
    const speakAnswer = vi.fn();
    flushSync(() => root.render(<QuestionControls labels={strings.en} interrupt={interrupt} speakAnswer={speakAnswer} />));
    const question = shadow.querySelector('textarea') as HTMLTextAreaElement;
    expect(question.labels?.[0].textContent).toBe('Ask about this article');
    expect((shadow.querySelector('select[aria-label="Answer in"]') as HTMLSelectElement).value).toBe('en');
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(question, 'Why?');
      question.dispatchEvent(new Event('input', { bubbles: true }));
      question.dispatchEvent(new Event('change', { bubbles: true }));
    });
    flushSync(() => (shadow.querySelector('form') as HTMLFormElement)
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(shadow.querySelector('[role="group"][aria-label="Share this question and page excerpts?"]')).not.toBeNull();
    expect(shadow.textContent).toContain('The private first passage.');
    expect(sendMessage).not.toHaveBeenCalled();
    flushSync(() => (shadow.querySelector('.aurora-consent-actions button:last-child') as HTMLButtonElement).click());
    expect(sendMessage).not.toHaveBeenCalled();
    flushSync(() => (shadow.querySelector('form') as HTMLFormElement)
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    flushSync(() => (shadow.querySelector('.aurora-consent-actions button:first-child') as HTMLButtonElement).click());
    await vi.waitFor(() => expect(useReaderStore.getState().questionStatus).toBe('ready'));
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage.mock.calls[0][0]).toMatchObject({
      operation: 'ask', payload: {
        question: 'Why?', language: 'en',
        context: { current_chunk: 'The private first passage.', related_chunks: ['The following passage.'] }
      }
    });
    expect(speakAnswer).toHaveBeenCalledWith('A brief answer.', 'en');
    expect(shadow.textContent).toContain('Based on selected page excerpts (AI-generated)');
    expect(useReaderStore.getState()).toMatchObject({ status: 'paused', chunkIndex: 0 });
    flushSync(() => root.unmount());
    host.remove();
  });

  it('requires a response-language choice when the page language is unknown', async () => {
    vi.stubEnv('VITE_TRANSLATION_LANGUAGES', 'en,es');
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:8000');
    const [{ QuestionControls }, { useReaderStore }, { strings }] = await Promise.all([
      import('../src/components/QuestionControls'),
      import('../src/stores/reader-store'),
      import('../src/components/strings')
    ]);
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({
      url: 'https://example.test/unknown', title: 'Article', language: null,
      chunks: [{ id: 'one', index: 0, originalText: 'Some text.' }]
    });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(<QuestionControls labels={strings.en} interrupt={vi.fn()} speakAnswer={vi.fn()} />));
    expect((host.querySelector('select[aria-label="Answer in"]') as HTMLSelectElement).value).toBe('');
    expect((host.querySelector('.aurora-question-actions button') as HTMLButtonElement).disabled).toBe(true);
    flushSync(() => {
      useReaderStore.getState().requestQuestion('Why?', 'en');
      useReaderStore.getState().confirmQuestion();
      useReaderStore.getState().receiveAnswer(useReaderStore.getState().questionOperation,
        { answer: 'General response.', source: 'general', context_sufficient: false });
    });
    expect(host.textContent).toContain('General AI knowledge, not sourced to this page');
    flushSync(() => {
      useReaderStore.getState().requestQuestion('What?', 'en');
      useReaderStore.getState().confirmQuestion();
      useReaderStore.getState().receiveAnswer(useReaderStore.getState().questionOperation,
        { answer: 'Not enough context.', source: 'insufficient', context_sufficient: false });
    });
    expect(host.textContent).toContain('Page context was insufficient');
    flushSync(() => root.unmount());
    host.remove();
  });
});
