// What the First edit knows about a sentence, and the checks of its promise. By the rules alone a sentence leaves only if a telling that stays is
// the very same words (same-words.js), if it is the broken-off start of the next line, or if it is only filler. Where the model calls it a repeat or a
// slip too, the telling that stays must have the same numbers, every name and English word, the same "not", the same question and every other word of
// it by ear, in its order, but the joiners. What is only near is asked. Each check is its own small function (test/first-edit-promise.test.js breaks them one by one). Pure.
import { alikeEars, ear } from './ear.js';
import { numbersIn } from './spoken-numbers.js';
import { brokenStart, plainWords, sameWords } from './same-words.js';
import { tokensOf } from './tokens.js';
import { romaniseToken } from '../media/romanise.js';
import { JOINERS, SMALL_ROMAN, bothScripts, hindiSound, isPlainHindi } from './roman-hindi.js';

// Small words that say nothing by themselves, in both scripts.
export const SMALL = new Set([...bothScripts('ने को में और का के की कि से पर पे तो ये यह वो वह है हैं था थे थी हो ही भी जो जब तब अब एक कोई कुछ इस उस इसको उसको उसमें इसके उनको उनके उन्होंने उसने अपने अपनी अपना हम हमें मैंने आज जिनको लिए लिखा गया रहा रह कर करता करते करना करी किया किसी क्या क्यों कैसे ऐसा ऐसे वहाँ यहाँ हर तक बोला देते देना दी दे हाँ चलो नहीं पता बारे हुआ हुई होता होती जाता चाहिए हो् लिखके बिना यही'.split(' ')), ...SMALL_ROMAN]); // hinglish-ok: words he says, not UI text
const NOT = /^(nahi|nahin|nhi|nai|nehi|not|no|na|mat|bina|never|without|dont|didnt|wont|cant|cannot|doesnt|isnt|arent|wasnt|werent|couldnt|shouldnt|hasnt|havent|नहीं|नही|ना|न|मत|बिना|मना)$/; // hinglish-ok: negation words he says
// Each of these is a "not" of its own: "mustn't" is not "needn't", and a "naa" at the end only asks for a yes.
const NOT_TOO = /^(naa|wouldnt|hadnt|aint|mustnt|neednt|mightnt|shant)$/; // hinglish-ok: negation words he says
const isNot = (w) => NOT.test(w) || NOT_TOO.test(w);
// Numbers said as one word ("ek" is mostly the article "a", so it is not here).
const NUMBER_OF = { दो: 2, do: 2, two: 2, तीन: 3, teen: 3, three: 3, चार: 4, four: 4, पांच: 5, पाँच: 5, five: 5, छह: 6, six: 6, सात: 7, seven: 7, आठ: 8, eight: 8, नौ: 9, nine: 9, दस: 10, ten: 10, सौ: 100, हज़ार: 1000, लाख: 100000 }; // hinglish-ok: number words he says
// Said in Latin letters: a "yes", a sound, a thank you, and three whole phrases. Not here: "ab theek hai", "ye hai", which may be what came of the story.
const FILLER = /^(?:(?:haan|han|haa|ha|ji|yes|ok|okay|hmm?|umm?|uh|bye|thanks|thank you|theek hai|thik hai|theek h|ye haan|yeh haan|chalo(?= (?:thank|bye|ok|theek|thik)))(?: |$))+$/; // hinglish-ok: filler he says
// 'how did it happen' is not 'why did it happen'.
const QUESTIONS = [/^(क्यों|क्यूं|क्यूँ|kyu|kyun|kyon|why)$/, /^(कैसे|kaise|how)$/, /^(कब|kab|when)$/, /^(कहाँ|कहां|kahan|kaha|where)$/, /^(कौन|किसने|kaun|kisne|who)$/, /^(कितने|कितना|कितनी|kitne|kitna|kitni)$/, /^(क्या|kya|what)$/]; // hinglish-ok: question words he says

const HOW_MUCH = 5; // its place in QUESTIONS
// "What is it" asks; "what I found" and "how I fixed it" do not.
const ENGLISH_QUESTION = /^(why|how|when|where|who|what)$/;
const ASKS_NEXT = /^(is|are|was|were|am|do|does|did|can|could|will|would|should|has|have|much|many|happens|happened)$/;

export const NEED = 0.7;
const FEW_WORDS = 4;
const ENOUGH = 3; // words that say something, for one sentence to be known in another
const SAME_SOUND = 0.8;
const CLOSING = 4;
const BROKE_REACH = 2;

const LATIN = /^[a-z]+$/;
const ENGLISH = /[a-z]{2}/;
// The capital letter of a name inside a sentence.
const CAPITAL = /^[^\p{L}]*[A-Z][a-z]{2}/u;
const NUMBER = /^\d+([.:]\d+)*$/;

/** A word as plain letters and digits; a point or a colon stays only between two digits ("4.5" is not "45"). */
export const cleanWord = (text) => String(text).toLowerCase()
  .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
  .replace(/[^\p{L}\p{M}\p{N}.:]/gu, '')
  .replace(/(?<!\d)[.:]|[.:](?!\d)/g, '');

/** "Haan, okay", "theek hai": three words at most (cleaned) that say nothing. */
export const onlyFiller = (words) => words.length <= 3 && FILLER.test(words.map((w) => (LATIN.test(w) ? w : romaniseToken(w))).join(' '));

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

/** An English word or a name: it must be said again as it is. Every Latin word that is not on the list of plain Hindi is one. */
const isTerm = (w) => ENGLISH.test(w) && !isPlainHindi(w) && !isNot(w) && !QUESTIONS.some((q) => q.test(w));

function factsOfSentence(words) {
  const all = words.map((w) => cleanWord(w.text)).filter(Boolean).map((w) => (NUMBER.test(w) ? `#${w}` : NUMBER_OF[w] !== undefined ? `#${NUMBER_OF[w]}` : w));
  const content = all.filter((w) => !SMALL.has(w) || isNot(w));
  const named = new Set(words.slice(1).filter((w) => CAPITAL.test(String(w.text).trim())).map((w) => cleanWord(w.text)));
  const terms = content.filter((w) => isTerm(w) || (named.has(w) && LATIN.test(w)));
  return {
    words,
    all,
    content,
    terms,
    must: all.filter((w) => !JOINERS.has(w) && !terms.includes(w) && !/\d/.test(w) && !isNot(w) && !QUESTIONS.some((q) => q.test(w))),
    said: all.filter((w) => !JOINERS.has(w)),
    digits: new Set(all.filter((w) => /\d/.test(w)).map((w) => w.replace(/[^\d.:]/g, ''))),
    heard: new Set(heardNumbers(words)),
    not: [all.some((w) => NOT.test(w)), ...all.filter((w) => NOT_TOO.test(w))].join(),
    asks: [...QUESTIONS.map((q) => all.some((w) => q.test(w))), words.some((w) => String(w.text).includes('?'))].join(),
    plain: plainWords(words, { isFiller: (texts) => onlyFiller(texts.map(cleanWord)), isNot: (text) => isNot(cleanWord(text)) }),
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

/** With only two words that say something most of the small ones must be said again too. */
function longEnough(a, b, same) {
  if (a.content.length >= ENOUGH) return true;
  return a.content.length === 2 && a.all.length > FEW_WORDS && shareHeld(a.all, b.all, () => 1, same, 0) >= NEED;
}

/** One word that is not said again ("kal" for "aaj", "usne" for "maine") may be another meaning, so there is no share here. */
function wordsHeld(a, b, same) {
  return a.must.every((w) => b.said.some((x) => same(w, x)));
}

// "... nobody knew | ki kya hua hai": the rest of the sentence before it, cut off by a pause.
const CARRIES_ON = /^(ki|कि)$/; // hinglish-ok: a word he says

/** "Kitna paani kha jaata hai", "kyun ...", "... hai?": what is said next may be its answer. */
export function asks(text) {
  const words = text.split(/\s+/).map(cleanWord);
  return /\?\W*$/.test(text) || (!CARRIES_ON.test(words[0]) && words.some((w, i) => QUESTIONS.some((q, k) => q.test(w) && (k === HOW_MUCH || (i < 2 && (!ENGLISH_QUESTION.test(w) || ASKS_NEXT.test(words[i + 1])))))));
}

/** "Kitna paani", "how much water": its answer is a number. */
export const asksHowMuch = (text) => /\bhow (much|many)\b/i.test(text) || text.split(/\s+/).some((w) => QUESTIONS[HOW_MUCH].test(cleanWord(w)));

/** A number in digits or in words; "ek" alone is mostly the article "a". */
export const saysNumber = (text) => heardNumbers(text.split(/\s+/).map((w) => ({ text: w, start: 0, end: 0 }))).some((n) => n !== '1');

/** "The friend gave the brother" has all the words of "the brother gave the friend": those that both hold must stand in the same order. */
function sameOrder(a, b, same) {
  let from = 0;
  return a.said.filter((w) => b.said.some((x) => same(w, x))).every((w) => {
    const at = b.said.findIndex((x, i) => i >= from && same(w, x));
    from = at + 1;
    return at >= 0;
  });
}

/** The checks over one recording's sentences [{ words: [{ text, start, end }] }], by their place in the list. */
export function readerOf(sentences) {
  // What two words are to each other is worked out once: in a long talk the same two meet in thousands of pairs of sentences.
  const once = (test) => {
    const rows = new Map();
    return (a, b) => {
      let row = rows.get(a);
      if (!row) rows.set(a, (row = new Map()));
      let answer = row.get(b);
      if (answer === undefined) row.set(b, (answer = test(a, b)));
      return answer;
    };
  };
  const sound = createSound();
  // Two English words are the same word by spelling (one ending apart); Hindi words, and words across the scripts, by ear. Two Hindi words that are nearly
  // alike ("khola", "khula") are the same only for a question (`near`), never for a sentence to leave (`same`).
  const kinds = new Map();
  const isHindi = (w) => {
    if (!kinds.has(w)) kinds.set(w, !LATIN.test(w) || SMALL.has(w) || isPlainHindi(w));
    return kinds.get(w);
  };
  const wordTest = (strict) => (a, b) => {
    if (a.startsWith('#') || b.startsWith('#')) return a === b;
    const [ha, hb] = [isHindi(a), isHindi(b)];
    if (strict && ((ha && hb) || !LATIN.test(a) || !LATIN.test(b))) return hindiSound(a) === hindiSound(b);
    if (!LATIN.test(a) || !LATIN.test(b) || (ha && hb)) return sound.alike(a, b) >= SAME_SOUND;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    return s === l || (s.length >= 3 && l.startsWith(s) && /^(s|es|ed|d|ing|er|ly)$/.test(l.slice(s.length)));
  };
  const same = once(wordTest(true));
  const near = once(wordTest(false));
  const facts = sentences.map((s) => factsOfSentence(s.words));
  const weight = weightsOf(facts.map((f) => f.content), sound);
  const covered = (i, j) => shareHeld(facts[i].content, facts[j].content, weight, near, 0);
  // (the quick checks first: most pairs of a long talk end there)
  const alike = (i, j) => sameSideOfClosing(i, j, facts.length) && sameNot(facts[i], facts[j]) && sameQuestion(facts[i], facts[j]) && numbersHeld(facts[i], facts[j]) && englishHeld(facts[i], facts[j], same);
  const sameFacts = (i, j) => alike(i, j) && sameOrder(facts[i], facts[j], same);
  const starts = (i, j) => j > i && sentences[i].takeId === sentences[j].takeId && brokenStart(facts[i].plain, facts[j].plain, sentences[i].words.at(-1).text) && sameFacts(i, j);
  const nearlySays = (i, j) => facts[i].content.length > 1 && covered(i, j) >= NEED;
  return {
    sound,
    covered,
    /** Sentence j is sentence i word for word: enough for it to leave by the rules alone. */
    repeats: (i, j) => i !== j && sameWords(facts[i].plain, facts[j].plain) && sameSideOfClosing(i, j, facts.length) && longEnough(facts[i], facts[j], same),
    /** Sentence i is a start he broke off: the next line of the take, after other such starts at most, begins with its words. */
    startOf: (i, j) => starts(i, j) && Array.from({ length: j - i - 1 }, (_, n) => i + 1 + n).every((k) => starts(k, j)),
    /** Sentence j says every word of sentence i again, by ear: enough for it to leave where the model says so too. */
    says: (i, j) => i !== j && alike(i, j) && wordsHeld(facts[i], facts[j], same) && sameOrder(facts[i], facts[j], same) && longEnough(facts[i], facts[j], same),
    /** Sentence j says most of sentence i, two words or more: not enough for it to leave, enough for a question. */
    nearlySays,
    /** The same without the model: nor do they differ in a number, an English word, a name, a "not" or a question. */
    mayRepeat: (i, j) => i !== j && alike(i, j) && nearlySays(i, j),
    /** Sentence i broke off and sentence j, one of the next two, says its words again. */
    saysAfterBreak: (i, j) => j > i && j <= i + BROKE_REACH && facts[i].all.length >= 3 && sameFacts(i, j) && wordsHeld(facts[i], facts[j], same),
    onlyFiller: (i) => onlyFiller(facts[i].all),
    /** "Is it true? Yes.": filler that may answer the question before it. */
    mayAnswer: (i) => i > 0 && facts[i - 1].asks.includes('true'),
    /** The numbers and names of sentence i that none of the sentences `keep` says. */
    onlyIn: (i, keep) => [...new Set([
      ...[...facts[i].digits].filter((n) => !keep.some((j) => facts[j].digits.has(n))),
      ...[...facts[i].heard].filter((n) => !keep.some((j) => facts[j].heard.has(n))),
      ...facts[i].names.filter((name) => !keep.some((j) => facts[j].all.some((x) => same(cleanWord(name), x)))),
    ])],
  };
}
