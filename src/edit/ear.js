// The "Hinglish ear": one short key for a word however it is written (mahine, maheene, महीने), and how alike two
// words sound. It knows nothing about editing: any search over his words can use it. Pure, no word list, no imports.

const DEV = { क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n', त: 't', थ: 't', द: 'd', ध: 'd', न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 's', ष: 's', स: 's', ह: 'h', ळ: 'l', 'ं': 'n', 'ँ': 'n', 'ः': 'h' };
const VOWELS = { अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ए: 'e', ऐ: 'e', ओ: 'o', औ: 'o', ऑ: 'o', 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'e', 'ो': 'o', 'ौ': 'o', 'ॉ': 'o', 'ृ': 'ri' };
// Consonants written with a dot below that sound unlike the plain letter.
const DOTTED = { ड: 'd', ढ: 'd', ज: 'j', फ: 'f', क: 'k', ख: 'k', ग: 'g' };
const NUKTA = '\u093c';
const DEVANAGARI = /[\u0900-\u097f]/;
// One spelling for each sound in Latin letters, in this order ("ch" is held as C while "c" is rewritten).
const ROMAN = [
  [/c?chh|c?ch/g, 'C'], [/sh/g, 's'], [/ph/g, 'f'], [/([kgjtdb])h/g, '$1'], [/ck/g, 'k'], [/tion|sion/g, 'sn'], [/c(?=[eiy])/g, 's'], [/[cq]/g, 'k'], [/C/g, 'c'],
  [/x/g, 'ks'], [/w/g, 'v'], [/z/g, 'j'], [/ee|ii/g, 'i'], [/oo|uu/g, 'u'], [/aa/g, 'a'], [/ai|ei|ay|ey/g, 'e'], [/au|ou|ow/g, 'o'],
];

/** A Devanagari word in Latin sounds, with the unwritten "a" between two consonants. */
function fromDevanagari(word) {
  const letters = [...word.normalize('NFD')];
  let out = '';
  for (let i = 0; i < letters.length; i += 1) {
    const c = letters[i];
    if (VOWELS[c]) out += VOWELS[c];
    if (!DEV[c]) continue;
    if (letters[i + 1] === NUKTA) {
      out += DOTTED[c] ?? DEV[c];
      i += 1;
    } else out += DEV[c];
    const next = letters[i + 1];
    if (next && DEV[next] && next !== 'ं' && next !== 'ँ') out += 'a';
  }
  return out;
}

const fromRoman = (word) => ROMAN.reduce((w, [from, to]) => w.replace(from, to), word.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, ''));
const single = (w) => w.replace(/(.)\1+/g, '$1');

/** { key: the consonants, vowels: the vowels in order }: two words sound the same when the keys match and the vowels nearly do. */
export function ear(word) {
  const letters = String(word).replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  const sounds = single(DEVANAGARI.test(letters) ? fromDevanagari(letters) : fromRoman(letters));
  const consonants = single(sounds.replace(/m(?=[pb])/g, 'n').replace(/(?<=[a-z])h$/, '').replace(/[aeiou]/g, ''));
  return { key: single(consonants.replace(/(?<=.)h/g, '')), vowels: sounds.replace(/[^aeiou]/g, '') };
}

/** How many letters must change to make `a` into `b`. */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

// A glide (liye, lie) and a last nasal (nahin, nahi) are often left out.
const slim = (key) => key.replace(/y/g, '').replace(/n$/, '');

/** How alike two keys made by ear() are: 1 the same sound, 0 different. For callers that keep the keys. */
export function alikeEars(x, y) {
  const long = Math.max(x.key.length, y.key.length);
  if (!long) return x.vowels === y.vowels ? 1 : 0;
  const nearly = x.key !== y.key && slim(x.key) === slim(y.key) && Boolean(slim(x.key));
  const keys = nearly ? 0.93 : 1 - distance(x.key, y.key) / long;
  const vowels = 1 - distance(x.vowels, y.vowels) / Math.max(1, x.vowels.length, y.vowels.length);
  return 0.75 * keys + 0.25 * vowels;
}

/** How alike two words sound: 1 the same, 0 different. */
export const alike = (a, b) => alikeEars(ear(a), ear(b));
