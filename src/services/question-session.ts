import { ApiClientError } from './api-errors';
import { BackgroundApi } from './messaging';
import { buildQuestionRequest } from './question-context';
import { useReaderStore } from '../stores/reader-store';
import type { QuestionResponse } from '../types/api';

const feedback = (error: unknown): string => {
  if (!(error instanceof ApiClientError)) return 'Unable to answer. Check the API and try again.';
  switch (error.category) {
    case 'validation': return error.status === 413 ? 'The question context is too large for this server.'
      : error.status === 422 ? 'This response language is not supported by the server.'
        : 'Check the question and try again.';
    case 'unauthorized': return 'Question access is unavailable. Check your API setup.';
    case 'rate_limited': return 'Too many questions. Try again later.';
    case 'provider_unavailable': return 'The answer provider is unavailable. Try again later.';
    case 'provider_failure':
    case 'malformed_response': return 'The server could not return a valid answer. Try again.';
    case 'provider_timeout':
    case 'timeout': return 'The answer timed out. Try again.';
    default: return 'Cannot reach the answer server. Check your connection.';
  }
};

export class QuestionSession {
  private controller: AbortController | null = null;
  private unsubscribe: () => void;

  constructor(private readonly api: Pick<BackgroundApi, 'ask'> = new BackgroundApi()) {
    this.unsubscribe = useReaderStore.subscribe((state, previous) => {
      if (state.sessionId !== previous.sessionId || state.questionOperation !== previous.questionOperation) {
        this.controller?.abort();
        this.controller = null;
      }
    });
  }

  async ask(): Promise<QuestionResponse | null> {
    const state = useReaderStore.getState();
    if (!state.document || state.questionStatus !== 'thinking' || !state.questionLanguage) return null;
    const { sessionId, questionOperation, questionText, questionLanguage, document } = state;
    const checkpoint = state.pendingIndex ?? state.chunkIndex;
    const valid = (): boolean => {
      const current = useReaderStore.getState();
      return current.sessionId === sessionId && current.questionOperation === questionOperation &&
        current.questionStatus === 'thinking' && current.document?.url === document.url;
    };
    const controller = new AbortController();
    this.controller = controller;
    try {
      const request = buildQuestionRequest(document, checkpoint, questionText, questionLanguage);
      const answer = await this.api.ask(request, { signal: controller.signal });
      if (!valid() || controller.signal.aborted) return null;
      useReaderStore.getState().receiveAnswer(questionOperation, answer);
      return answer;
    } catch (error) {
      if (valid() && !controller.signal.aborted) useReaderStore.getState().failQuestion(questionOperation, feedback(error));
      return null;
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  dispose(): void {
    this.controller?.abort();
    this.controller = null;
    this.unsubscribe();
  }
}
