// Which words of a caption Word pop moves: one, at most two in a caption of four words or more. First what the video already marks: the script's
// pop-up words (on screen), and the word a sentence is stressed on in its delivery cue (src/content/delivery.js). In a caption with no mark:
// a number or a price, else the name of a product, else a "no" that carries its sentence. Pure, for the render and the browser.
import { PRODUCT_NAMES } from './names.js';

/** A word without its case and its marks, as the render compares the words it colours. */
export const keyOf = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Stressed when spoken, but nothing to show: pointing, joining and counting words. */
export const UNSHOWN = new Set(['sirf', 'bas', 'only', 'pehle', 'first', 'isi', 'usi', 'yahi', 'wahi', 'khud', 'ek', 'do', 'ruko', 'dekho', 'socho', 'seedha', 'kyun', 'why', 'lekin', 'magar', 'before', 'right', 'sahi', 'bilkul', 'zaroor', 'pakka', 'poora', 'aadha']); // hinglish-ok: matched, never shown
export const NEGATIONS = new Set(['nahi', 'nahin', 'nhi', 'mat', 'never', 'no']); // hinglish-ok: matched, never shown
const COUNTS = new Set(['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'hundred', 'thousand', 'million', 'billion', 'teen', 'chaar', 'paanch', 'chhe', 'saat', 'aath', 'nau', 'das', 'dus', 'bees', 'pachaas', 'sau', 'hazaar', 'hazar', 'lakh', 'crore']); // hinglish-ok: matched, never shown
const PRODUCTS = new Set(PRODUCT_NAMES.flatMap((name) => name.split(' ')).map(keyOf));

export const isNumber = (word) => /\p{N}|[₹$€£%]/u.test(word) || COUNTS.has(keyOf(word));
/** A capital inside the word (a product writes itself so), or a known name written with its capital. */
export const isName = (word) => /\p{Ll}\p{Lu}/u.test(word) || (/^["'“‘(]*\p{Lu}/u.test(word) && PRODUCTS.has(keyOf(word)));

const wordsIn = (text) => String(text ?? '').split(/\s+/).filter(Boolean);

/** The sentences of a delivery cue: their words and which one is stressed (-1: none). */
function sentencesOf(cue) {
  const tokens = wordsIn(cue).filter((t) => t !== '/' && t !== '//');
  const ends = tokens.flatMap((t, i) => (/[.!?।]["”'*]*$/.test(t) || i === tokens.length - 1 ? [i + 1] : []));
  return ends.map((end, n) => {
    const part = tokens.slice(n ? ends[n - 1] : 0, end);
    return { keys: part.map(keyOf), stress: part.findIndex((t) => /\*[^*]+\*/.test(t)) };
  });
}

/** What the video of this package marks. */
export function importantOf(pkg) {
  const scenes = pkg?.scenes ?? [];
  const popUps = scenes.flatMap((s) => (s.beats ?? []).flatMap((b) => wordsIn(b.word))).map(keyOf);
  return Object.freeze({
    onScreen: new Set(popUps.filter((k) => k.length >= 3)),
    sentences: scenes.flatMap((s) => sentencesOf(s.delivery?.cue)),
  });
}

const NOTHING = Object.freeze({ onScreen: new Set(), sentences: [] });

/** Where these words stand in a sentence of the script: { stress: their place in the caption, may lie outside it }; null when no sentence has them. */
function stressedIn(keys, sentences) {
  for (const sentence of sentences) {
    const at = sentence.keys.findIndex((_, i) => keys.every((key, j) => sentence.keys[i + j] === key));
    if (at >= 0) return { stress: sentence.stress < 0 ? null : sentence.stress - at };
  }
  return null;
}

/** The places (in `words`, the texts of one caption) of the words that pop. */
export function popIndexes(words, important = NOTHING) {
  const keys = words.map(keyOf);
  const found = stressedIn(keys, important.sentences);
  const all = words.map((word, i) => ({ word, key: keys[i], i })).filter((w) => w.key);
  const marked = all.filter((w) => important.onScreen.has(w.key) || (found?.stress === w.i && !UNSHOWN.has(w.key)));
  // a "no" carries its sentence when the stress is on it or beside it, or the sentence has no stress of its own
  const carries = (w) => NEGATIONS.has(w.key) && (found === null || found.stress === null || Math.abs(found.stress - w.i) <= 1);
  const picked = marked.length ? marked : [...all.filter((w) => isNumber(w.word)), ...all.filter((w) => !isNumber(w.word) && isName(w.word)), ...all.filter((w) => !isNumber(w.word) && !isName(w.word) && carries(w))];
  return new Set(picked.slice(0, words.length >= 4 ? 2 : 1).map((w) => w.i));
}
