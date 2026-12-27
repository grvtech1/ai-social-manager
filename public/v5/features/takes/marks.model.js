// Parts of a take that are not used (seconds on the take's own clock, as PUT /api/assets/:id/exclude takes them), the words
// inside them, and leaving a whole take out. The server has no "leave the take out" of its own, so it is one range over
// all of it, added to the parts already marked: taking that range away again leaves his parts as they were. Pure.
import { fmt } from '../../strings/en.js';
import { TAKES } from '../../strings/en.takes.js';

// The server allows ten ranges; one is kept for leaving the whole take out.
export const MAX_PARTS = 9;
export const MAX_RANGES = 10;
// A take not measured yet has no length: a day is past the end of any recording.
const NO_LENGTH = 86_400;
const EDGE = 0.05;
const ms = (n) => Math.round(n * 1000) / 1000;

/** 83 -> "1:23". */
export const clockText = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** [1,2,3,4,6] -> "1 to 4 and 6". */
export function numbersText(numbers) {
  const runs = numbers.reduce((all, n) => {
    const last = all.at(-1);
    return last && n === last[1] + 1 ? [...all.slice(0, -1), [last[0], n]] : [...all, [n, n]];
  }, []);
  const said = runs.flatMap(([a, b]) => {
    if (a === b) return [String(a)];
    return b === a + 1 ? [String(a), String(b)] : [fmt(TAKES.to, { a, b })];
  });
  return said.length < 2 ? said.join('') : fmt(TAKES.and, { a: said.slice(0, -1).join(', '), b: said.at(-1) });
}

/** "line 3", "lines 1 to 4" (or points, for an older choice made point by point). */
export function namedText(numbers) {
  const once = [...new Set(numbers)]; // two sentences of one line name it once
  return fmt(once.length === 1 ? TAKES.line : TAKES.lines, { a: numbersText(once) });
}

const OVERLAP = 0.2; // seconds: a range that only touches a used part does not change the choice
/** The used parts ({ start, end, n }) a range takes something from. */
// A short word is all of its own range: half of it is enough.
export const partsUnder = (parts, range) => parts.filter((p) => Math.min(p.end, range.to) - Math.max(p.start, range.from) > Math.min(OVERLAP, (range.to - range.from) / 2));

export const isWhole = (range, seconds) => range.from <= EDGE && range.to >= (seconds > 0 ? seconds : NO_LENGTH / 2) - EDGE;

/** The range from one word to another, whichever was pressed first. */
export function partFor(words, a, b) {
  const [first, last] = [words[Math.min(a, b)], words[Math.max(a, b)]];
  return { from: ms(first.start), to: ms(Math.max(last.end, first.start + 0.01)) };
}

export const withPart = (ranges, part) => [...ranges, part];
export const withoutPart = (ranges, part) => ranges.filter((r) => r.from !== part.from || r.to !== part.to);
export const withOut = (ranges, seconds) => [...ranges, { from: 0, to: seconds > 0 ? ms(seconds) : NO_LENGTH }];
export const withoutOut = (ranges, seconds) => ranges.filter((r) => !isWhole(r, seconds));

const inside = (word, range) => { const mid = (word.start + word.end) / 2; return mid >= range.from && mid <= range.to; };

/** Each word with `out`: it is inside a marked part (a whole take left out does not strike its words). */
export function wordsOf(words, ranges, seconds) {
  const parts = ranges.filter((r) => !isWhole(r, seconds));
  return words.map((w, i) => ({ i, text: w.text, start: w.start, end: w.end, out: parts.some((r) => inside(w, r)) }));
}

const quote = (texts) => `“${(texts.length > 6 ? [...texts.slice(0, 3), '…', ...texts.slice(-2)] : texts).join(' ')}”`;

/** What he picked or marked, in words; `range` with no words in it is said by its times. */
export function partText(words, range) {
  const held = words.filter((w) => inside(w, range)).map((w) => w.text);
  return held.length ? quote(held) : fmt(TAKES.partNoWords, { from: clockText(range.from), to: clockText(range.to) });
}

/** The marked parts, each with its place in the stored list (to take it back). */
export const partsOf = (words, ranges, seconds) => ranges
  .map((range, index) => ({ index, range }))
  .filter(({ range }) => !isWhole(range, seconds))
  .map(({ index, range }) => ({ index, from: range.from, to: range.to, label: partText(words, range) }));
