// Pure: where an editor insert (a card over a run of his words) lands in the joined clip, as whole output frames.
// The one rule for the master and the section (the section feeds it the window's trimmed parts, which start at frame 0):
// - geometry = { segments, speed, shifts }: the parts of the clip in output order ([{ takeId, in, out, wordsIn, wordsOut,
//   f0, f1, frames, speed? }], file clock; the plan's `edit` shape) and shifts[takeId] = seconds from the transcript clock
//   to the file clock. wordsIn / wordsOut = the first kept word's start and the last kept word's end of the part
//   (keptCores, below): what lies outside them is the cut's own padding (lead, tail), never a kept word.
// - an insert's times (transcript clock) + the shift = file clock; the pieces come from timelineMap(...).spanToOutput,
//   the one placement the join's captions and the player share (a range speed replaces the pace, never multiplies it).
// - a piece with no kept word in it (padding only) is dropped before runs are formed; a piece with one keeps its padded extent.
// - frames are half-open [startFrame, endFrame): start floors, end ceils (1e-6 of float noise), held to [0, clip frames].
// - one span for each run of ADJACENT pieces (the next part of the clip, starting where the last one ends, within a
//   frame). Pieces with another part between them are never bridged: the insert is drawn once per run.
// - dropped only when no piece of the insert is left (take gone, every word cut or its line left out); an insert with
//   one kept word is drawn over what remains. A clip without cut geometry drops them all: no time is guessed.
import { FPS } from './cut.js';
import { timelineMap } from './timeline-map.js';

const EPS = 1e-6;

const keyOf = (i) => `${i.takeId}:${i.fromWord}`;
export const hasGeometry = (g) => Array.isArray(g?.segments) && g.segments.length > 0 && g.segments.every((s) => (
  Number.isFinite(s.f0) && Number.isFinite(s.f1) && Number.isFinite(s.frames) && Number.isFinite(s.wordsIn) && Number.isFinite(s.wordsOut)
  && s.in <= s.wordsIn && s.wordsIn <= s.wordsOut && s.wordsOut <= s.out));

// s of a word's start a part must play to hold a word whose middle was cut: more than a word cut leaves of the word it takes
const PLAYED_START = 0.12;

/**
 * Where the kept words of each part lie on the file clock: [{ wordsIn, wordsOut }] in the parts' order, the first kept
 * word's start to the last one's end (words are on the transcript clock, `shifts` moves them onto the file's). A word is
 * in the part that holds its middle. The recogniser can run a word's time on into a pause that the cut then takes out,
 * middle and all: such a word is in the part that plays its start. What lies outside a part's core is the cut's own
 * padding (lead, tail), never a word he kept. A part with no kept word has an empty core at its start (padding only),
 * except a pause between two speed seams: that part is whole.
 */
export function keptCores(segments, wordsByTake, shifts) {
  return segments.map((s, k) => {
    const shift = shifts[s.takeId] ?? 0;
    const holds = (part, t) => t + shift >= part.in - 1e-6 && t + shift < part.out - 1e-6;
    const sameTake = segments.filter((p) => p.takeId === s.takeId);
    const playsStart = (w) => holds(s, w.start) && Math.min(w.end + shift, s.out) - (w.start + shift) >= PLAYED_START;
    const mine = (wordsByTake[s.takeId] ?? []).filter((w) => {
      if (!String(w.text ?? '').trim()) return false;
      const middle = (w.start + w.end) / 2;
      return holds(s, middle) || (playsStart(w) && !sameTake.some((p) => holds(p, middle)));
    });
    const held = (t) => Math.min(s.out, Math.max(s.in, t));
    if (mine.length) return { wordsIn: held(Math.min(...mine.map((w) => w.start)) + shift), wordsOut: held(Math.max(...mine.map((w) => w.end)) + shift) };
    return s.speedSeam && segments[k + 1]?.speedSeam ? { wordsIn: s.in, wordsOut: s.out } : { wordsIn: s.in, wordsOut: s.in };
  });
}

/** The pieces of one insert the clip keeps and that hold a kept word, in output order (start / end in frames, not rounded). */
const piecesOf = (map, segments, insert, shift) => map.spanToOutput(insert.takeId, insert.from + shift, insert.to + shift)
  .filter((p) => p.to > segments[p.part].wordsIn + 1e-9 && p.from < segments[p.part].wordsOut - 1e-9)
  .map((p) => ({ part: p.part, start: p.start * FPS, end: p.end * FPS }));

/** Pieces joined into runs: a piece goes on the run before it only when it is the next part and starts where that one ends. */
const runsOf = (pieces) => pieces.reduce((runs, p) => {
  const run = runs.at(-1);
  const last = run?.at(-1);
  const next = last && p.part === last.part + 1 && Math.abs(p.start - last.end) <= 1 + EPS;
  return next ? [...runs.slice(0, -1), [...run, p]] : [...runs, [p]];
}, []);

/**
 * insertSpans(geometry, inserts) -> [{ key, startFrame, endFrame } | { key, dropped }], in the order of the inserts, a
 * run after run for an insert drawn in several. key = `${takeId}:${fromWord}` (the insert's identity in the package).
 * dropped: 'no-geometry' (the clip has no cut geometry) or 'no-piece' (no kept word of the insert is left in the clip).
 */
export function insertSpans(geometry, inserts = []) {
  if (!hasGeometry(geometry)) return inserts.map((i) => ({ key: keyOf(i), dropped: 'no-geometry' }));
  const map = timelineMap(geometry);
  const total = geometry.segments.reduce((t, s) => t + s.frames, 0);
  const frame = (x) => Math.max(0, Math.min(total, x));
  return inserts.flatMap((insert) => {
    const key = keyOf(insert);
    const spans = runsOf(piecesOf(map, geometry.segments, insert, geometry.shifts?.[insert.takeId] ?? 0))
      .map((run) => ({ key, startFrame: frame(Math.floor(run[0].start + EPS)), endFrame: frame(Math.ceil(run.at(-1).end - EPS)) }))
      .filter((s) => s.endFrame > s.startFrame);
    return spans.length ? spans : [{ key, dropped: 'no-piece' }];
  });
}
