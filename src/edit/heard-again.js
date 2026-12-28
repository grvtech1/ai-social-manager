// The second hearing of what a transcript has no words for (src/edit/unheard.js): the parts of the sound that are heard
// again, each alone, and the place of their words. On 28 Dec 2026 a stretch of 14 s that the first hearing had jumped over
// came back whole, 26 words, when it was cut out and heard by itself; a wider cut gave no answer in six minutes.
// Pure: words { text, start, end }, stretches { from, to } and 10 ms levels on one clock. A `pair` is a word with the time
// measured from the sound beside it ({ w, al: { s, e } | null }), so that the two lists of a take stay parallel.
import { speechGate } from './cut.js';
import { UNHEARD_LINE_SECONDS, UNHEARD_TEXT, isStretched, ownSound } from './unheard.js';

const EDGE_SECONDS = 0.3; // of sound on each side of a stretch
const TOUCH_SECONDS = 0.05; // a neighbour heard again starts before the first one ended, or hardly after it
const SOUND_WINDOWS = 5;
const REST_WINDOWS = 20; // his voice has come to rest: quiet for 0.2 s

const middle = (w) => (w.start + w.end) / 2;
const plain = (w) => w.text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

/** Where his voice comes to rest from a moment on, forwards (`step` 1) or backwards (-1), never past `limit`: seconds. */
function restFrom(levels, gate, moment, limit, step) {
  let at = moment;
  for (let i = Math.round(moment * 100), quiet = 0; quiet <= REST_WINDOWS && (limit - i / 100) * step > 0; i += step) {
    quiet = levels[i] >= gate ? 0 : quiet + 1;
    if (!quiet) at = i / 100;
  }
  return at;
}

/**
 * The parts to hear again, [{ from, to }]: every stretch with the whole of a word stretched over it, on to his next pause (never
 * past a word that is there), and a little on each side. Parts that meet are one.
 */
export function partsToHear(words, stretches, levels) {
  const gate = speechGate(levels);
  const seconds = levels.length / 100;
  return stretches.reduce((parts, s) => {
    const over = words.filter((w) => isStretched(w) && w.start < s.to && w.end > s.from);
    const [first, end] = [Math.min(s.from, ...over.map((w) => w.start)), Math.max(s.to, ...over.map((w) => w.end))];
    const from = Math.max(0, restFrom(levels, gate, first, words.findLast((w) => w.end <= first)?.end ?? 0, -1) - EDGE_SECONDS);
    const to = Math.min(seconds, restFrom(levels, gate, end, words.find((w) => w.start >= end)?.start ?? seconds, 1) + EDGE_SECONDS);
    const last = parts.at(-1);
    return last && from <= last.to ? [...parts.slice(0, -1), { from: last.from, to: Math.max(last.to, to) }] : [...parts, { from, to }];
  }, []);
}

/** Whether a word heard again is only the neighbour once more, whole or cut in two at the edge. */
function repeats(w, before, after) {
  return Boolean((before && w.start < before.end + TOUCH_SECONDS && plain(before).endsWith(plain(w)))
    || (after && w.end > after.start - TOUCH_SECONDS && plain(after).startsWith(plain(w))));
}

/** A word cut where a neighbour ends or begins: word times are a little inexact. */
function fitted(w, others) {
  const at = middle(w);
  const start = Math.max(w.start, ...others.filter((o) => middle(o) < at).map((o) => o.end));
  return { ...w, start, end: Math.min(w.end, ...others.filter((o) => middle(o) > at).map((o) => o.start)) };
}

/** The new words of a part that may stand between the words that are there: none over one of them, none that repeats a neighbour. */
function newWords(again, there) {
  return again.filter((w) => {
    const before = there.findLast((t) => t.start <= middle(w));
    const after = there.find((t) => t.start > middle(w));
    return !(before && middle(w) <= before.end) && !repeats(w, before, after);
  }).map((w) => fitted(w, there)).filter((w) => w.end > w.start);
}

/** The end of a stretched word that has his sound and no other word on it, [from, to]; undefined when there is none. */
function ownEnd(w, others, levels) {
  const gate = speechGate(levels);
  return ownSound(w).find(([from, to]) => {
    const at = (from + to) / 2;
    const loud = levels.subarray(Math.floor(from * 100), Math.ceil(to * 100)).filter((x) => x >= gate).length;
    return loud >= SOUND_WINDOWS && !others.some((o) => (middle(o) > from && middle(o) < to) || (o.start < at && o.end > at));
  });
}

/** A stretched word at the end that is its own; its measured time stays only when it lies there. */
function shrunk({ w, al }, [from, to], others) {
  const own = fitted({ ...w, start: from, end: to }, others);
  return { w: own, al: al && al.s >= from - TOUCH_SECONDS && al.e <= to + TOUCH_SECONDS ? al : null };
}

/**
 * A take's words with those of its second hearing in their place. A word that was stretched over a part gives way to what
 * was heard there: it goes when it was heard again, else it keeps the end that has his sound. Every other word stays as it is.
 */
export function withHeardAgain(pairs, parts, found, levels) {
  return parts.reduce((row, part) => {
    const over = (p) => isStretched(p.w) && p.w.start >= part.from && p.w.end <= part.to;
    const again = newWords(found.filter((w) => middle(w) > part.from && middle(w) < part.to), row.filter((p) => !over(p)).map((p) => p.w));
    if (!again.length) return row;
    const stay = row.flatMap((p) => {
      if (!over(p)) return [p];
      const own = again.some((w) => plain(w) === plain(p.w)) ? null : ownEnd(p.w, again, levels);
      return own ? [shrunk(p, own, again)] : [];
    });
    return [...stay, ...again.map((w) => ({ w, al: null }))].sort((a, b) => a.w.start - b.w.start);
  }, pairs);
}

/**
 * A take's words with an entry (unheard.js) for each stretch nobody understood, in its place. A word that was stretched over
 * it keeps the end that has his sound. Entries from before give way. Without a long enough stretch the same list.
 */
export function withUnheard(pairs, stretches, levels) {
  const entries = stretches.filter((s) => s.to - s.from >= UNHEARD_LINE_SECONDS).map((s) => ({ text: UNHEARD_TEXT, start: s.from, end: s.to, unheard: true }));
  const spoken = pairs.filter((p) => !p.w.unheard);
  if (!entries.length) return spoken.length === pairs.length ? pairs : spoken;
  const words = spoken.map((p) => {
    const under = entries.filter((e) => p.w.start < e.end && p.w.end > e.start);
    return under.length ? shrunk(p, ownEnd(p.w, under, levels) ?? ownSound(p.w)[0], under) : p;
  });
  return [...words, ...entries.map((w) => ({ w, al: null }))].sort((a, b) => a.w.start - b.w.start);
}
