import type { PageContent } from '../types';
import type { QuestionRequest } from '../types/api';

const excerpt = (text: string, max: number): string => {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const boundary = clean.lastIndexOf(' ', max);
  return clean.slice(0, boundary > max / 2 ? boundary : max).trimEnd();
};

// Select only the current checkpoint and nearest distinct passages, never the full page.
export function buildQuestionRequest(
  document: PageContent, checkpoint: number, question: string, language: string
): QuestionRequest {
  const index = Math.min(Math.max(checkpoint, 0), document.chunks.length - 1);
  const current = document.chunks[index];
  if (!current) throw new Error('There is no readable passage for this question.');
  const currentText = excerpt(current.originalText, 2000);
  const seen = new Set([current.originalText.trim()]);
  const seenExcerpts = new Set([currentText]);
  const related: string[] = [];
  for (let distance = 1; related.length < 5 && distance < document.chunks.length; distance++) {
    for (const neighbor of [index + distance, index - distance]) {
      const chunk = document.chunks[neighbor];
      if (!chunk || related.length >= 5) continue;
      const text = excerpt(chunk.originalText, 1600);
      const original = chunk.originalText.trim();
      if (text && !seen.has(original) && !seenExcerpts.has(text)) {
        seen.add(original);
        seenExcerpts.add(text);
        related.push(text);
      }
    }
  }
  return {
    question: question.trim(), language,
    context: { title: excerpt(document.title, 500), current_chunk: currentText, related_chunks: related }
  };
}
