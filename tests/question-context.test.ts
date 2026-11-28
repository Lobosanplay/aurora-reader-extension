import { describe, expect, it } from 'vitest';
import { buildQuestionRequest } from '../src/services/question-context';
import { validateQuestionRequest } from '../src/utils/api-validation';

const page = {
  url: 'https://example.test/a', title: 'Example', language: 'en',
  chunks: Array.from({ length: 30 }, (_, index) =>
    ({ id: `chunk-${index}`, index, originalText: `Passage number ${index}.` }))
};

describe('bounded question context', () => {
  it('selects the checkpoint and closest distinct passages without sending metadata or the whole page', () => {
    const request = buildQuestionRequest(page, 9, '  Why?  ', 'es');
    expect(request).toEqual({
      question: 'Why?', language: 'es',
      context: {
        title: 'Example', current_chunk: 'Passage number 9.',
        related_chunks: ['Passage number 10.', 'Passage number 8.', 'Passage number 11.',
          'Passage number 7.', 'Passage number 12.']
      }
    });
    expect(JSON.stringify(request)).not.toContain(page.url);
    validateQuestionRequest(request);
  });
  it('uses the last passage on a completed document and deduplicates identical neighbors', () => {
    const document = { ...page, chunks: page.chunks.slice(0, 3).map((item) => ({ ...item, originalText: 'Repeated text.' })) };
    const request = buildQuestionRequest(document, 3, 'Question?', 'en');
    expect(request.context).toMatchObject({ current_chunk: 'Repeated text.', related_chunks: [] });
  });
  it('caps long titles and excerpts below the backend context budget', () => {
    const text = 'Many long words in a passage. '.repeat(2000);
    const document = { ...page, title: text, chunks: page.chunks.map((item) => ({ ...item, originalText: text })) };
    const request = buildQuestionRequest(document, 4, 'Question?', 'en');
    validateQuestionRequest(request);
    expect(request.context.title?.length).toBeLessThanOrEqual(500);
    expect(request.context.current_chunk?.length).toBeLessThanOrEqual(2000);
    expect(request.context.related_chunks).toEqual([]);
  });
  it('deduplicates passages whose different originals become identical bounded excerpts', () => {
    const shared = 'Repeated opening words. '.repeat(90);
    const document = { ...page, chunks: [
      { id: 'a', index: 0, originalText: 'First.' },
      { id: 'b', index: 1, originalText: shared + 'Unique ending A.' },
      { id: 'c', index: 2, originalText: shared + 'Unique ending B.' }
    ] };
    expect(buildQuestionRequest(document, 0, 'Why?', 'en').context.related_chunks).toHaveLength(1);
  });
});
