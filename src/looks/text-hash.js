import { sha256 } from '../core/util.js';

const WORDS_MAX = 400;
const SIMILAR_AT = 0.6;

/**
 * The words of a line, normalised: NFC (so a Devanagari letter written composed or decomposed is the same), lower case,
 * every run of anything that is not a letter, mark or digit turned into one space, trimmed. Letters of any script stay.
 * A line of punctuation only gives '' (the same as an empty line).
 */
export function normalizeWords(narration) {
  return String(narration ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/** A short fingerprint of the words of one line: the first 16 hex of sha256 of normalizeWords. */
export const lineHash = (narration) => sha256(normalizeWords(narration)).slice(0, 16);

/** The normalised words kept with a saved look, cut at 400 characters (by code points, so no character is split). */
export const wordsOf = (narration) => [...normalizeWords(narration)].slice(0, WORDS_MAX).join('').trim();

/** True when two saved word strings are one sentence with a small edit: both non-empty, word sets overlap by >= 0.6 (Jaccard). */
export function wordsSimilar(a, b) {
  const x = new Set(String(a ?? '').split(' ').filter(Boolean));
  const y = new Set(String(b ?? '').split(' ').filter(Boolean));
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / (x.size + y.size - shared) >= SIMILAR_AT;
}
