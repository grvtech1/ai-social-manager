// His heard words, spelled right, on the Edit screen (pure). What the draft says about each sentence comes with `captionLines` (src/content/caption-truth.js)
// and `heardWords` (src/content/heard-checks.js).
import { WORDS } from '../../strings/en.words.js';
import { fmt } from '../../strings/en.js';

export const counted = (words, n) => (n === 1 ? words.one : fmt(words.many, { n }));

/** The other places of the words he has just corrected in sentence `lineId`: { n, name, now, said, commands }, or null when there is none (any more). */
export function morePlaces(captionLines, lineId) {
  const { more = [], fix = [] } = captionLines?.lines?.find((row) => row.id === lineId) ?? {};
  const n = more.reduce((sum, row) => sum + row.places, 0);
  return n ? { n, name: counted(WORDS.more, n), now: fix.map((f) => fmt(WORDS.now, f)).join(' '), said: counted(WORDS.changed, n), commands: more.map((row) => ({ type: 'caption.line', lineId: row.lineId, text: row.text })) } : null;
}

/** Nothing is asked about a video that is approved as it is, nor on a draft that takes no change before a Reset. */
export const isQuiet = (s) => Boolean(s.draft.stale || (s.approved && !s.draft.dirty));

const before = (a, b) => a.fromWord < b.fromWord;
/** The word to check after `now` (a check, or null: the first): the next one in the recording, else the first that is left. */
export const nextCheck = (checks, now) => checks.find((c) => !now || before(now, c)) ?? checks[0] ?? null;

/** The same doubt in the list as it is now, or null. */
export const sameCheck = (checks, now) => checks.find((c) => now && c.lineId === now.lineId && c.from === now.from && c.key === now.key) ?? null;

/** Where the doubtful word stands in the sentence, for the selection: [start, end] without the marks round it. */
export function spotOf({ text, at: [first, last] }) {
  const words = [...text.matchAll(/\S+/g)];
  const [a, b] = [words[first], words[last]];
  if (!a || !b) return [0, text.length];
  const [head, tail] = [a[0].match(/^[^\p{L}\p{M}\p{N}]*/u)[0], b[0].match(/[^\p{L}\p{M}\p{N}]*$/u)[0]];
  return [a.index + head.length, Math.max(a.index + head.length, b.index + b[0].length - tail.length)];
}

/** What Enter does with the text in the field: 'empty', 'right' (it stays as it is) or 'save'. */
export function enterDoes(check, typed) {
  const text = String(typed ?? check.text).replace(/\s+/g, ' ').trim();
  if (!text) return 'empty';
  return text === check.text ? 'right' : 'save';
}
