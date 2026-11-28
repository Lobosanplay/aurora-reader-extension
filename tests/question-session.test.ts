import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuestionSession } from '../src/services/question-session';
import { useReaderStore } from '../src/stores/reader-store';
import { ApiClientError } from '../src/services/api-errors';
import type { QuestionResponse } from '../src/types/api';

const article = {
  url: 'https://example.test/story', title: 'Article', language: 'en',
  chunks: [
    { id: 'first', index: 0, originalText: 'First passage.' },
    { id: 'second', index: 1, originalText: 'Second passage.' },
    { id: 'third', index: 2, originalText: 'Third passage.' }
  ]
};
const reply: QuestionResponse = { answer: 'A short answer.', source: 'page', context_sufficient: true };
const deferred = () => {
  let resolve!: (value: QuestionResponse) => void;
  const promise = new Promise<QuestionResponse>((done) => { resolve = done; });
  return { promise, resolve };
};

describe('contextual question session', () => {
  let session: QuestionSession;
  let ask: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument(article);
    useReaderStore.getState().started(1);
    useReaderStore.getState().pending(2);
    ask = vi.fn().mockResolvedValue(reply);
    session = new QuestionSession({ ask });
  });
  afterEach(() => session.dispose());

  it('does not transmit before independent confirmation and keeps the checkpoint', async () => {
    const store = useReaderStore.getState();
    store.requestQuestion('What happens next?', 'en');
    await session.ask();
    expect(ask).not.toHaveBeenCalled();
    expect(useReaderStore.getState()).toMatchObject({
      status: 'paused', chunkIndex: 1, pendingIndex: 2, questionStatus: 'awaiting_consent'
    });
    useReaderStore.getState().confirmQuestion();
    expect(await session.ask()).toEqual(reply);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({
      question: 'What happens next?', language: 'en',
      context: expect.objectContaining({ current_chunk: 'Third passage.' })
    }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(useReaderStore.getState()).toMatchObject({
      status: 'paused', chunkIndex: 1, pendingIndex: 2, questionStatus: 'ready', questionAnswer: reply
    });
    await session.ask();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('declining, new extraction and Stop never reuse consent', async () => {
    useReaderStore.getState().requestQuestion('Question?', 'en');
    useReaderStore.getState().declineQuestion();
    await session.ask();
    expect(ask).not.toHaveBeenCalled();
    useReaderStore.getState().requestQuestion('Question?', 'en');
    useReaderStore.getState().confirmQuestion();
    useReaderStore.getState().stop();
    await session.ask();
    expect(ask).not.toHaveBeenCalled();
    useReaderStore.getState().requestQuestion('Question?', 'en');
    useReaderStore.getState().confirmQuestion();
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({ ...article, title: 'Replacement' });
    await session.ask();
    expect(ask).not.toHaveBeenCalled();
  });

  it('ignores late answers after same-URL replacement, Stop and a newer question', async () => {
    const pending = deferred();
    ask.mockImplementationOnce(() => pending.promise);
    useReaderStore.getState().requestQuestion('Old?', 'en');
    useReaderStore.getState().confirmQuestion();
    const running = session.ask();
    useReaderStore.getState().beginExtraction();
    useReaderStore.getState().setDocument({ ...article, title: 'Same URL, different article' });
    pending.resolve(reply);
    expect(await running).toBeNull();
    expect(useReaderStore.getState()).toMatchObject({ questionAnswer: null, questionStatus: 'idle' });
    const second = deferred();
    ask.mockImplementationOnce(() => second.promise);
    useReaderStore.getState().requestQuestion('Before Stop?', 'en');
    useReaderStore.getState().confirmQuestion();
    const stopped = session.ask();
    useReaderStore.getState().stop();
    second.resolve(reply);
    expect(await stopped).toBeNull();
    useReaderStore.getState().requestQuestion('New?', 'en');
    useReaderStore.getState().confirmQuestion();
    expect(await session.ask()).toEqual(reply);
    expect(useReaderStore.getState().questionText).toBe('New?');
  });

  it('offers an explicit new attempt after a safe failure without leaking server details', async () => {
    ask.mockRejectedValueOnce(new ApiClientError('provider_unavailable', 'private server detail'));
    useReaderStore.getState().requestQuestion('What?', 'es');
    useReaderStore.getState().confirmQuestion();
    expect(await session.ask()).toBeNull();
    expect(useReaderStore.getState()).toMatchObject({ questionStatus: 'error', chunkIndex: 1 });
    expect(useReaderStore.getState().questionError).not.toContain('private');
    await session.ask();
    expect(ask).toHaveBeenCalledTimes(1);
    useReaderStore.getState().requestQuestion('What?', 'es');
    useReaderStore.getState().confirmQuestion();
    expect(await session.ask()).toEqual(reply);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('aborts the older pending question when a new one is submitted or language changes', async () => {
    const pending = deferred();
    ask.mockImplementationOnce(() => pending.promise);
    useReaderStore.getState().requestQuestion('Old?', 'en');
    useReaderStore.getState().confirmQuestion();
    const running = session.ask();
    const firstSignal = ask.mock.calls[0][1].signal as AbortSignal;
    useReaderStore.getState().requestQuestion('New?', 'es');
    expect(firstSignal.aborted).toBe(true);
    useReaderStore.getState().confirmQuestion();
    expect(await session.ask()).toEqual(reply);
    pending.resolve(reply);
    expect(await running).toBeNull();
    expect(useReaderStore.getState()).toMatchObject({ questionText: 'New?', questionStatus: 'ready' });
    useReaderStore.getState().requestQuestion('Another?', 'es');
    useReaderStore.getState().confirmQuestion();
    useReaderStore.getState().setTargetLanguage('es');
    await session.ask();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(useReaderStore.getState()).toMatchObject({ questionStatus: 'idle', questionAnswer: null });
  });
});
