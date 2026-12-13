// Pure: parts of his takes he chose to play faster (takePlan.speedRanges, made by the editor's `speed.range`).
// A range's speed replaces the whole-video pace for that part (never multiplies it); his voice keeps its pitch
// (the join uses atempo, never a pitch change). Every function returns new objects; no input is changed.
import { invalid } from '../core/errors.js';
import { FPS } from './cut.js';
import { fitsWords } from './word-times.js';

/** The speeds a chosen part may have (his choice, 13 Dec: 1.15x to 1.25x). */
export const RANGE_SPEEDS = Object.freeze([1.15, 1.2, 1.25]);
/** The speeds the plan and the join accept for a part (1 = as recorded). */
export const RANGE_SPEED = Object.freeze({ min: 1, max: 1.25 });

const EPS = 1e-6;

/** A plain refusal (an AppError) when a part's speed is not 1x or one of RANGE_SPEEDS. */
export function checkedRangeSpeed(speed) {
  const n = typeof speed === 'number' ? speed : NaN;
  if (n !== RANGE_SPEED.min && !RANGE_SPEEDS.includes(n)) {
    throw invalid(`A part's speed must be 1x, ${RANGE_SPEEDS.map((s) => `${s}x`).join(', ').replace(/, ([^,]*)$/, ' or $1')} (got ${speed})`);
  }
  return n;
}

/**
 * Each take's ranges on whole frames of its file clock: { [takeId]: [{ f0, f1, speed }] }, in time order, a later one
 * never starting inside the one before. A range starts on the frame its first word starts in and ends on the frame
 * its last word ends in (the whole words are sped). speedRanges: [{ takeId, from, to, speed }] (transcript clock);
 * takes: { [takeId]: { offset } }. Ranges of takes the plan does not use, without length or at 1x are left out.
 */
export function rangeFramesOf(speedRanges, takes) {
  const framed = (speedRanges ?? []).flatMap((r) => {
    const speed = checkedRangeSpeed(r.speed);
    const take = takes[r.takeId];
    if (!take || speed === 1) return [];
    const off = take.offset ?? 0;
    const f0 = Math.max(0, Math.floor((r.from + off) * FPS + EPS));
    const f1 = Math.ceil((r.to + off) * FPS - EPS);
    return f1 > f0 ? [{ takeId: r.takeId, f0, f1, speed }] : [];
  });
  const byTake = Object.groupBy(framed, (r) => r.takeId);
  return Object.fromEntries(Object.entries(byTake).map(([takeId, list]) => [takeId, withoutOverlap(list)]));
}

/** Ranges sorted by start, each one starting where the one before ends when they would share frames. */
function withoutOverlap(list) {
  return [...list].sort((a, b) => a.f0 - b.f0).reduce((out, r) => {
    const prev = out.at(-1);
    const f0 = prev ? Math.max(r.f0, prev.f1) : r.f0;
    return r.f1 > f0 ? [...out, { f0, f1: r.f1, speed: r.speed }] : out;
  }, []);
}

/** The speed of the range holding frame f (by the frame's middle), else null. */
const speedAt = (ranges, f) => ranges.find((r) => f + 0.5 > r.f0 && f + 0.5 < r.f1)?.speed ?? null;

/**
 * A part on whole frames ({ f0, f1, in, out, ... }) split where a range starts or ends inside it: each piece keeps the
 * part's fields, with `speed` when a range holds it and `speedSeam: true` when it carries straight on from the piece
 * before (the same take, the next frame: only the speed changes there, the picture does not cut). No range inside
 * it: the part itself, unchanged.
 */
export function splitBySpeed(seg, ranges) {
  const edges = [...new Set(ranges.flatMap((r) => [r.f0, r.f1]).filter((f) => f > seg.f0 && f < seg.f1))].sort((a, b) => a - b);
  const bounds = [seg.f0, ...edges, seg.f1];
  const pieces = bounds.slice(0, -1).map((f0, k) => ({ f0, f1: bounds[k + 1], speed: speedAt(ranges, f0) }));
  const merged = pieces.reduce((out, p) => {
    const prev = out.at(-1);
    return prev && prev.speed === p.speed ? [...out.slice(0, -1), { ...prev, f1: p.f1 }] : [...out, p];
  }, []);
  if (merged.length === 1 && merged[0].speed === null) return [seg];
  return merged.map((p, k) => ({
    ...seg,
    f0: p.f0,
    f1: p.f1,
    in: p.f0 / FPS,
    out: p.f1 / FPS,
    ...(p.speed !== null ? { speed: p.speed } : {}),
    ...(k > 0 ? { speedSeam: true } : {}),
  }));
}

/** A planned part as the join takes it: its file and frames, its own speed and whether it is a speed seam (no fade there). */
export const joinPart = (file, s) => ({
  file, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames: s.frames,
  ...(s.speed ? { speed: s.speed } : {}),
  ...(s.speedSeam ? { speedSeam: true } : {}),
});

/**
 * The ranges whose words are still the words they were chosen on (a new transcript moves them: no wrong word is sped),
 * as the word cuts check theirs. wordsByTake: { [takeId]: [{ text, start, end }] }; a take with no saved words keeps its ranges.
 */
export function fittingSpeedRanges(speedRanges, wordsByTake = {}) {
  if (!Array.isArray(speedRanges)) return speedRanges ?? null;
  return speedRanges.filter((r) => !wordsByTake[r.takeId] || fitsWords(wordsByTake[r.takeId], r.firstWord, r.lastWord, r.from, r.to));
}
