// The heard words of a recording finished without any AI: torn numbers and hyphens joined, a day with its month written
// as a date, names and words he typed spelled as he typed them, chat spellings made the usual ones, and his own
// corrections from earlier videos. A changed word keeps what was heard (`was`), so that he sees it and can put it back.
// A common word is never touched by a sound rule, and whatever would turn a meaning round is only asked (heard-check.js).
// Pure: words in, new words out.
import { alikeEars, ear } from './ear.js';
import { PLACES, bare, isCommon, sameSpelling } from './common-words.js';

const list = (text) => text.split(' ');
const MONTHS = Object.entries({
  January: 'january janvari janwari janavari januari', February: 'february farvari farwari pharvari', March: 'march', April: 'april aprail aprel',
  May: 'may mai', June: 'june joon jun', July: 'july julai julaai julaaee', August: 'august agast agst', // hinglish-ok: months as a recogniser writes them
  September: 'september sitambar saptambar saptamabar septenbar septembar', October: 'october aktubar aktoobar oktobar', November: 'november navambar navamber', December: 'december disambar disember', // hinglish-ok: months as a recogniser writes them
});
const MONTH_OF = new Map(MONTHS.flatMap(([month, all]) => list(all).map((w) => [w, month])));
// Also a word of its own: a month only where the rest of a date stands beside it.
const DOUBLE = new Set(['mai', 'may', 'march', 'jun']);
const AFTER_DATE = new Set(['ko', 'tak']);
const DAYS = new Map(list('ek do teen chaar paanch chhe saat aath nau das gyaarah baarah terah chaudah pandrah solah satrah atharah unnis bees ikkis bais teis chaubis pachchis chhabbis sattais atthais untis tees ikattis').map((w, i) => [w, i + 1])); // hinglish-ok: the days of a month as he says them
const DAY_ALSO = new Map([['char', 4], ['panch', 5], ['gyarah', 11], ['barah', 12], ['athaara', 18], ['athara', 18], ['athaarah', 18], ['baais', 22], ['pachees', 25], ['pachis', 25], ['athais', 28], ['tis', 30]]); // hinglish-ok: the same, spelled another way
// One is "a" and two is "give" ("bata do July mein"): a day only with the rest of a date beside it, two only as the first word.
const LONELY = new Set(['ek', 'do']); // hinglish-ok: number words he says
const CHAT = new Map(list('tk>tak krte>karte krta>karta krti>karti krna>karna krne>karne krni>karni kro>karo krke>karke krega>karega krenge>karenge nhi>nahi nhin>nahi bhot>bahut bht>bahut boht>bahut kyuki>kyunki kuki>kyunki mtlb>matlab shyd>shayad jrur>zaroor rha>raha rhe>rahe rhi>rahi rhta>rehta phle>pehle aesa>aisa aese>aise aesi>aisi').map((p) => p.split('>'))); // hinglish-ok: chat spellings and the usual ones
// A small word is never part of a name heard in pieces: a name never swallows its neighbour.
const LEAN = new Set(list('ka ke ki ko ne se me mein main mai par pe hai hain ho to toh wo woh vo ye yeh aur ya ek is us iss uss in un apne apna apni tha thi the ab jab ki liye kya har bhi hi na nahi so and or of in on at a an i')); // hinglish-ok: small words as heard

const SAME_SOUND = 0.8; // how alike a name and what was heard must sound (ear.js)
const SAME_SOUND_SHORT = 0.9; // the same for a short name: one other letter is another word
const SHORT_NAME = 6;
const MIN_NAME = 5; // letters: a shorter name sounds like too many words
const MIN_TYPED = 4;
const NAME_SECONDS = 2.5; // a name is said in one go
const TORN_SECONDS = 0.6; // so are the two halves of a number
export const MAX_PAIR_WORDS = 3;

const NAMES = Object.freeze(['Anthropic', 'OpenAI', 'Google', 'Microsoft', 'DeepSeek', 'DeepMind', 'NVIDIA', 'Perplexity', 'Mistral', 'Alibaba', 'ByteDance', 'Qualcomm', 'Salesforce', 'Netflix', 'Spotify',
  'Infosys', 'Flipkart', 'Zomato', 'Swiggy', 'Cloudflare', 'GitHub', 'OnePlus', 'Xiaomi', 'Realme', 'Motorola', 'Lenovo', 'Huawei', 'Samsung', 'Claude', 'Claude Haiku', 'Claude Opus', 'Claude Sonnet',
  'ChatGPT', 'Gemini', 'Copilot', 'Midjourney', 'ElevenLabs', 'WhatsApp', 'Instagram', 'YouTube', 'Facebook', 'Telegram', 'LinkedIn', 'Canva', ...PLACES]);

export const headOf = (text) => text.match(/^[^\p{L}\p{M}\p{N}]*/u)[0];
export const tailOf = (text) => text.match(/[^\p{L}\p{M}\p{N}]*$/u)[0];
/** A text without the marks round it. */
export const inner = (text) => text.slice(headOf(text).length, text.length - tailOf(text).length || undefined);
/** `right` with the marks that stood before and after what was heard. */
const dressed = (right, first, last = first) => `${headOf(first.text)}${right}${tailOf(last.text)}`;
const heardOf = (part) => part.map((w) => w.was ?? w.text).join(' ');
const bareAll = (part) => part.map((w) => bare(w.text)).join('');
export const phrase = (text) => String(text).split(/\s+/).map(bare).filter(Boolean).join(' ');

/** `part` (heard words) said as `texts`: as many words keep their own times, else the whole time is shared by their letters. `al`, the measured time beside a word: from the first to the last. */
function madeInto(part, texts) {
  const was = heardOf(part).slice(0, 160);
  const [first, last] = [part[0], part.at(-1)];
  const { text: _t, start: _s, end: _e, doubt: _d, was: _w, al: _al, ...rest } = first;
  if (texts.length === part.length) {
    const changed = part.filter((w, i) => texts[i] !== w.text).length; // two changed together are put back together
    return texts.map((text, i) => (changed < 2 && text === part[i].text ? part[i] : { ...rest, ...(part[i].al === undefined ? {} : { al: part[i].al }), text, start: part[i].start, end: part[i].end, was: changed < 2 ? heardOf([part[i]]) : was }));
  }
  const al = first.al === undefined ? {} : { al: texts.length === 1 && part.every((w) => w.al) ? { ...first.al, e: last.al.e } : null };
  const letters = texts.map((t) => bare(t).length || 1);
  const all = letters.reduce((a, b) => a + b, 0);
  const at = (n) => Math.round((first.start + ((last.end - first.start) * letters.slice(0, n).reduce((a, b) => a + b, 0)) / all) * 1000) / 1000;
  return texts.map((text, i) => ({ ...rest, ...al, text, start: at(i), end: i === texts.length - 1 ? last.end : at(i + 1), was }));
}

/** The words as they are, with what they may be beside the first of them: he is asked (heard-check.js). */
export const proposed = (part, right) => part.map((w, k) => (k ? w : { ...w, maybe: right, ...(part.length > 1 ? { maybeWords: part.length } : {}) }));

/** One rule over all the words: rule(words, i) says { n: heard words, texts, ask? (only proposed) } or null. A word that was changed, or is asked about, is not changed again. */
function pass(words, rule) {
  const out = [];
  for (let i = 0; i < words.length;) {
    const hit = words[i].unheard || words[i].was || words[i].maybe ? null : rule(words, i);
    const part = hit && words.slice(i, i + hit.n);
    const fits = hit && part.length === hit.n && !part.some((w) => w.unheard || w.was || w.maybe);
    if (fits) out.push(...(hit.ask ? proposed(part, inner(hit.texts.join(' '))) : madeInto(part, hit.texts)));
    else out.push(words[i]);
    i += fits ? hit.n : 1;
  }
  return out;
}

const near = (a, b) => b.start - a.end <= TORN_SECONDS;

// A number that commas or points hold together: "1,200,000", "1,00,000", "4.5.1". A year ("2024,300") is none.
const ONE_NUMBER = /^[^\d.,]*\d{1,3}(?:(?:,\d{3})+|(?:,\d{2})+,\d{3}|(?:\.\d+)+)(?!\d)\D*$/;
const MAX_TORN = 9;

/** From word i on, everything that hangs on the number there by the same mark: { n: words, text, alone: a mark stood by itself }. */
function hanging(w, i) {
  const beside = (k) => (w[k] && near(w[k - 1], w[k]) ? w[k].text : '');
  const mark = beside(i + 1)[0];
  let [n, text, alone] = [1, w[i].text, false];
  while (/^[.,]$/.test(mark ?? '')) {
    const next = beside(i + n);
    const lone = next === mark && /^\d/.test(beside(i + n + 1));
    if (!lone && !(next[0] === mark && /^.\d/.test(next))) break;
    text += lone ? next + beside(i + n + 1) : next;
    n += lone ? 2 : 1;
    alone ||= lone;
  }
  return { n, text, alone };
}

/** "4 .5", "1 ,200 ,000": one number, whole or not at all; "4 . 5" may be two: asked. "chhote -mote": one word. */
function torn(w, i) {
  if (/\d$/.test(w[i].text)) {
    const { n, text, alone } = hanging(w, i);
    return n > 1 && n <= MAX_TORN && !/^[.,]$/.test(w[i - 1]?.text ?? '') && ONE_NUMBER.test(text) ? { n, texts: [text], ask: alone } : null;
  }
  const b = w[i + 1];
  return b && near(w[i], b) && /\p{L}$/u.test(w[i].text) && /^-\p{L}/u.test(b.text) ? { n: 2, texts: [w[i].text + b.text] } : null;
}

const dayOf = (text) => {
  const w = bare(text);
  const n = /^\d{1,2}$/.test(w) ? Number(w) : /^\d{1,2}(?:st|nd|rd|th)$/.test(w) ? parseInt(w, 10) : DAYS.get(w) ?? DAY_ALSO.get(w);
  return n >= 1 && n <= 31 ? n : null;
};

/** A day and its month: "18 julai", "athaara julai" -> "18 July". */
function date(w, i) {
  const [a, b] = [w[i], w[i + 1]];
  const said = b && bare(b.text);
  const month = said ? MONTH_OF.get(said) : null;
  const day = month && !tailOf(a.text) && near(a, b) ? dayOf(a.text) : null;
  if (!day) return null;
  const next = bare(w[i + 2]?.text ?? '');
  const digits = /^\d/.test(a.text);
  const lonely = LONELY.has(bare(a.text)) && (DOUBLE.has(said) || !AFTER_DATE.has(next) || (i > 0 && DAYS.get(bare(a.text)) === 2));
  const dated = AFTER_DATE.has(next) || /^20\d\d$/.test(next);
  if (lonely || (!dated && (said === 'mai' || (!digits && DOUBLE.has(said))))) return null; // hinglish-ok: "mai" is also "I" and "in"
  // Written right but for a capital letter: that is no word heard wrong.
  if (digits && said === month.toLowerCase()) return null;
  return { n: 2, texts: [digits ? a.text : dressed(String(day), a), dressed(month, b)] };
}

const plain = (w) => w.slice(headOf(w).length, tailOf(w) ? -tailOf(w).length : undefined).replace(/['’]s$/, '');
export const isCapital = (w) => /^[^\p{L}]*\p{Lu}/u.test(w) && !isCommon(w);

/** What he typed, for the rules: { names: capital words, also two or more in a row, typed: every word of four letters or more }. */
function typedWords(texts) {
  const words = texts.flatMap((t) => String(t ?? '').split(/\s+/)).filter((w) => bare(w));
  const names = [];
  words.forEach((w, i) => {
    if (!isCapital(w)) return;
    names.push(plain(w));
    if (i && isCapital(words[i - 1]) && !tailOf(words[i - 1])) names.push(`${plain(words[i - 1])} ${plain(w)}`);
  });
  return { names: [...new Set(names)], typed: [...new Set(words.map(plain).filter((w) => !names.includes(w) && bare(w).length >= MIN_TYPED && !/\d/.test(w)))] };
}

// A hashtag, a handle and "Google's" were written by somebody who knew the word.
const AS_WRITTEN = /^[#@]|['’]s(?!\p{L})/u;
const sameEar = (a, b) => a.key === b.key && a.vowels === b.vowels;
const soundOf = (name) => ({ name, size: name.split(' ').length, key: ear(name.replaceAll(' ', '')), len: bare(name).length });
const best = (known, key, len, short = SAME_SOUND_SHORT) => known.filter((x) => Math.abs(x.len - len) <= 3).map((x) => ({ ...x, a: alikeEars(x.key, key) }))
  .filter((x) => x.a >= (Math.min(x.len, len) <= SHORT_NAME ? short : SAME_SOUND)).sort((p, q) => q.a - p.a)[0];

/** "German" and "Germany", "Australian" and "Australia", "Googler" and "Google": a word made from the name, or the name from it, not the name heard wrong. */
const ENDS = ['i', 'n', 'an', 'ian', 'y', 'iya', 'r', 'er'];
const madeFrom = (said, name) => ENDS.some((end) => said === name + end || name === said + end)
  || (/(?:ian|an)$/.test(said) && ENDS.concat('a', 'ia').some((end) => name === said.replace(/(?:ian|an)$/, '') + end));

/** One to four heard words that sound like a known name. `size`: how many heard words are looked at. A name of his own that sounds nearly so may be another person, a place another place: asked. Only a place torn into more words ("phila de phia") is put together. */
const nameRule = (known, size) => (w, i) => {
  const part = w.slice(i, i + size);
  if (part.length < size || part.some((x) => /\d/.test(x.text)) || part.some((x) => LEAN.has(bare(x.text)) || AS_WRITTEN.test(x.text))) return null;
  if (part.every((x) => isCommon(x.text)) || part.at(-1).end - part[0].start > NAME_SECONDS || part.slice(0, -1).some((x) => /[.?!]$/.test(x.text))) return null;
  const said = bareAll(part);
  // Several heard words are one word only when the first and the last of them are no words of their own ("phila de phia").
  const ownEdge = isCommon(part[0].text) || isCommon(part.at(-1).text);
  const hit = said.length >= MIN_NAME ? best(known.filter((x) => x.size <= size && (x.size > 1 || size === 1 || !ownEdge)), ear(said), said.length) : null;
  if (!hit || bare(hit.name) === said || (size === 1 && madeFrom(said, bare(hit.name)))) return null;
  const texts = hit.name.split(' ');
  // A name that is right already is never swallowed by another one.
  if (part.some((x) => known.some((k) => bare(k.name) === bare(x.text)) && !texts.some((t) => bare(t) === bare(x.text)))) return null;
  return { n: size, ask: (hit.own || (hit.place && size <= hit.size)) && !sameEar(hit.key, ear(said)), texts: texts.map((t, k) => (k ? '' : headOf(part[0].text)) + t + (k === texts.length - 1 ? tailOf(part.at(-1).text) : '')) };
};

const starts = (w, i) => !i || /[.?!]$/.test(w[i - 1].text);
const upper = (text) => text[0].toUpperCase() + text.slice(1);
/** `right` with a capital where the heard word had one. */
const cased = (right, w) => (/^\p{Lu}/u.test(w.text) ? upper(right) : right);

/** A heard word that sounds like a word he typed. It becomes that word only when both are no common word and no name; else he is asked. */
const typedRule = (typed) => (w, i) => {
  const said = bare(w[i].text);
  if (said.length < MIN_TYPED || /\d/.test(said) || isCommon(w[i].text) || AS_WRITTEN.test(w[i].text)) return null;
  const hit = best(typed, ear(said), said.length, SAME_SOUND);
  return hit && !sameSpelling(hit.name, said) ? { n: 1, ask: isCommon(hit.name) || isCapital(w[i].text), texts: [dressed(starts(w, i) && /^\p{Lu}/u.test(w[i].text) ? upper(hit.name) : hit.name === hit.name.toUpperCase() ? hit.name : hit.name.toLowerCase(), w[i])] } : null;
};

function chat(w, i) {
  const right = CHAT.get(bare(w[i].text));
  return right && !/^\p{Lu}{2,}$/u.test(inner(w[i].text)) && right !== bare(w[i].text) ? { n: 1, texts: [dressed(cased(right, w[i]), w[i])] } : null;
}

/** Does `heard` stand in what he typed for this video, or sound just like a name in it that is not `right`? Then that wins over a pair of another video. */
const typedWins = (own, heard, right) => [...own.names, ...own.typed].some((name) => phrase(name) !== phrase(right)
  && (phrase(name) === phrase(heard) || sameEar(ear(name.replaceAll(' ', '')), ear(heard.replaceAll(' ', '')))));

/** Pairs he taught: { heard phrase -> right }; one heard phrase with two answers is left out (it is asked). */
export function pairMap(pairs) {
  const all = new Map();
  for (const { heard, right } of pairs) {
    const key = phrase(heard);
    all.set(key, all.has(key) && all.get(key) !== right ? null : right);
  }
  return new Map([...all].filter(([key, right]) => key && right));
}
/** `right` word by word, with the marks before the first heard word and after the last. */
const written = (right, first, last) => right.split(' ').map((t, k, all) => (k ? '' : headOf(first.text)) + t + (k === all.length - 1 ? tailOf(last.text) : ''));
const pairRule = (map, size, asks) => (w, i) => {
  const heard = w.slice(i, i + size).map((x) => bare(x.text)).join(' ');
  const right = map.get(heard);
  if (!right) return null;
  return { n: size, ask: asks.has(heard), texts: written(right, w[i], w[i + size - 1]) };
};

/** The heard words with some of them written another way: fixes [{ first, last, right }] by their numbers. A word the app changed already stays. */
export function respell(words, fixes) {
  const at = new Map(fixes.map((f) => [f.first, f]));
  return pass(words, (w, i) => { const f = at.get(i); return f ? { n: f.last - f.first + 1, texts: written(f.right, w[f.first], w[f.last]) } : null; });
}

/**
 * The words finished: a new list. typed: what he typed for this video (its title, its topic); pairs: [{ heard, right, ask? (only proposed) }] he
 * corrected before; kept: phrases he put back in this video, never changed again.
 */
export function finishWords(words, { typed = [], pairs = [], kept = [] } = {}) {
  const own = typedWords(typed);
  const stays = new Set(kept.map(phrase));
  const known = [...new Set([...own.names, ...NAMES])].map((name) => ({ ...soundOf(name), own: !NAMES.includes(name), place: PLACES.includes(name) }));
  const typedKnown = own.typed.map(soundOf);
  const map = pairMap(pairs.filter(({ heard, right }) => !typedWins(own, heard, right)));
  const asks = new Set(pairs.filter((p) => p.ask).map((p) => phrase(p.heard)));
  // What he put back stays as heard, whatever rule would change it.
  const guarded = (rule) => (w, i) => { const hit = rule(w, i); return hit && stays.has(phrase(heardOf(w.slice(i, i + hit.n)))) ? null : hit; };
  const rules = [
    ...[3, 2, 1].map((n) => pairRule(map, n, asks)), torn, date, ...[4, 3, 2, 1].map((n) => nameRule(known, n)), typedRule(typedKnown), chat,
  ].map(guarded);
  return rules.reduce((out, rule) => pass(out, rule), words);
}

/** Whether this is a name of the app's own list, no place. */
export const isAppName = (text) => NAMES.some((name) => phrase(name) === phrase(text) && !PLACES.includes(name));

/** Whether a word or phrase is a name the app or he knows, as it is written. */
export const knownWord = (typed = []) => {
  const own = typedWords(typed);
  const all = new Set([...NAMES, ...own.names, ...own.typed].flatMap((n) => [n, ...n.split(' ')]).map(bare));
  return (text) => all.has(bare(text)) || all.has(bare(text).replace(/s$/, ''));
};
