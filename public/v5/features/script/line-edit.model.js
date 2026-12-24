// UI3 step 4: the rules of changing the words of ONE script line by hand. Pure and immutable. The server is the guard (src/web/api-line-edit.js):
// these checks only save a round trip and say the same things in the same words.
import { fmt } from '../../strings/en.js';
import { LINE_EDIT as L } from '../../strings/en.line-edit.js';

export const WORDS_MIN = 2; // letters, as the server (src/content/line-edit.js)
export const WORDS_MAX = 400;

/** The words as the script keeps them: line breaks and runs of spaces become one space, no space at either end. */
export const cleanWords = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** { ok: true, words } or { ok: false, error }: a few words are needed and 400 letters are the most. */
export function checkWords(text) {
  const words = cleanWords(text);
  if (words.length < WORDS_MIN) return Object.freeze({ ok: false, error: L.tooShort });
  if (words.length > WORDS_MAX) return Object.freeze({ ok: false, error: fmt(L.tooLong, { max: WORDS_MAX }) });
  return Object.freeze({ ok: true, words });
}

/** The box holds the words the line has now (nothing to save). */
export const sameWords = (line, text) => cleanWords(line.narration) === cleanWords(text);

/** Any line but the first (its words are the hook: pick another hook), and only at the laptop. */
export const canEditLine = (state, lineId) => state.canWrite && state.lines.some((l, i) => i > 0 && l.lineId === lineId);

/** The question before saving: what a new version takes away, said line by line. Always asked: a save makes a new version and a render. */
export function editConfirm(state) {
  const C = L.confirm;
  const why = `${C.base}${state.approval.approved ? C.approved : ''}${state.approval.scheduled ? C.scheduled : ''}${state.voice.paid ? C.paid : ''}`;
  return Object.freeze({ title: C.title, why, yes: C.yes, no: C.no });
}

/** What the screen says after PUT lines/:lineId answers { unchanged, waitingFor, approvalTakenBack, dropped }. */
export function editResult(answer) {
  if (answer?.unchanged) return L.same;
  const base = answer?.waitingFor ? fmt(L.held, { what: answer.waitingFor }) : L.saved;
  const names = (Array.isArray(answer?.dropped) ? answer.dropped : []).map((n) => `"${n}"`).join(', ');
  return `${base}${answer?.approvalTakenBack ? L.okBack : ''}${names ? fmt(L.dropped, { names }) : ''}`;
}
