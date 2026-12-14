// W0.3: the stop-and-ask list of a ZONOS voice run (GET /api/voice-words/pending), as a plain frozen state, and what he typed.
// Pure: no DOM, no imports of the buttons or the page's request code, so it runs under node --test.
const text = (v) => (typeof v === 'string' ? v : '');
const array = (v) => (Array.isArray(v) ? v : []);
const count = (v) => (Number.isInteger(v) && v > 0 ? v : 1);

const wordOf = (w) => Object.freeze({ key: text(w.key), word: text(w.word) || text(w.key), times: count(w.times), firstLine: count(w.firstLine) });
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
    hidden: false,
  });
}

/** The words he typed so far, one more (a new object). */
export const withTyped = (vw, key, value) => Object.freeze({ ...vw, typed: Object.freeze({ ...vw.typed, [key]: value }), errors: Object.freeze(Object.fromEntries(Object.entries(vw.errors).filter(([k]) => k !== key))), error: '' });

/** Every row has some text: only then the Save button is on. */
export const rowsReady = (vw) => vw.words.length > 0 && vw.words.every((w) => text(vw.typed[w.key]).trim() !== '');

/** The body of POST /api/voice-words: the key of each word and what he typed. */
export const payloadOf = (vw) => vw.words.map((w) => ({ word: w.key, dev: text(vw.typed[w.key]).trim() }));

/** A 400 about one word's letters -> { key, chars }, else null. */
export function badLetters(err) {
  const d = err?.details;
  return err?.status === 400 && d && typeof d.word === 'string' && Array.isArray(d.chars) ? { key: d.word, chars: d.chars.map(String) } : null;
}
