// Pure: where an editor insert (a card over a run of his words) lands in the joined clip, as whole output frames.
// The one rule for the master and the section (the section feeds it the window's trimmed parts, which start at frame 0):
// - geometry = { segments, speed, shifts }: the parts of the clip in output order ([{ takeId, in, out, f0, f1, frames,
//   speed? }], file clock; the plan's `edit` shape) and shifts[takeId] = seconds from the transcript clock to the file clock.
// - an insert's times (transcript clock) + the shift = file clock, then outTime with the part's own rate (a range speed
//   replaces the pace, never multiplies it).
// - frames are half-open [startFrame, endFrame): start floors, end ceils (1e-6 of float noise), held to [0, clip frames].
// - one span for each run of ADJACENT pieces (the next part of the clip, starting where the last one ends, within a
//   frame). Pieces with another part between them are never bridged: the insert is drawn once per run.
// - dropped only when no piece of the insert is left (take gone, every word cut or its line left out); an insert with
//   one kept word is drawn over what remains. A clip without cut geometry drops them all: no time is guessed.
import { FPS } from './cut.js';
import { outTime } from './timeline-map.js';

const EPS = 1e-6;

const keyOf = (i) => `${i.takeId}:${i.fromWord}`;
const hasGeometry = (g) => Array.isArray(g?.segments) && g.segments.length > 0 && g.segments.every((s) => Number.isFinite(s.f0) && Number.isFinite(s.f1) && Number.isFinite(s.frames));

/** The parts with where each starts in the clip (startFrame) and the rate it plays at. */
const placed = ({ segments, speed = 1 }) => segments.reduce((out, s) => {
  const prev = out.at(-1);
  return [...out, { ...s, startFrame: prev ? prev.startFrame + prev.frames : 0, rate: s.speed ?? speed }];
}, []);

/** The pieces of one insert the clip keeps, in output order: { k: part index, start, end } (output frames, not rounded). */
const piecesOf = (segs, insert, shift) => segs.flatMap((s, k) => {
  if (s.takeId !== insert.takeId) return [];
  const a = Math.max(insert.from + shift, s.in);
  const b = Math.min(insert.to + shift, s.out);
  return b - a > 1e-9 ? [{ k, start: outTime(s, a, s.rate) * FPS, end: outTime(s, b, s.rate) * FPS }] : [];
});

/** Pieces joined into runs: a piece goes on the run before it only when it is the next part and starts where that one ends. */
const runsOf = (pieces) => pieces.reduce((runs, p) => {
  const run = runs.at(-1);
  const last = run?.at(-1);
  const next = last && p.k === last.k + 1 && Math.abs(p.start - last.end) <= 1 + EPS;
  return next ? [...runs.slice(0, -1), [...run, p]] : [...runs, [p]];
}, []);

/**
 * insertSpans(geometry, inserts) -> [{ key, startFrame, endFrame } | { key, dropped }], in the order of the inserts, a
 * run after run for an insert drawn in several. key = `${takeId}:${fromWord}` (the insert's identity in the package).
 * dropped: 'no-geometry' (the clip has no cut geometry) or 'no-piece' (nothing of the insert is left in the clip).
 */
export function insertSpans(geometry, inserts = []) {
  if (!hasGeometry(geometry)) return inserts.map((i) => ({ key: keyOf(i), dropped: 'no-geometry' }));
  const segs = placed(geometry);
  const total = segs.reduce((t, s) => t + s.frames, 0);
  const frame = (x) => Math.max(0, Math.min(total, x));
  return inserts.flatMap((insert) => {
    const key = keyOf(insert);
    const spans = runsOf(piecesOf(segs, insert, geometry.shifts?.[insert.takeId] ?? 0))
      .map((run) => ({ key, startFrame: frame(Math.floor(run[0].start + EPS)), endFrame: frame(Math.ceil(run.at(-1).end - EPS)) }))
      .filter((s) => s.endFrame > s.startFrame);
    return spans.length ? spans : [{ key, dropped: 'no-piece' }];
  });
}
