// Words for matching what he said (a transcript: Devanagari, Latin or both) against what the script says (Roman
// Hinglish). Both sides become the same lower-case Latin form (decode.js normalise: Devanagari romanised, spelling
// variants folded), and two words are compared by sound: "jhoothi" in the script and "झूठी" (romanised "jhuthi")
// heard are the same word; "ka" and "ki" are not.

import { normalise } from '../learning/decode.js';

// The same short word written two ways (the script's spelling first): "wo" / "woh" (वो, वह), "ye" / "yeh"; and the
// pairs he says for each other ("hai" for "hain", "me" for "mein").
const SAME = Object.freeze({ woh: 'wo', voh: 'wo', yeh: 'ye', yah: 'ye', hain: 'hai', me: 'mein' });
// Numbers said in Hindi: a digit in the script and its word in a transcript ("2 mahine", heard "do maheene").
const NUMBER_WORDS = Object.freeze({
  ek: '1', do: '2', teen: '3', tin: '3', char: '4', chaar: '4', paanch: '5', panch: '5', chhe: '6', chah: '6', chhah: '6', saat: '7', sat: '7',
  aath: '8', ath: '8', nau: '9', das: '10', gyarah: '11', barah: '12', baarah: '12', terah: '13', chaudah: '14', pandrah: '15', solah: '16',
  satrah: '17', atharah: '18', athaarah: '18', unnis: '19', bees: '20', bis: '20', pachchees: '25', atthais: '28', athais: '28', tees: '30',
});

/** The words of a text, normalised for matching (numbers keep their digits and decimal point). */
export function tokensOf(text) {
  return normalise(text).split(' ').filter(Boolean).map((t) => (Object.hasOwn(SAME, t) ? SAME[t] : t));
}

/**
 * `make` asked once per word: a talk has a few hundred different words, compared millions of times (every script line
 * against every take's words).
 */
export function once(make) {
  const seen = new Map();
  return (t) => {
    let value = seen.get(t);
    if (value === undefined) {
      if (seen.size > WORDS_MAX) seen.clear();
      value = make(t);
      seen.set(t, value);
    }
    return value;
  };
}
const WORDS_MAX = 50_000;

/**
 * An English word as a Hindi-mode transcript spells it, the way it sounds (20 Oct 2026: "features" came back
 * "pheechars", "comment" "kament", "official" "aaphishli", and those lines were taken for unsaid): -tion/-sion is
 * "shan", -ture is "char", "ea" is a long i, ci/ti before a vowel is "sh", c before e/i/y is s, any other c is k (the
 * romanised Hindi side writes ch, kept). Both sides go through it, so a Hindi word stays itself.
 */
function asSaid(t) {
  return t.replace(/[ts]ion(s?)$/, 'shan$1').replace(/ture/g, 'char').replace(/ea/g, 'i').replace(/[ct]i(?=[aou])/g, 'sh')
    .replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c(?!h)/g, 'k');
}

/**
 * Long vowels and doubled letters folded, and the letters Hinglish writes two ways made one: "jhoothi" -> "jhuthi",
 * "accha" -> "acha", "wo" (script) = "vo" (romanised वो), "zyada" = "jyada"; English spelled as it sounds (asSaid).
 */
const fold = once((t) => asSaid(t.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ou/g, 'u').replace(/ow(?![aeiou])/g, 'o').replace(/w/g, 'v').replace(/z/g, 'j').replace(/ph/g, 'f')
  .replace(/([a-z])\1+/g, '$1')));

/**
 * The sound skeleton of a word: its first sound (any vowel the same: "event" and "ivent", "official" and "aphishal"),
 * then its consonants, with the letters Hinglish spells two ways made one (ph/f, z/j, w/v, q/k, sh/s, chh/ch/c) and
 * aspiration dropped (kh/k, th/t, bh/b ...).
 */
export const skeleton = once((t) => {
  const s = fold(t).replace(/chh|ch/g, 'c').replace(/ph/g, 'f').replace(/sh/g, 's').replace(/z/g, 'j').replace(/w/g, 'v').replace(/q/g, 'k').replace(/ck/g, 'k')
    .replace(/([bcdgjkpt])h/g, '$1');
  return (/[aeiou]/.test(s[0]) ? 'a' : s[0]) + s.slice(1).replace(/[aeiouy]/g, '');
});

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
  const known = SIMS.get(a)?.get(b);
  if (known !== undefined) return known;
  if (held >= SIMS_MAX) {
    SIMS.clear();
    held = 0;
  }
  const sim = measureSim(a, b);
  if (!SIMS.has(a)) SIMS.set(a, new Map());
  SIMS.get(a).set(b, sim);
  held += 1;
  return sim;
}

const SIMS = new Map(); // a word → (the other word → how alike)
let held = 0;
const SIMS_MAX = 400_000;

function measureSim(a, b) {
  const fa = fold(a);
  const fb = fold(b);
  if (fa === fb) return 0.95;
  // Numbers match only exactly, or a digit with its Hindi word ("2" and "do").
  if (/^\d/.test(a) || /^\d/.test(b)) return (Object.hasOwn(NUMBER_WORDS, a) && NUMBER_WORDS[a] === b) || (Object.hasOwn(NUMBER_WORDS, b) && NUMBER_WORDS[b] === a) ? 0.95 : 0;
  if (fa.length <= 3 || fb.length <= 3) return 0; // "ka", "ki", "ko" are different words
  const ka = skeleton(a);
  const kb = skeleton(b);
  const ratio = fa.length / fb.length;
  if (ka === kb && ratio > 0.6 && ratio < 1.67) return 0.85;
  // An English plural said as its singular ("creators", heard "krietar").
  if (ka.length >= 4 && (ka === `${kb}s` || kb === `${ka}s`)) return 0.8;
  const sim = 1 - levenshtein(fa, fb) / Math.max(fa.length, fb.length);
  return sim >= 0.75 ? Math.round(sim * 0.9 * 100) / 100 : 0;
}
