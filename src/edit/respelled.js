// Two texts of one sentence, what was heard and what it shall say: where they differ, whether that is only the right spelling
// of the same words (a correction) or other words (a free text), and the heard words read as they are written now, so that
// the line finder still finds a sentence whose spelling he corrected. Pure.
import { alikeEars, ear } from './ear.js';
import { bare } from './common-words.js';
import { headOf, MAX_PAIR_WORDS, phrase, tailOf } from './heard-finish.js';
import { tokenSim, tokensOf } from './tokens.js';

export const SOUNDS_ALIKE = 0.72; // ear.js: from here on two spellings are the same word said once
const NO = new Set(['nahi', 'nahin', 'nahee']); // hinglish-ok: the word that turns a meaning round
const DID = 'ne'; // hinglish-ok: heard as "nahi" for it, and the other way

export const wordsOf = (text) => String(text ?? '').split(/\s+/).filter(Boolean);

/**
 * The runs in which two lists of words differ (marks and capitals do not count): [{ from, to, at, end }], `to` and `end` not
 * in it: the words from..to of `a` stand where the words at..end of `b` do.
 */
export function runsOf(a, b) {
  const [x, y] = [a.map(bare), b.map(bare)];
  const len = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) len[i][j] = x[i] === y[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  const runs = [];
  let [i, j, from, at] = [0, 0, 0, 0];
  const close = () => { if (i > from || j > at) runs.push({ from, to: i, at, end: j }); };
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { close(); i += 1; j += 1; from = i; at = j; } else if (len[i + 1][j] >= len[i][j + 1]) i += 1; else j += 1;
  }
  [i, j] = [x.length, y.length];
  close();
  return runs;
}

const numberIn = (text) => text.replace(/[^\d.]/g, '').replace(/^\.|\.$/g, '');
/** What stands on a number beside its digits: a unit, a sign ("k", "th", "%"). */
const unitIn = (list) => list.filter((w) => hasDigit([w])).join('').replace(/[\d\s.,;:!?'"()-]/g, '').toLowerCase();
/** A number may be written another way ("4 .5", "do"), never be another one, nor get or lose a unit. */
function sameNumber(heard, right) {
  if (hasDigit(heard) && hasDigit(right) && unitIn(heard) !== unitIn(right)) return false;
  const besides = (list) => list.filter((w) => !hasDigit([w])).map(bare).join('');
  if (numberIn(heard.join('')) === numberIn(right.join('')) && numberIn(right.join(''))) return besides(heard) === besides(right) || (Boolean(besides(heard) && besides(right)) && alikeEars(ear(besides(heard)), ear(besides(right))) >= SOUNDS_ALIKE);
  const [h, r] = [tokensOf(heard.join(' ')), tokensOf(right.join(' '))];
  return h.length === r.length && h.every((t, k) => tokenSim(t, r[k]) >= 0.85);
}
const hasDigit = (list) => list.some((w) => /\d/.test(w));
const sizesFit = ({ from, to, at, end }) => to > from && end > at && (to - from === end - at || Math.max(to - from, end - at) <= MAX_PAIR_WORDS);
export const hasNo = (list) => list.some((w) => NO.has(bare(w)));

/** "nahi" heard for "ne", or the other way: one word that turns the meaning round. */
export const turnsRound = (a, b) => a.length === 1 && b.length === 1 && [[a, b], [b, a]].some(([x, y]) => NO.has(bare(x[0])) && bare(y[0]) === DID); // hinglish-ok: the two words

const NEGATIVE = new Set(['mat', 'na', 'not', 'no', 'never', 'bina', 'without', 'nahi', 'nahin']); // hinglish-ok: words that say no
const NEGATIVE_START = /^(?:il|im|in|ir|un|na|non|dis)/;
const gainsNo = (a, b) => NEGATIVE_START.test(b) && alikeEars(ear(b.replace(NEGATIVE_START, '')), ear(a)) > alikeEars(ear(b), ear(a));

/** Does the meaning turn between the two: a word that says no comes or goes, or its start does ("legal", "illegal")? */
export function turnsMeaning(heard, right) {
  const [a, b] = [heard, right].map((list) => list.map(bare));
  if (a.filter((w) => NEGATIVE.has(w)).length !== b.filter((w) => NEGATIVE.has(w)).length) return true;
  return gainsNo(a.join(''), b.join('')) || gainsNo(b.join(''), a.join(''));
}

/** Whether two stretches of words are the same words by their sound. */
export function soundsSame(heard, right) {
  if (hasDigit(heard) || hasDigit(right)) return sameNumber(heard, right);
  if (hasNo(heard) !== hasNo(right)) return false;
  return alikeEars(ear(heard.join('')), ear(right.join(''))) >= SOUNDS_ALIKE;
}

/** A run of several words as single words, where the two sides are as long. */
const single = (run) => (run.to - run.from === run.end - run.at ? Array.from({ length: run.to - run.from }, (_, k) => ({ from: run.from + k, to: run.from + k + 1, at: run.at + k, end: run.at + k + 1 })) : [run]);

/**
 * The corrections that make the words `heard` into the words `right`: [{ from, to, at, end, heard, right, alike }], [] when only
 * marks or capitals differ, null when it is a text of its own. A run is a correction when it is as long (or one word joined or split)
 * and sounds the same, or is a name (isName(text)), or stands where the heard words were in doubt (sure({ from, to })).
 */
export function correctionsIn(heard, right, { isName = () => false, sure = () => false } = {}) {
  const told = (run) => {
    const [h, r] = [heard.slice(run.from, run.to), right.slice(run.at, run.end)];
    const alike = soundsSame(h, r);
    return sizesFit(run) && (alike || r.every(isName) || sure(run)) ? [{ ...run, heard: h.join(' '), right: r.join(' '), alike }] : null;
  };
  const out = runsOf(heard, right).filter((run) => bare(heard.slice(run.from, run.to).join('')) !== bare(right.slice(run.at, run.end).join('')) || !sizesFit(run)).flatMap((run) => {
    const whole = told(run);
    return whole ?? single(run).flatMap((one) => told(one) ?? [null]);
  });
  return out.includes(null) ? null : out;
}

/** `text` with every place that holds the words `heard` written `right`, its marks kept: { text, places }. */
export function swappedIn(text, heard, right) {
  const [words, wanted] = [wordsOf(text), wordsOf(heard)];
  const looked = phrase(heard);
  const out = [];
  let places = 0;
  for (let i = 0; i < words.length;) {
    const part = words.slice(i, i + wanted.length);
    if (!looked || part.length < wanted.length || phrase(part.join(' ')) !== looked) { out.push(words[i]); i += 1; continue; }
    out.push(`${headOf(part[0])}${right}${tailOf(part.at(-1))}`);
    places += 1;
    i += wanted.length;
  }
  return { text: places ? out.join(' ') : text, places };
}

/** The words of `a` that stand in `b` as they are: [[number in a, number in b]]. */
export function standing(a, b) {
  const runs = runsOf(a, b);
  return a.flatMap((_, i) => {
    if (runs.some((r) => i >= r.from && i < r.to)) return [];
    return [[i, runs.filter((r) => r.to <= i).reduce((j, r) => j + (r.end - r.at) - (r.to - r.from), i)]];
  });
}

const letters = (text) => text.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
/** Another capital counts too, but not the one that only opens a sentence. */
const otherLetters = (a, b, first) => { const [x, y] = [letters(a), letters(b)]; return first ? x.slice(1) !== y.slice(1) : x !== y; };

/**
 * How heard words are spelled in the text that is shown for them: { words: [[number, heard, shown]], joined: [shown text of a run that is not one for
 * one] }. Only where the letters differ.
 */
export function spelledAs(heard, shown) {
  const runs = runsOf(heard, shown);
  const at = new Map();
  const joined = [];
  let ahead = 0; // how far the shown words run ahead of the heard ones
  for (let i = 0; i < heard.length;) {
    const run = runs.find((r) => r.from === i && r.to > i);
    if (run && run.end - run.at !== run.to - run.from) { joined.push(shown.slice(run.at, run.end).join(' ')); ahead = run.end - run.to; i = run.to; continue; }
    if (shown[i + ahead] !== undefined) at.set(i, shown[i + ahead]);
    i += 1;
  }
  return { words: [...at].filter(([i, text]) => otherLetters(heard[i], text, i === 0 && bare(heard[i]) === bare(text))).map(([i, text]) => [i, heard[i], text]), joined };
}

/** May the finder read this run as it is written? Where a number or a "no" would change, only the pair that is heard for each other. */
function readsAs(heard, right) {
  if (hasDigit(heard) || hasDigit(right)) return sameNumber(heard, right);
  return hasNo(heard) === hasNo(right) || turnsRound(heard, right);
}

/** `texts` said in the time of `part` (heard words): one for one, else the whole time shared by their letters. */
function timed(part, texts) {
  if (texts.length === part.length) return part.map((w, k) => ({ ...w, text: texts[k] }));
  const [start, end] = [part[0].start, part.at(-1).end];
  const sizes = texts.map((t) => bare(t).length || 1);
  const all = sizes.reduce((n, s) => n + s, 0);
  const at = (k) => start + ((end - start) * sizes.slice(0, k).reduce((n, s) => n + s, 0)) / all;
  return texts.map((text, k) => ({ ...part[0], text, start: at(k), end: k === texts.length - 1 ? end : at(k + 1) }));
}

/** The heard words of one sentence, read as the sentence is written: words in one or two places he corrected stand there as he wrote them. */
export function asWritten(words, text) {
  const right = wordsOf(text);
  const runs = runsOf(words.map((w) => w.text), right).filter((run) => sizesFit(run) && Math.max(run.to - run.from, run.end - run.at) <= MAX_PAIR_WORDS
    && readsAs(words.slice(run.from, run.to).map((w) => w.text), right.slice(run.at, run.end)));
  if (!runs.length) return words;
  return words.flatMap((w, i) => {
    const run = runs.find((r) => i >= r.from && i < r.to);
    if (!run) return [w];
    return i === run.from ? timed(words.slice(run.from, run.to), right.slice(run.at, run.end)) : [];
  });
}

/**
 * The takes ([{ id, words }]) as the line finder reads them: a line pinned to where he said it (pins: [{ lineId, takeId, start, end }])
 * is read there as it is written now. Without a difference the same words come back.
 */
export function readAsWritten(takes, lines, pins) {
  const textOf = new Map(lines.map((l) => [l.id, l.text]));
  return takes.map((take) => {
    const mine = pins.filter((p) => p.takeId === take.id && textOf.has(p.lineId)).sort((a, b) => a.start - b.start);
    const words = mine.reduce((all, pin) => {
      const from = all.findIndex((w) => w.start >= pin.start - 0.001);
      const after = all.findIndex((w, i) => i >= from && w.end > pin.end + 0.001);
      const to = after < 0 ? all.length : after;
      if (from < 0 || to <= from) return all;
      const read = asWritten(all.slice(from, to), textOf.get(pin.lineId));
      return read.every((w, k) => w === all[from + k]) && read.length === to - from ? all : [...all.slice(0, from), ...read, ...all.slice(to)];
    }, take.words);
    return words === take.words ? take : { ...take, words };
  });
}
