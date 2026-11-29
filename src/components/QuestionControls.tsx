import { useEffect, useRef, useState } from 'react';
import { buildQuestionRequest } from '../services/question-context';
import { QuestionSession } from '../services/question-session';
import { VoiceSession } from '../services/voice-session';
import { languageOptions, translationLanguages } from '../services/translation-languages';
import { useReaderStore } from '../stores/reader-store';
import type { strings } from './strings';

export function QuestionControls({ labels, interrupt, speakAnswer }: {
  labels: typeof strings.en; interrupt: () => void; speakAnswer: (answer: string, language: string) => void
}): React.JSX.Element {
  const state = useReaderStore();
  const [draft, setDraft] = useState('');
  useEffect(() => { setDraft(''); }, [state.sessionId]);
  const voice = useRef<VoiceSession | null>(null);
  useEffect(() => {
    const instance = new VoiceSession();
    voice.current = instance;
    return () => { instance.dispose(); voice.current = null; };
  }, []);
  const suggested = state.narration === 'translated' ? state.targetLanguage : state.sourceLanguage;
  const [choice, setChoice] = useState<string | null>(null);
  const language = choice ?? (suggested && translationLanguages.includes(suggested) ? suggested : '');
  useEffect(() => { setChoice(null); }, [suggested, state.sessionId]);
  const session = useRef<QuestionSession | null>(null);
  useEffect(() => {
    const instance = new QuestionSession();
    session.current = instance;
    return () => { instance.dispose(); session.current = null; };
  }, []);
  if (!state.document) return <></>;
  const busy = ['awaiting_consent', 'thinking', 'starting_answer', 'answering'].includes(state.questionStatus) ||
    state.voiceStatus !== 'idle' && state.voiceStatus !== 'error';
  const disabled = !import.meta.env.VITE_API_BASE_URL || translationLanguages.length === 0;
  const ask = (): void => {
    if (!draft.trim() || draft.length > 1000 || !language || busy || disabled) return;
    interrupt();
    useReaderStore.getState().requestQuestion(draft.trim(), language);
  };
  const confirm = async (): Promise<void> => {
    const current = useReaderStore.getState();
    if (current.questionStatus !== 'awaiting_consent') return;
    current.confirmQuestion();
    const operation = current.questionOperation;
    const sessionId = current.sessionId;
    const answer = await session.current?.ask();
    const latest = useReaderStore.getState();
    if (answer && latest.sessionId === sessionId && latest.questionOperation === operation &&
      latest.questionStatus === 'ready' && latest.questionLanguage) {
      speakAnswer(answer.answer, latest.questionLanguage);
    }
  };
  const context = state.questionStatus === 'awaiting_consent' && state.questionLanguage
    ? buildQuestionRequest(state.document, state.pendingIndex ?? state.chunkIndex, state.questionText, state.questionLanguage)
    : null;
  return <div className="aurora-question">
    <form onSubmit={(event) => { event.preventDefault(); ask(); }}>
      <label htmlFor="aurora-question-field">{labels.questionLabel}</label>
      <textarea id="aurora-question-field" rows={2} maxLength={1000} value={draft}
        disabled={busy || state.translationStatus === 'translating'}
        placeholder={labels.questionPlaceholder} onChange={(event) => setDraft(event.target.value)} />
      {draft.length > 1000 && <p role="alert" className="aurora-translation-error">{labels.shortenTranscript}</p>}
      <div className="aurora-question-actions">
        <label>{labels.answerLanguage}
          <select aria-label={labels.answerLanguage} value={language} onChange={(event) => setChoice(event.target.value)}
            disabled={busy}>
            <option value="">{labels.chooseAnswerLanguage}</option>
            {languageOptions.map((option) => <option key={option.code} value={option.code}
              disabled={!translationLanguages.includes(option.code)}>{option.label}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy || disabled || !draft.trim() || draft.length > 1000 || !language ||
          state.translationStatus === 'translating'}>{labels.ask}</button>
      </div>
    </form>
    <div className="aurora-voice">
      {state.voiceStatus === 'idle' || state.voiceStatus === 'error' ? <button type="button"
        disabled={busy || disabled || state.translationStatus === 'translating' || state.translationStatus === 'awaiting_consent'}
        onClick={() => { interrupt(); void voice.current?.start(); }}>{labels.recordQuestion}</button>
        : state.voiceStatus === 'requesting' || state.voiceStatus === 'recording'
          ? <div role="group" aria-label={labels.microphone}>
            <p role="status">{state.voiceStatus === 'recording' ? labels.recording : labels.microphoneRequest}</p>
            <button type="button" onClick={() => {
              if (state.voiceStatus === 'recording') voice.current?.finish();
              else voice.current?.cancel();
            }}>{state.voiceStatus === 'recording' ? labels.finishRecording : labels.cancelRecording}</button>
            <button type="button" onClick={() => voice.current?.cancel()}>{labels.discardRecording}</button>
          </div>
          : state.voiceStatus === 'awaiting_consent' ? <div className="aurora-consent" role="group"
            aria-label={labels.audioConsentTitle}>
            <strong>{labels.audioConsentTitle}</strong><p>{labels.audioConsentBody}</p>
            <div className="aurora-consent-actions">
              <button type="button" onClick={() => {
                const { sessionId, voiceOperation } = useReaderStore.getState();
                void voice.current?.upload().then((text) => {
                  const latest = useReaderStore.getState();
                  if (text && latest.sessionId === sessionId && latest.voiceOperation === voiceOperation &&
                    latest.voiceStatus === 'idle') setDraft(text);
                });
              }}>{labels.sendAudio}</button>
              <button type="button" onClick={() => voice.current?.cancel()}>{labels.discardRecording}</button>
            </div>
          </div> : <div role="status">
            <p>{labels.transcribing}</p>
            <button type="button" onClick={() => voice.current?.cancel()}>{labels.cancelRecording}</button>
          </div>}
      {state.voiceError && <p role="alert" className="aurora-translation-error">{state.voiceError}</p>}
    </div>
    {disabled && <p className="aurora-hint">{labels.questionUnavailable}</p>}
    {state.questionStatus === 'awaiting_consent' && context && <div className="aurora-consent" role="group" aria-label={labels.questionConsentTitle}>
      <strong>{labels.questionConsentTitle}</strong>
      <p>{labels.questionConsentBody}</p>
      <p className="aurora-question-preview">{context.context.current_chunk?.slice(0, 180)}</p>
      <details><summary>{labels.reviewExcerpts}</summary>
        <p>{context.context.title}</p>
        <p>{context.context.current_chunk}</p>
        {context.context.related_chunks?.map((text, index) => <p key={index}>{text}</p>)}
      </details>
      <div className="aurora-consent-actions">
        <button type="button" onClick={() => { void confirm(); }}>{labels.sendQuestion}</button>
        <button type="button" onClick={state.declineQuestion}>{labels.cancelQuestion}</button>
      </div>
    </div>}
    {state.questionStatus === 'thinking' && <p role="status">{labels.thinking}</p>}
    {state.questionStatus === 'starting_answer' && <p role="status">{labels.answerStarting}</p>}
    {state.questionStatus === 'answering' && <p role="status">{labels.answering}</p>}
    {state.questionError && <p role="alert" className="aurora-translation-error">{state.questionError}</p>}
    {state.questionAnswer && <div className="aurora-answer" aria-label={labels.answer}>
      <strong>{labels.answer}</strong><p>{state.questionAnswer.answer}</p>
      <small>{state.questionAnswer.source === 'page' ? labels.sourcePage
        : state.questionAnswer.source === 'general' ? labels.sourceGeneral : labels.sourceInsufficient}</small>
    </div>}
    {state.questionStatus === 'error' && state.questionText && !state.questionAnswer &&
      <button type="button" className="aurora-question-retry"
      onClick={() => { interrupt(); state.requestQuestion(state.questionText, state.questionLanguage ?? language); }}>
      {labels.retryQuestion}
    </button>}
  </div>;
}
