// Words for matching what he said (a transcript: Devanagari, Latin or both) against what the script says (Roman
// Hinglish). Both sides become the same lower-case Latin form (decode.js normalise: Devanagari romanised, spelling
// variants folded), and two words are compared by sound: "jhoothi" in the script and "झूठी" (romanised "jhuthi")
// heard are the same word; "ka" and "ki" are not.

import { normalise } from '../learning/decode.js';

/** The words of a text, normalised for matching (numbers keep their digits and decimal point). */
export function tokensOf(text) {
  return normalise(text).split(' ').filter(Boolean);
}

/**
 * Long vowels and doubled letters folded, and the letters Hinglish writes two ways made one: "jhoothi" -> "jhuthi",
 * "accha" -> "acha", "wo" (script) = "vo" (romanised वो), "zyada" = "jyada".
 */
function fold(t) {
  return t.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ou/g, 'u').replace(/w/g, 'v').replace(/z/g, 'j').replace(/ph/g, 'f')
    .replace(/([a-z])\1+/g, '$1');
}

/**
 * The sound skeleton of a word: its first letter, then its consonants, with the letters Hinglish spells two ways
 * made one (ph/f, z/j, w/v, q/k, sh/s, chh/ch/c) and aspiration dropped (kh/k, th/t, bh/b ...).
 */
export function skeleton(t) {
  const s = fold(t).replace(/chh|ch/g, 'c').replace(/ph/g, 'f').replace(/sh/g, 's').replace(/z/g, 'j').replace(/w/g, 'v').replace(/q/g, 'k').replace(/ck/g, 'k')
    .replace(/([bcdgjkpt])h/g, '$1');
  return s[0] + s.slice(1).replace(/[aeiouy]/g, '');
}

function levenshtein(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/**
 * How alike two normalised words are, 0–1: 1 the same word; 0.9 the same short word with its vowels spelled another
 * way; 0.85 the same sound skeleton; else their spelling distance, when close (0.7–0.9); 0 otherwise.
 */
export function tokenSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  // The same pair comes up again and again (every line against every take, every round): measured once.
  const key = `${a}|${b}`;
  const known = SIMS.get(key);
  if (known !== undefined) return known;
  if (SIMS.size > SIMS_MAX) SIMS.clear();
  const sim = measureSim(a, b);
  SIMS.set(key, sim);
  return sim;
}

const SIMS = new Map();
const SIMS_MAX = 400_000;

function measureSim(a, b) {
  const fa = fold(a);
  const fb = fold(b);
  if (fa === fb) return 0.95;
  if (/^\d/.test(a) || /^\d/.test(b)) return 0; // numbers match only exactly
  if (fa.length <= 3 || fb.length <= 3) return 0; // "ka", "ki", "ko" are different words
  const ka = skeleton(a);
  const kb = skeleton(b);
  const ratio = fa.length / fb.length;
  if (ka === kb && ratio > 0.6 && ratio < 1.67) return 0.85;
  const sim = 1 - levenshtein(fa, fb) / Math.max(fa.length, fb.length);
  return sim >= 0.75 ? Math.round(sim * 0.9 * 100) / 100 : 0;
}
