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

/** What lineHash makes: 16 lower-case hex characters. */
export const HASH_FORMAT = /^[0-9a-f]{16}$/;
/** The hash of a line with no words at all (empty or punctuation only): such a line has no saved words either. */
export const EMPTY_LINE_HASH = lineHash('');

/**
 * The normalised words kept with a saved look: at most 400 characters, cut after the last whole word that fits (by code points,
 * so no character and no word is split). A single word longer than 400 characters has no boundary: its first 400 are kept.
 */
export function wordsOf(narration) {
  const chars = [...normalizeWords(narration)];
  if (chars.length <= WORDS_MAX) return chars.join('');
  const head = chars.slice(0, WORDS_MAX);
  if (chars[WORDS_MAX] === ' ') return head.join('').trim();
  const lastSpace = head.lastIndexOf(' ');
  return (lastSpace > 0 ? head.slice(0, lastSpace) : head).join('').trim();
}

/** True when two saved word strings are one sentence with a small edit: both non-empty, word sets overlap by >= 0.6 (Jaccard). */
export function wordsSimilar(a, b) {
  const x = new Set(String(a ?? '').split(' ').filter(Boolean));
  const y = new Set(String(b ?? '').split(' ').filter(Boolean));
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / (x.size + y.size - shared) >= SIMILAR_AT;
}
