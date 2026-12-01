# Phase 1 browser verification (Chrome and Brave)

Automated tests and the build smoke check do not replace a real extension run. Record browser/version and pass/fail for each item; do not infer Brave behavior from Chrome.

1. Run `npm run build`, load `dist/` unpacked from `chrome://extensions` or `brave://extensions`, then open an HTTP(S) article with several paragraphs. Click the toolbar action; confirm one floating widget and the correct article title/text.
2. Click the toolbar action repeatedly. Close and reopen the widget; confirm exactly one host and that closing stops speech. Reload the extension and the page, then activate again.
3. Start, Pause, Resume, Stop, rapidly repeat each action, and repeat with the tab in the background. Check the audible passage and displayed status; during delayed voice startup, expect “Preparing voice…” until audio starts. Pause and Stop must work during that interval.
4. In a test article, include class-hidden and inline-hidden paragraphs, hidden ancestors, editable text and a form. Confirm none is spoken, including at a responsive breakpoint. Content below the viewport must remain readable.
5. On an SPA, replace the article at the same URL while reading and while paused. Repeat with a URL change and several rapid replacements. Old narration must stop and cannot resume; the widget must show the new article or a retryable extraction error. Unrelated sidebar/widget updates must not restart it.
6. Click on `chrome://settings`/`brave://settings`, an extension-store page, an HTTP(S) PDF and another non-HTML response. Expect an informative `N/A` or `!` badge/title, never a false success.
7. Navigate all buttons with keyboard only. Check focus visibility, status announcements, narrow window width, 200% zoom, `prefers-reduced-motion`, and that neither host styling nor widget styling leaks across the Shadow DOM boundary.

Record failures with the page type, reproduction steps and browser version. Browser speech voices and PDF viewer script restrictions are platform-dependent.

## Translation verification (both browsers; local test backend, never paid requests by default)

Build with `.env.worker` configured for a loopback API and an explicit language intersection, e.g. `VITE_TRANSLATION_LANGUAGES=en,es`. Set backend `SUPPORTED_LANGUAGES` to include the same codes and configure the extension origin as needed. Use a mock/test provider or authorized test environment; do not infer real inference success from the offline suite.

1. Open an English and then a Spanish article. Verify the declared source hint, correction selector, target selector, and unknown-language prompt. Open/minimize/change target/decline consent; Network must show **no** translation request. Same-language Start reading must remain local.
2. Select a different target; inspect the consent text with keyboard/screen reader. Decline, then start original narration. Repeat and confirm. Only after confirmation should the worker send `POST /api/v1/translate`, with IDs/text/language tags but no URL/title; inspect the actual request.
3. On a document spanning several batches, verify sequential requests, passage progress, complete translated narration with the target voice, Pause → Resume checkpoint and Stop. Trigger a controlled backend failure in a later batch, retry, and check that only unfinished chunks are resent. Switch to Read original and verify the original voice/text.
4. During a pending batch, Stop, close, change target, navigate, and replace article content at the same URL. A late response must not update the new session or play speech; no additional batch may be sent after cancellation. Reopening a different document requires a new confirmation.
5. Check unavailable backend, timeout, rate limit, unsupported language, malformed response, provider error and long/oversized passage states; ensure actionable errors, no original-text corruption and no private text in logs. Verify 200% zoom, narrow width, keyboard focus, reduced-motion orb, Shadow DOM isolation and the generated manifest's single narrow backend permission.

## Typed contextual questions (Chrome and Brave)

Until the provider issue is fixed, verify the UI and offline tests without claiming a live answer. Once an authorized test provider works:

1. Start original and translated narration, ask a typed question, and verify article speech stops. The question field and answer-language selector must be keyboard accessible. Unknown/unsupported source language requires an explicit response-language choice.
2. Before confirmation, inspect the excerpt preview and expanded list; verify **no** `/api/v1/ask` request on typing, submission or decline. Confirm and inspect the actual request: question, response language, bounded original excerpts and title, with no URL, full article, history or audio.
3. Confirm the displayed answer and `page` / `general` / `insufficient` wording. The labels are model-generated, not citations. Verify answer speech uses the chosen language, never overlaps article speech, and does not change the article checkpoint. After it ends, only explicit Resume may continue reading.
4. Test Stop and close during thinking and speaking; replace the article at the same URL, navigate, change language, and submit a newer question while an older response is pending. No stale answer or audio may reach the new session. Retry must be explicit and require fresh question consent.
5. Test provider unavailable, timeout, rate limit, unsupported language, malformed answer and speech failure. The answer text should remain visible if only speech fails. Recheck focus, 200% zoom, narrow layout, reduced motion, Shadow DOM styling and the narrow generated host permission.

## Push-to-talk transcription (Chrome and Brave independently)

The user reports that a browser probe succeeded, but did not supply a browser/version or a full voice-flow result. Record Chrome and Brave separately before marking this section browser-verified. If capture fails in either, keep typed questions available and investigate whether an extension-owned document is actually required before adding permissions. Do not claim live transcription while the provider is unavailable.

1. Click Record on a supported article. Verify a visible permission prompt and recording indicator; Finish and Discard are keyboard-accessible. Deny permission and disconnect the microphone: expect a useful error and no live tracks. No capture begins on widget activation alone.
2. Record a short question. Pause active narration and check that no speech overlaps recording. Finish, review audio-upload consent, then Discard. Verify no `/transcribe` request. Repeat and confirm; inspect the actual multipart request for one bounded `audio/wav` RIFF/WAVE PCM clip, no page text or transcript. Confirm no upload before consent.
3. Verify a real recording auto-stops near 20 seconds and does not exceed 5,000,000 bytes. Test a near-silent/empty recording, unavailable capture APIs, repeated clicks and permission requests. Check that media tracks stop after Finish, Discard, Stop, minimize, close, navigation and same-URL article replacement.
4. With an authorized test backend/provider, inspect the transcript in the editable question field. Edit it and verify it is **not** submitted automatically. Sending the question must still require the separate page-excerpt consent. For transcripts longer than 1,000 characters, the user must shorten them before asking.
5. Cancel upload during transcription; Stop, close or navigate before a late response. Verify it never overwrites a new question/session. Test provider unavailability, timeout, malformed transcript, rate limit and backend offline; typed questions must remain usable. Recheck 200% zoom, reduced motion, keyboard focus and generated manifest permissions.

### Voice-flow verification record — 2026-12-01

| Scope | Result | Evidence / next action |
|---|---|---|
| Widget → WAV → worker message → editable transcript → separate question consent → answer speech → explicit Resume | **Passed in controlled jsdom test** | `tests/voice-journey.test.tsx` uses real session/recorder/encoder/widget and a controlled `chrome.runtime.sendMessage` response; it does not exercise the actual browser extension runtime, HTTP or an AI provider. |
| Capture failure, cancellation and stale data | **Passed in offline tests** | `tests/audio-recorder.test.ts`, `tests/voice-session.test.ts`, `tests/voice-controls.test.tsx` and `tests/api-messaging.test.ts` cover track disconnection, Stop/navigation, late responses, WAV limits, timer cleanup and worker tab cancellation. |
| Chrome microphone + full journey | **Not verified here** | No Chrome binary was found on this environment's `PATH`. Run steps 1–5 above in Chrome and record version, request behavior and outcomes. |
| Brave microphone + full journey | **Not verified here** | Brave Browser `158.1.100.59` is installed. A headless load with a temporary profile timed out before returning page output; it did not click the toolbar or test the microphone. Repeat steps 1–5 interactively and record outcomes. |
| Live transcription and answer against an authorized provider | **Not verified** | The previously reported provider issue remains unconfirmed as resolved. Controlled responses establish UI behavior, not inference success. |

The user's earlier browser probe is useful feasibility feedback, but the browser, version and verified steps were not specified; it is not a substitute for the two browser records above. Do not add offscreen or new permissions without a reproduced browser failure requiring them.
