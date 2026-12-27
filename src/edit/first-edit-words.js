// What the First edit knows about a sentence, and the checks of its promise: a sentence leaves by itself only if a
// telling that stays has the same numbers, every name and English word, the same "not", the same question word and
// most of its other words by ear; or if it broke off and one of the next two says its words again; or if it is only
// filler. Each check is its own small function (test/first-edit-promise.test.js breaks them one by one). Pure.
import { alikeEars, ear } from './ear.js';
import { numbersIn } from './spoken-numbers.js';
import { tokensOf } from './tokens.js';

// Small words that say nothing by themselves.
export const SMALL = new Set('ने को में और का के की कि से पर पे तो ये यह वो वह है हैं था थे थी हो ही भी जो जब तब अब एक कोई कुछ इस उस इसको उसको उसमें इसके उनको उनके उन्होंने उसने अपने अपनी अपना हम हमें मैंने आज जिनको लिए लिखा गया रहा रह कर करता करते करना करी किया किसी क्या क्यों कैसे ऐसा ऐसे वहाँ यहाँ हर तक बोला देते देना दी दे हाँ चलो नहीं पता बारे हुआ हुई होता होती जाता चाहिए हो् लिखके बिना यही'.split(' ')); // hinglish-ok: words he says, not UI text
const NOT = /^(nahi|nahin|nhi|nai|nehi|not|no|na|mat|bina|never|without|dont|didnt|wont|cant|cannot|doesnt|isnt|arent|wasnt|werent|couldnt|shouldnt|hasnt|havent|नहीं|नही|ना|मत|बिना|मना)$/; // hinglish-ok: negation words he says
// Numbers said as one word ("ek" is mostly the article "a", so it is not here).
const NUMBER_OF = { दो: 2, do: 2, two: 2, तीन: 3, teen: 3, three: 3, चार: 4, four: 4, पांच: 5, पाँच: 5, five: 5, छह: 6, six: 6, सात: 7, seven: 7, आठ: 8, eight: 8, नौ: 9, nine: 9, दस: 10, ten: 10, सौ: 100, हज़ार: 1000, लाख: 100000 }; // hinglish-ok: number words he says
const FILLER_WORDS = new Set(['हाँ', 'हां', 'जी', 'ये', 'यह', 'yes', 'ok', 'okay', 'so', 'तो', 'अब', 'और', 'sorry', 'umm', 'uh', 'haan', 'ठीक', 'है', 'चलो']); // hinglish-ok: filler he says
// 'how did it happen' is not 'why did it happen'.
const QUESTIONS = [/^(क्यों|क्यूं|क्यूँ|kyu|kyun|kyon|why)$/, /^(कैसे|kaise|how)$/, /^(कब|kab|when)$/, /^(कहाँ|कहां|kahan|kaha|where)$/, /^(कौन|किसने|kaun|kisne|who)$/, /^(कितने|कितना|कितनी|kitne|kitna|kitni)$/]; // hinglish-ok: question words he says

export const NEED = 0.7;
const ALL = 0.99;
const FEW_WORDS = 4;
const SAME_SOUND = 0.8;
const CLOSING = 4;
const BROKE_WORDS = 8;
const BROKE_REACH = 2;

const LATIN = /^[a-z]+$/;
const ENGLISH = /[a-z]{2}/;
const NUMBER = /^\d+([.:]\d+)*$/;

/** A word as plain letters and digits; a point or a colon stays only between two digits ("4.5" is not "45"). */
export const cleanWord = (text) => String(text).toLowerCase()
  .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
  .replace(/[^\p{L}\p{M}\p{N}.:]/gu, '')
  .replace(/(?<!\d)[.:]|[.:](?!\d)/g, '');

/** "Haan, okay": three words at most (cleaned), all of them filler. */
export const onlyFiller = (words) => words.length <= 3 && words.every((w) => FILLER_WORDS.has(w));

/** The sound of words, each heard once: { key(word), alike(a, b) }. */
export function createSound() {
  const ears = new Map();
  const pairs = new Map();
  const heard = (w) => {
    if (!ears.has(w)) ears.set(w, ear(w));
    return ears.get(w);
  };
  return {
    key: (w) => heard(w).key || w,
    alike: (a, b) => {
      // (a map in a map: joining the two words into one key cost more than hearing them)
      let row = pairs.get(a);
      if (!row) pairs.set(a, (row = new Map()));
      let score = row.get(b);
      if (score === undefined) row.set(b, (score = alikeEars(heard(a), heard(b))));
      return score;
    },
  };
}

/** Rarer words count more: a weight for each word from the number of sentences that hold it. */
export function weightsOf(lists, sound) {
  const count = new Map();
  for (const words of lists) for (const key of new Set(words.map(sound.key))) count.set(key, (count.get(key) ?? 0) + 1);
  return (w) => 1 / Math.sqrt(count.get(sound.key(w)) ?? 1);
}

/** The numbers the app's own reader hears in these words ("बारह", "paanch hazaar"). */
const heardNumbers = (words) => numbersIn(words.flatMap((w) => tokensOf(w.text).map((t) => ({ t, s: w.start, e: w.end })))).map((n) => String(n.value));

function factsOfSentence(words) {
  const all = words.map((w) => cleanWord(w.text)).filter(Boolean).map((w) => (NUMBER.test(w) ? `#${w}` : NUMBER_OF[w] !== undefined ? `#${NUMBER_OF[w]}` : w));
  const content = all.filter((w) => !SMALL.has(w));
  return {
    words,
    all,
    content,
    terms: content.filter((w) => ENGLISH.test(w)),
    other: content.filter((w) => !ENGLISH.test(w) && !w.startsWith('#') && !/\d/.test(w) && !NOT.test(w) && !QUESTIONS.some((q) => q.test(w))),
    digits: new Set(all.filter((w) => /\d/.test(w)).map((w) => w.replace(/[^\d.:]/g, ''))),
    heard: new Set(heardNumbers(words)),
    not: all.some((w) => NOT.test(w)),
    asks: QUESTIONS.map((q) => all.some((w) => q.test(w))).join(),
    // A name: a capital letter inside the sentence.
    names: words.slice(1).map((w) => String(w.text).trim()).filter((t) => /^[A-Z][A-Za-z]{2}/.test(t)).map((t) => t.replace(/[^\p{L}\p{M}\p{N}]/gu, '')),
  };
}

const holds = (set, part) => [...part].every((x) => set.has(x));

function numbersHeld(a, b) {
  return holds(b.digits, a.digits) && holds(b.heard, a.heard);
}

function englishHeld(a, b, same) {
  return a.terms.every((w) => b.all.some((x) => same(w, x)));
}

function sameNot(a, b) {
  return a.not === b.not;
}

function sameQuestion(a, b) {
  return a.asks === b.asks;
}

/** The last four sentences are the closing: what he says again there closes the story, it is not a second try. */
function sameSideOfClosing(i, j, count) {
  return (i >= count - CLOSING) === (j >= count - CLOSING);
}

/** The share of `words` that sentence words `said` also hold, rarer words counting more; `empty` when there are none. */
function shareHeld(words, said, weight, same, empty) {
  const mass = words.reduce((t, w) => t + weight(w), 0);
  if (!mass) return empty;
  return words.reduce((t, w) => t + (said.some((x) => same(w, x)) ? weight(w) : 0), 0) / mass;
}

function enoughSaid(a, b, covered, weight, same) {
  const need = a.content.length <= FEW_WORDS ? ALL : NEED;
  return covered >= need && shareHeld(a.other, b.content, weight, same, 1) >= NEED;
}

/** The checks over one recording's sentences [{ words: [{ text, start, end }] }], by their place in the list. */
export function readerOf(sentences) {
  const sound = createSound();
  // Two English words are the same word by spelling (one ending apart); across the scripts, by ear.
  const same = (a, b) => {
    if (a.startsWith('#') || b.startsWith('#')) return a === b;
    if (!LATIN.test(a) || !LATIN.test(b)) return sound.alike(a, b) >= SAME_SOUND;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    return s === l || (s.length >= 3 && l.startsWith(s) && /^(s|es|ed|d|ing|er|ly)$/.test(l.slice(s.length)));
  };
  const facts = sentences.map((s) => factsOfSentence(s.words));
  const weight = weightsOf(facts.map((f) => f.content), sound);
  const covered = (i, j) => shareHeld(facts[i].content, facts[j].content, weight, same, 0);
  const sameFacts = (i, j) => numbersHeld(facts[i], facts[j]) && englishHeld(facts[i], facts[j], same)
    && sameNot(facts[i], facts[j]) && sameQuestion(facts[i], facts[j]) && sameSideOfClosing(i, j, facts.length);
  return {
    sound,
    covered,
    /** Sentence j says sentence i again. */
    says: (i, j) => i !== j && facts[i].content.length >= 3 && sameFacts(i, j) && enoughSaid(facts[i], facts[j], covered(i, j), weight, same),
    /** Sentence i broke off and sentence j, one of the next two, says its words again. */
    saysAfterBreak: (i, j) => {
      const start = facts[i].all.slice(0, BROKE_WORDS);
      return j > i && j <= i + BROKE_REACH && start.length >= 3 && sameFacts(i, j) && start.filter((w) => facts[j].all.some((x) => same(w, x))).length / start.length >= NEED;
    },
    onlyFiller: (i) => onlyFiller(facts[i].all),
    /** The numbers and names of sentence i that none of the sentences `keep` says. */
    onlyIn: (i, keep) => [...new Set([
      ...[...facts[i].digits].filter((n) => !keep.some((j) => facts[j].digits.has(n))),
      ...[...facts[i].heard].filter((n) => !keep.some((j) => facts[j].heard.has(n))),
      ...facts[i].names.filter((name) => !keep.some((j) => facts[j].all.some((x) => same(cleanWord(name), x)))),
    ])],
  };
}
