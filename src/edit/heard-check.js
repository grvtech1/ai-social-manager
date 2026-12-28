// What is shown of the finished words (heard-finish.js): which ones the app changed, and which ones he should listen to.
// To check is not what the recogniser was unsure of (it marks more right words than wrong ones) but what is in no list:
// no common word, no name, nothing he typed. A word that would turn the meaning round is always asked, never changed.
// Pure.
import { ear } from './ear.js';
import { COMMON_WORDS, EVERYDAY, bare, isCommon } from './common-words.js';
import { knownWord, phrase, MAX_PAIR_WORDS } from './heard-finish.js';

const set = (text) => new Set(text.split(' '));
const NO = set('nahi nahin'); // hinglish-ok: the word this rule looks for
const NOT_WHO = set('ko se me mein main mai par pe ka ke ki aur to toh hi bhi bilkul kabhi kuch koi kyun kyunki lekin agar ya na ye yeh jo jab tab ab usko isko mujhe unko tumko aapko hume humein hamein use ise unhe inhe unhone inhone maine humne usne isne tumne aapne kisne jisne'); // hinglish-ok: words that are nobody who did something, or say so already
const WHO = new Map(['unhon', 'inhon', 'jinhon', 'kinhon'].map((w) => [w, `${w}e`])); // hinglish-ok: "unhon nahi bola" may be "unhone bola" and "unhone nahi bola"
const DID = set('bola boli bole kiya kiye kari kaha kahi kahe bataya batayi diya diye di dee liya liye li likha likhi banaya banayi bheja bheji dekha dekhi suna sikhaya dikhaya samjhaya pucha poocha puchha rakha socha maana roka hataya chalaya'); // hinglish-ok: finished actions as heard
const FINISHED = set('di diya diye dee kiya kiye kari ki bola boli bole kaha kahi bataya batayi likha likhi liya li banaya banayi bheja bheji dikhaya sikhaya hataya roka'); // hinglish-ok: finished actions
const REST = set('hai hain tha thi the'); // hinglish-ok: what may stand after them
const TAK = 'tak'; // hinglish-ok: "until"
const HEARD_AS_MONTHS = set('main mein me min'); // hinglish-ok: how "mahine" is heard short
const NUMBER = /^(?:\d{1,2}|ek|do|teen|char|chaar|paanch|chhe|saat|aath|nau|das)$/; // hinglish-ok: number words

const ends = (text) => /[.?!]$/.test(text);

/** Letters that sound nearly the same made one: "garta" and "karta", "cheech" and "cheez". */
const rough = (text) => {
  const { key, vowels } = ear(bare(text));
  return `${key.replace(/g/g, 'k').replace(/d/g, 't').replace(/b/g, 'p').replace(/j/g, 'c').replace(/v/g, 'f').replace(/(.)\1+/g, '$1')} ${vowels}`;
};
let soundsLike = null; // made on the first question, once
const byRough = () => (soundsLike ??= COMMON_WORDS.reduce((all, w) => { const k = rough(w); return all.set(k, [...(all.get(k) ?? []), w]); }, new Map()));
const oneOf = (found) => (new Set(found.map((x) => ear(x).key + ear(x).vowels)).size === 1 ? found[0] : null);
/** The one common word that sounds like this one, or null when there is none or more than one. The everyday words count before the made forms of verbs. */
export function soundsLikeOne(text) {
  const w = bare(text);
  if (w.length < 4 || ear(w).key.length < 2) return null;
  const found = (byRough().get(rough(w)) ?? []).filter((x) => Math.abs(x.length - w.length) <= 2);
  return oneOf(found.filter((x) => EVERYDAY.has(x))) ?? oneOf(found);
}

/** The words the app changed: [{ firstWord, lastWord, heard, now }]. Two words made of one stretch are one change. */
export function changesIn(words) {
  return words.reduce((all, w, i) => {
    if (!w.was) return all;
    const last = all.at(-1);
    if (last && last.lastWord === i - 1 && last.heard === w.was && w.was.includes(' ')) return [...all.slice(0, -1), { ...last, lastWord: i, now: `${last.now} ${w.text}` }];
    return [...all, { firstWord: i, lastWord: i, heard: w.was, now: w.text }];
  }, []);
}

/** [first, last] of every sentence, by its end mark. */
function sentences(words) {
  const out = [];
  let from = 0;
  words.forEach((w, i) => { if (ends(w.text) || i === words.length - 1) { out.push([from, i]); from = i + 1; } });
  return out;
}

/** "AI nahi police ko tips di": who did it, then "nahi" where "ne" belongs, and a finished action at the end. */
function turnedRound(words, [a, b]) {
  const t = words.slice(a, b + 1).map((w) => bare(w.text));
  const at = t.findIndex((x) => NO.has(x));
  const end = t.findLastIndex((x) => !REST.has(x));
  const asks = at >= 1 && at <= 3 && t.filter((x) => NO.has(x)).length === 1 && !t.includes('ne') && FINISHED.has(t[end]) && end - at >= 2 && !NOT_WHO.has(t[at - 1]); // hinglish-ok: the words this rule looks for
  return asks ? [{ firstWord: a + at, lastWord: a + at, why: 'turns', right: 'ne' }] : []; // hinglish-ok: the proposal is his own language
}

/** "unhon nahi bola": "unhone bola" or "unhone nahi bola". The two say the opposite, so he says which. */
function whoDidIt(words, i) {
  const right = WHO.get(bare(words[i].text));
  return right && NO.has(bare(words[i + 1]?.text ?? '')) && DID.has(bare(words[i + 2]?.text ?? '')) && !ends(words[i + 1].text)
    ? [{ firstWord: i, lastWord: i + 1, why: 'turns', right, rights: [right, `${right} ${bare(words[i + 1].text)}`] }] : [];
}

/** What was only proposed, by the app's rules or the free AI: one stretch of words, one question. */
const maybes = (words) => words.flatMap((w, i) => {
  const n = w.maybeWords ?? 1;
  if (!w.maybe || i + n > words.length || words.slice(i, i + n).some((x) => x.was)) return [];
  return [{ firstWord: i, lastWord: i + n - 1, why: NO.has(bare(w.text)) || NO.has(bare(w.maybe)) ? 'turns' : 'unknown', right: w.maybe }];
});

/** "2 main tak": a number, then a word that is no unit, then "until". Months or minutes: he says which. */
const monthsAt = (words, i) => NUMBER.test(bare(words[i - 1]?.text ?? '')) && HEARD_AS_MONTHS.has(bare(words[i].text)) && bare(words[i + 1]?.text ?? '') === TAK;

/**
 * What he should listen to: [{ firstWord, lastWord, why: 'unknown' | 'turns' | 'two', right?, rights? (every reading, where there are two) }], in order. typed: what he typed
 * for this video; fine: phrases he said are right (phrase()); two: heard phrases he corrected in two ways, Map(phrase -> [right]).
 */
export function doubtsIn(words, { typed = [], fine = new Set(), two = new Map() } = {}) {
  const known = knownWord(typed);
  const out = [];
  const add = (d) => { if (!fine.has(doubtKey(words, d)) && !out.some((x) => x.firstWord <= d.lastWord && d.firstWord <= x.lastWord)) out.push(d); };
  maybes(words).forEach(add);
  words.flatMap((_, i) => whoDidIt(words, i)).forEach(add);
  sentences(words).flatMap((s) => turnedRound(words, s)).forEach(add);
  words.forEach((w, i) => {
    if (w.unheard) return;
    for (let n = MAX_PAIR_WORDS; n >= 1; n -= 1) {
      const said = two.size && i + n <= words.length ? two.get(words.slice(i, i + n).map((x) => bare(x.text)).join(' ')) : null;
      if (said) add({ firstWord: i, lastWord: i + n - 1, why: 'two', right: said[0] });
    }
    const letters = bare(w.text);
    if (monthsAt(words, i)) add({ firstWord: i, lastWord: i, why: 'unknown', right: 'mahine' }); // hinglish-ok: the proposal is his own language
    else if (!w.was && letters.length > 1 && !/\d/.test(letters) && !isCommon(w.text) && !known(w.text)) add({ firstWord: i, lastWord: i, why: 'unknown', ...(soundsLikeOne(w.text) ? { right: soundsLikeOne(w.text) } : {}) });
  });
  return out.sort((x, y) => x.firstWord - y.firstWord);
}

/** What is kept when he says that a doubt is right as it stands: the word, or with its neighbours where only they make it doubtful. */
export const doubtKey = (words, { firstWord, lastWord, why }) => phrase(words.slice(why === 'turns' ? Math.max(0, firstWord - 1) : firstWord, lastWord + (why === 'turns' ? 2 : 1)).map((w) => w.text).join(' '));
