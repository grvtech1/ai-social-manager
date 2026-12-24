// UI3 step 4: the rules of changing the words of ONE script line by hand. Pure and immutable. The server is the guard (src/web/api-line-edit.js):
// these checks only save a round trip and say the same things in the same words.
import { fmt } from '../../strings/en.js';
import { LINE_EDIT as L } from '../../strings/en.line-edit.js';

export const WORDS_MIN = 2; // letters, as the server (src/content/line-edit.js)
export const WORDS_MAX = 400;

/** The words as the script keeps them: line breaks and runs of spaces become one space, no space at either end. */
export const cleanWords = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

// As the server (src/content/line-edit.js): no control or direction characters (the joiners Hindi needs are fine), and a letter or a digit.
const HIDDEN = /[\p{Cc}\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/u;
const SPOKEN = /[\p{L}\p{N}]/u;

/** { ok: true, words } or { ok: false, error }: a few words are needed and 400 letters are the most. */
export function checkWords(text) {
  const words = cleanWords(text);
  if (HIDDEN.test(words)) return Object.freeze({ ok: false, error: L.hidden });
  if (words.length < WORDS_MIN || !SPOKEN.test(words)) return Object.freeze({ ok: false, error: L.tooShort });
  if (words.length > WORDS_MAX) return Object.freeze({ ok: false, error: fmt(L.tooLong, { max: WORDS_MAX }) });
  return Object.freeze({ ok: true, words });
}

/** The box holds the words the line has now (nothing to save). */
export const sameWords = (line, text) => cleanWords(line.narration) === cleanWords(text);

// A finished file and a video that plays his own recording cannot be changed here (the server refuses both).
const BLOCKED_VOICES = new Set(['baked', 'own']);

/** Any line but the first (its words are the hook: pick another hook), only at the laptop, and not on a video that plays his own recording. */
export const canEditLine = (state, lineId) => state.canWrite && !BLOCKED_VOICES.has(state.voice.kind) && state.lines.some((l, i) => i > 0 && l.lineId === lineId);

/** The question before saving: what the save does to the video and its voice (by kind of voice), and what it takes away. Always asked. */
export function editConfirm(state) {
  const C = L.confirm;
  const base = C[state.voice.kind] ?? C.paid; // a kind this screen does not know: the strongest warning
  const why = `${base}${state.approval.approved ? C.approved : ''}${state.approval.scheduled ? C.scheduled : ''}`;
  return Object.freeze({ title: C.title, why, yes: C.yes, no: C.no });
}

/** What the screen says after PUT lines/:lineId answers { unchanged, waitingFor, approvalTakenBack, postsStopped, dropped }. */
export function editResult(answer) {
  if (answer?.unchanged) return L.same;
  const base = answer?.waitingFor ? fmt(L.held, { what: answer.waitingFor }) : L.saved;
  const names = (Array.isArray(answer?.dropped) ? answer.dropped : []).map((n) => `"${n}"`).join(', ');
  const n = Number.isInteger(answer?.postsStopped) ? answer.postsStopped : 0;
  const stopped = n === 1 ? L.postStopped : n > 1 ? fmt(L.postsStopped, { n }) : '';
  return `${base}${answer?.approvalTakenBack ? L.okBack : ''}${stopped}${names ? fmt(L.dropped, { names }) : ''}`;
}
