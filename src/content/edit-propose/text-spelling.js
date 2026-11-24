// R5 P3a (plan 3 step 5, decision D4): may this caption text replace that one? Spelling only.
// A free model must never be able to change what he says by a "spelling fix". Edit distance alone cannot tell: 'two'/'ten',
// 'not'/'now', 'Musk'/'Mask' are one or two letters apart. So these are protected and must come out exactly as they went in:
//   - numbers as values (1,000 = 1000), with the unit letters stuck to them (5k, 10cr), and the symbols $ EUR RS GBP % + and a sign minus;
//   - number words, English and Hinglish (forty, million, paanch, lakh, crore), and negations (not, never, nahi, mat, don't, without);
//   - names: a capitalised word that does not start a sentence (the rule is off for a caption written all in capitals);
//   - a word of 4 letters or fewer may change only by case, or by one letter added or dropped when the other word is longer than 4
//     (yaha -> yahan), or by a listed typing slip (teh -> the): no dictionary exists here, so when unsure the change is refused;
//   - a prefix that negates (legal -> illegal, possible -> impossible) is never added or dropped.
//   - a pair of different words that look alike (confusables.js: hiring/firing, accept/except, kabhi/sabhi) is refused in both directions.
// Whatever remains must be the same number of words (or one word joined or split), no word changed by more than ONE edit
// (insert, delete, substitute or an adjacent swap; two for a word of 9 letters or more), and at most 30% of all the letters changed.
// Pure: strings in, a boolean out; it never throws.
import { CONFUSABLE } from './confusables.js';
import { reveal } from './invisible.js';

const MAX_COMPARED = 1000; // letters: a caption is at most 400, and the comparison is quadratic
const MAX_RAW = MAX_COMPARED * 4;
const MAX_SHARE = 0.3; // of the letters, over the whole caption
const MAX_WORD_EDITS = 1; // edits, in any one word of 5-8 letters
const MAX_LONG_EDITS = 2; // edits, in a word of LONG letters or more
const LONG = 9; // letters
const SHORT = 4; // letters: a word this short may hardly change
const REFUSED = Infinity;

const wordSet = (text) => new Set(text.split(' '));
const NUMBER_WORDS = wordSet('zero two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion dozen ek do teen char paanch chhe saat aath nau das gyarah barah terah chaudah pandrah solah satrah atharah unnis bees tees chalis pachas saath sattar assi nabbe sau hazaar lakh crore arab dedh dhai');
const NEGATIONS = wordSet('not no never nahi mat na without none nothing nobody nowhere neither nor cannot cant dont wont isnt arent wasnt werent doesnt didnt couldnt shouldnt wouldnt havent hasnt hadnt aint mustnt neednt mightnt shant'); // hinglish-ok: spelling-check matching data, not UI text
const OPPOSITES = wordSet('increase increased increases decrease decreased decreases');
const SPELLINGS = new Map(Object.entries({ nahin: 'nahi', nhi: 'nahi', nahee: 'nahi', naa: 'na', hazar: 'hazaar', lac: 'lakh', lakhs: 'lakh', karod: 'crore', panch: 'paanch', chaar: 'char', chhah: 'chhe', che: 'chhe' })); // hinglish-ok: spelling-check matching data, not UI text
const TYPING_SLIPS = wordSet('teh>the hte>the adn>and nad>and taht>that wiht>with yuo>you jsut>just thsi>this');
const NEGATING_PREFIXES = Object.freeze(['un', 'in', 'im', 'il', 'ir', 'dis', 'non', 'anti', 'mis', 'de']);

/** The protected word this is (spelling variants counted as one), or null. */
const protectedWord = (word) => {
  const base = SPELLINGS.get(word) ?? word;
  return NUMBER_WORDS.has(base) || NEGATIONS.has(base) || OPPOSITES.has(base) ? base : null;
};

// 1,000,000 and 10,00,000 are the numbers 1000000: a thousands comma is not a change.
const THOUSANDS = /(?<![\d,])\d{1,3}(?:,\d{3})+(?!\d)|(?<![\d,])\d{1,3}(?:,\d{2})+,\d{3}(?!\d)/g;
// The symbols that change what a number means, a sign minus (also with a space before the number), and a number with the unit letters stuck to it.
const ITEM = /[$%+\u{20AC}\u{20B9}\u{A3}\u{A5}]|(?<![\p{L}\p{N}])[-\u{2212}\u{2013}][ \t]?(?=[\p{N}$\u{20AC}\u{20B9}\u{A3}\u{A5}])|\p{N}+(?:\.\p{N}+)?\p{L}*/gu;
const WORD = /[\p{L}\p{M}\p{N}]+(?:['\u{2019}][\p{L}\p{M}\p{N}]+)*/gu;
const SENTENCE_END = /[.!?\u{964}\u{2026}\n]/u;

const shown = (text) => reveal(text).replace(THOUSANDS, (m) => m.replaceAll(',', ''));
const itemsOf = (text) => (text.match(ITEM) ?? []).map((s) => s.toLowerCase().replace(/[\u{2212}\u{2013}]/gu, '-').trim());
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const capitalised = (raw) => /^\p{Lu}/u.test(raw) && !/^I(?:['\u{2019}]|$)/u.test(raw); // not the pronoun I, I'm

/** [{ low, name }] for each word: lower case without apostrophes, and whether it is a name (capitalised, not starting a sentence). */
function tokensOf(text) {
  const cased = /\p{Ll}/u.test(text);
  const out = [];
  let end = 0;
  for (const m of text.matchAll(WORD)) {
    const starts = out.length === 0 || SENTENCE_END.test(text.slice(end, m.index));
    out.push({ low: m[0].replace(/['\u{2019}]/gu, '').toLowerCase(), name: cased && !starts && capitalised(m[0]) });
    end = m.index + m[0].length;
  }
  return out;
}

/** Edits between two strings: insert, delete, substitute; with `swaps`, an adjacent swap is one edit too (Damerau). */
function distance(a, b, swaps = false) {
  let [older, prev] = [null, Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const swapped = swaps && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), swapped ? older[j - 2] + 1 : Infinity));
    }
    [older, prev] = [prev, row];
  }
  return prev[b.length];
}

const negates = (x, y) => NEGATING_PREFIXES.some((p) => (x === p + y && y.length >= 3) || (y === p + x && x.length >= 3));

/** Letters changed between two words, or REFUSED when the change is not a plain spelling fix. */
function wordCost(x, y) {
  if (x.low === y.low) return 0;
  if (x.name || protectedWord(x.low) !== protectedWord(y.low) || negates(x.low, y.low) || CONFUSABLE.has(`${x.low}>${y.low}`)) return REFUSED;
  const [shorter, longer] = [Math.min(x.low.length, y.low.length), Math.max(x.low.length, y.low.length)];
  const d = distance(x.low, y.low);
  if (longer <= SHORT) return TYPING_SLIPS.has(`${x.low}>${y.low}`) ? d : REFUSED;
  if (shorter <= SHORT) return d === 1 && longer - shorter === 1 ? 1 : REFUSED;
  const edits = distance(x.low, y.low, true);
  return edits <= (shorter >= LONG ? MAX_LONG_EDITS : MAX_WORD_EDITS) ? edits : REFUSED;
}

// Two words written as one (or one as two) keep the letters, so a protected word is never joined or split: with out, no body.
const joinedProtected = (t) => t.parts !== undefined && [t.low, ...t.parts].some((w) => protectedWord(w) !== null);
const costOf = ([x, y]) => (joinedProtected(x) || joinedProtected(y) ? REFUSED : wordCost(x, y));
const merge = (a, b) => ({ low: a.low + b.low, name: a.name || b.name, parts: [a.low, b.low] });

/** Every way the longer text is the shorter one with two neighbouring words written as one: a list of [before, after] word pairs. */
function joinings(before, after) {
  const beforeLonger = before.length > after.length;
  const [long, short] = beforeLonger ? [before, after] : [after, before];
  return short.map((_, at) => short.map((s, k) => {
    const l = k < at ? long[k] : k === at ? merge(long[k], long[k + 1]) : long[k + 1];
    return beforeLonger ? [l, s] : [s, l];
  }));
}

const wordsFit = (ta, tb) => (ta.length === tb.length
  ? ta.every((t, i) => Number.isFinite(costOf([t, tb[i]])))
  : joinings(ta, tb).some((pairs) => pairs.reduce((sum, pair) => sum + costOf(pair), 0) <= 1));

/** D4: may `after` replace the caption text `before`? See the top of this file for what is protected. */
export function isSpellingOnly(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string' || before.length > MAX_RAW || after.length > MAX_RAW) return false;
  const [sa, sb] = [shown(before), shown(after)];
  const [ta, tb] = [tokensOf(sa), tokensOf(sb)];
  if (ta.length === 0 || tb.length === 0 || Math.abs(ta.length - tb.length) > 1 || !sameList(itemsOf(sa), itemsOf(sb))) return false;
  const [a, b] = [ta.map((t) => t.low).join(' '), tb.map((t) => t.low).join(' ')];
  if (a.length > MAX_COMPARED || b.length > MAX_COMPARED || distance(a, b) / Math.max(a.length, b.length) > MAX_SHARE) return false;
  return wordsFit(ta, tb);
}
