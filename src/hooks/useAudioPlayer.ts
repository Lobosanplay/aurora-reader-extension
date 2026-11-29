import { useEffect, useRef } from 'react';
import { SpeechPlayer, type SpeechEvents } from '../services/speech-player';
import { useReaderStore } from '../stores/reader-store';

export function useAudioPlayer(): {
  start: () => void; pause: () => void; resume: () => void; stop: () => void;
  interruptForQuestion: () => void; speakAnswer: (answer: string, language: string) => void
} {
  const player = useRef<SpeechPlayer | null>(null);
  if (!player.current) player.current = new SpeechPlayer();
  useEffect(() => {
    const unsubscribe = useReaderStore.subscribe((state, previous) => {
      if (state.sessionId !== previous.sessionId || state.translationOperation !== previous.translationOperation ||
        state.narration !== previous.narration || state.questionOperation !== previous.questionOperation) player.current?.stop();
    });
    return () => { unsubscribe(); player.current?.stop(); };
  }, []);

  const start = (): void => {
    const state = useReaderStore.getState();
    if (!state.document || state.status === 'extracting' || state.status === 'reading' || state.status === 'starting' ||
      state.translationStatus === 'translating' || state.translationStatus === 'awaiting_consent' ||
      (state.voiceStatus !== 'idle' && state.voiceStatus !== 'error') ||
      ['awaiting_consent', 'thinking', 'starting_answer', 'answering'].includes(state.questionStatus) ||
      (state.narration === 'translated' && (state.translationStatus !== 'ready' ||
        state.document.chunks.some((chunk) => !chunk.translatedText)))) return;
    const sessionId = state.sessionId;
    const operation = state.translationOperation;
    const valid = (): boolean => useReaderStore.getState().sessionId === sessionId &&
      useReaderStore.getState().translationOperation === operation;
    const events: SpeechEvents = {
      onStart: (index) => { if (valid()) useReaderStore.getState().started(index); },
      onPending: (index) => { if (valid()) useReaderStore.getState().pending(index); },
      onComplete: () => { if (valid()) useReaderStore.getState().complete(); },
      onPause: () => { if (valid()) useReaderStore.getState().pause(); },
      onResume: () => { if (valid()) useReaderStore.getState().resume(); },
      onError: (message) => { if (valid()) useReaderStore.getState().fail(message, 'speech'); }
    };
    const checkpoint = state.status === 'paused' ? state.pendingIndex ?? state.chunkIndex : state.chunkIndex;
    const from = checkpoint >= state.document.chunks.length ? 0 : checkpoint;
    useReaderStore.getState().pending(from);
    player.current?.start(state.document.chunks, from,
      state.narration === 'translated' ? state.targetLanguage : state.sourceLanguage ?? state.document.language,
      events, state.narration);
  };
  return {
    start,
    pause: () => player.current?.pause(),
    resume: () => {
      const state = useReaderStore.getState();
      if (state.status !== 'paused') return;
      start();
    },
    interruptForQuestion: () => {
      const state = useReaderStore.getState();
      if (state.status === 'reading' || state.status === 'starting') player.current?.pause();
    },
    speakAnswer: (answer, language) => {
      const state = useReaderStore.getState();
      if (!state.document || state.questionStatus !== 'ready' || !state.questionAnswer ||
        state.questionAnswer.answer !== answer || state.questionLanguage !== language || state.status !== 'paused') return;
      const session = state.sessionId;
      const operation = state.questionOperation;
      const valid = (): boolean => useReaderStore.getState().sessionId === session &&
        useReaderStore.getState().questionOperation === operation;
      state.prepareAnswerAudio(operation);
      player.current?.start([{ id: 'answer', index: 0, originalText: answer }], 0, language, {
        onStart: () => { if (valid()) useReaderStore.getState().answerStarted(operation); },
        onPending: () => undefined,
        onComplete: () => { if (valid()) useReaderStore.getState().answerFinished(operation); },
        onPause: () => undefined,
        onResume: () => undefined,
        onError: () => { if (valid()) useReaderStore.getState().failQuestion(operation,
          'Answer voice is unavailable. You can still read the answer and resume the article.'); }
      });
    },
    stop: () => { player.current?.stop(); useReaderStore.getState().stop(); }
  };
}
