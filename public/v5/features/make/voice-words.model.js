// W0.3: the stop-and-ask list of a ZONOS voice run (GET /api/voice-words/pending), as a plain frozen state, and what he typed.
// Pure: no DOM, no imports of the buttons or the page's request code, so it runs under node --test.
const text = (v) => (typeof v === 'string' ? v : '');
const array = (v) => (Array.isArray(v) ? v : []);
const count = (v) => (Number.isInteger(v) && v > 0 ? v : 1);

const wordOf = (w) => Object.freeze({ key: text(w.key), word: text(w.word) || text(w.key), times: count(w.times), firstLine: count(w.firstLine), tooLong: w.tooLong === true });
const readingOf = (w) => Object.freeze({ key: text(w.key), word: text(w.word) || text(w.key) });
const usable = (w) => w && typeof w === 'object' && text(w.key).length > 0;

/** The pending answer -> the list state. A damaged answer is "nothing to ask", never a made-up word. */
export function fromPending(data) {
  const d = data && typeof data === 'object' ? data : {};
  return Object.freeze({
    stopped: d.stopped === true,
    words: Object.freeze(array(d.words).filter(usable).map(wordOf)),
    twoReadings: Object.freeze(array(d.twoReadings).filter(usable).map(readingOf)),
    typed: Object.freeze({}),
    errors: Object.freeze({}),
    error: '',
    busy: false,
    done: false,
    notice: '',
    hidden: false,
  });
}

/** The words he typed so far, one more (a new object). */
export const withTyped = (vw, key, value) => Object.freeze({ ...vw, typed: Object.freeze({ ...vw.typed, [key]: value }), errors: Object.freeze(Object.fromEntries(Object.entries(vw.errors).filter(([k]) => k !== key))), error: '' });

/** What he typed for a word, or '' (own keys only: a word named "constructor" is no inherited property). */
export const typedOf = (vw, key) => (Object.hasOwn(vw.typed, key) ? text(vw.typed[key]) : '');

/** The error shown under a word ({ chars }), or null. */
export const errorOf = (vw, key) => (Object.hasOwn(vw.errors, key) ? vw.errors[key] : null);

/** The words he can spell: a too-long word has no box (it must be shortened in the script). */
const typable = (vw) => vw.words.filter((w) => !w.tooLong);

/** Every word with a box has some text: only then the Save button is on. */
export const rowsReady = (vw) => typable(vw).length > 0 && typable(vw).every((w) => typedOf(vw, w.key).trim() !== '');

/** The body of POST /api/voice-words: the key of each word with a box and what he typed. */
export const payloadOf = (vw) => typable(vw).map((w) => ({ word: w.key, dev: typedOf(vw, w.key).trim() }));

/**
 * A 400 that names bad words -> { rows: [{ key, chars }] (the words with letters the voice lacks), rest } (how many bad words
 * have another reason: they go in the message above the buttons), else null.
 */
export function badLetters(err) {
  const bad = err?.details?.bad;
  if (err?.status !== 400 || !Array.isArray(bad) || !bad.length) return null;
  const rows = bad.filter((b) => typeof b?.word === 'string' && Array.isArray(b.chars) && b.chars.length).map((b) => ({ key: b.word, chars: b.chars.map(String) }));
  return { rows, rest: bad.length - rows.length };
}
