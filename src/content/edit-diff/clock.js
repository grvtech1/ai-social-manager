// Two video clocks. The OLD clock is the latest render of the base version (given in the context). The NEW clock is an
// estimate of the edited video: the same points in the new order, shortened by cuts, lengthened by put-back lines and
// scaled by the pace. Both are in seconds and marked "about" by the UI. The old clock is exact (it is the render);
// the new clock is modelled, so every item that carries new-clock numbers says `estimated: true`. Pauses between lines
// and the sound are NOT modelled: a cut removes its take seconds only, and the pause around it stays in the estimate.
//
// A place ("at") says where a change sits:
//   { type: 'whole' } | { type: 'none' } | { type: 'scene', sceneId } | { type: 'scenes', sceneIds }
//   { type: 'take', sceneId, takeId, from, to } (seconds on the take's clock) | { type: 'cue', startMs, endMs }
import { mergeRanges, round3 } from './shared.js';

// A caption cue ends exclusively: look just before its end to find the point it finishes in.
const CUE_END_EPS = 0.001;

const span = (from, to) => ({ from: round3(from), to: round3(to) });
const union = (ranges) => {
  const known = ranges.filter(Boolean);
  return known.length ? span(Math.min(...known.map((r) => r.from)), Math.max(...known.map((r) => r.to))) : null;
};
const length = (range) => (range ? range.to - range.from : 0);

export function createOldClock(pkg, ctx) {
  const scenes = new Map((ctx.scenes ?? []).map((s) => [s.sceneId, span(s.start, s.end)]));
  const points = new Map((pkg.takePlan?.points ?? []).map((p) => [p.sceneId, p]));
  const covered = [...scenes.values()].reduce((n, r) => n + length(r), 0);
  const duration = ctx.duration ?? (scenes.size ? Math.max(...[...scenes.values()].map((r) => r.to)) : null);
  const scene = (id) => scenes.get(id) ?? null;
  const sceneAt = (t) => [...scenes].find(([, r]) => r.from <= t && t < r.to)?.[0] ?? null;
  // A take time inside a point's window maps linearly onto that point's video time (pauses are spread evenly).
  const ofTake = ({ sceneId, takeId, from, to }) => {
    const row = scene(sceneId);
    const point = points.get(sceneId);
    if (!row || !point || point.takeId !== takeId || !(point.end > point.start)) return null;
    const map = (t) => row.from + ((Math.min(Math.max(t, point.start), point.end) - point.start) / (point.end - point.start)) * length(row);
    return span(map(from), map(to));
  };
  const range = (at) => {
    switch (at.type) {
      case 'whole': return duration == null ? null : span(0, duration);
      case 'scene': return scene(at.sceneId);
      case 'scenes': return union(at.sceneIds.map(scene));
      case 'take': return ofTake(at);
      case 'cue': return span(at.startMs / 1000, at.endMs / 1000);
      default: return null;
    }
  };
  return { duration, hasScenes: scenes.size > 0, tail: duration == null ? 0 : Math.max(0, duration - covered), scene, sceneAt, range };
}

/** What the cuts and structure changes did to the points: spans removed, seconds put back, shares of split points. */
export function collectEdits({ cuts, structure, oldClock, ratio }) {
  const spans = [];
  const restored = new Map();
  for (const cut of cuts) {
    if (!cut.sceneId) continue;
    // A put-back part is not in the old render, so its length is the take seconds (already / old pace), not an old-clock range.
    if (['restore_line', 'restore_range', 'restore_words'].includes(cut.action)) restored.set(cut.sceneId, (restored.get(cut.sceneId) ?? 0) + cut.deltaSeconds);
    else if (['drop_line', 'cut_range', 'cut_words'].includes(cut.action)) {
      const range = oldClock.range(cut.at);
      if (range) spans.push({ sceneId: cut.sceneId, ...range });
    }
  }
  return { spans, restored, ratio, split: structure.splitShares, derived: structure.derived, merged: structure.merged };
}

export function createNewClock(old, afterIds, edits) {
  const { spans, restored, ratio, split, derived, merged } = edits;
  const oldLength = (id) => length(old.scene(id));
  // Overlapping removals (a dropped line and a cut range inside it) count once.
  const removedFrom = (id) => mergeRanges(spans.filter((s) => s.sceneId === id));
  const removedIn = (id) => removedFrom(id).reduce((n, s) => n + length(s), 0);
  const newLength = (id) => {
    const from = derived.get(id);
    if (from) return oldLength(from.sourceId) * from.factor * ratio;
    const joined = (merged.get(id) ?? []).reduce((n, gone) => n + oldLength(gone), 0);
    return Math.max(0, oldLength(id) + joined - removedIn(id) + (restored.get(id) ?? 0)) * (split.get(id) ?? 1) * ratio;
  };
  const rows = new Map();
  let cursor = 0;
  for (const id of afterIds) {
    const size = newLength(id);
    rows.set(id, span(cursor, cursor + size));
    cursor += size;
  }
  const total = old.duration == null ? null : round3(old.hasScenes ? cursor + old.tail * ratio : old.duration * ratio);
  // Without the render's points there is nothing to place a point on: no new range, not a zero-length one.
  const row = (id) => (old.hasScenes ? rows.get(id) ?? null : null);
  const mapTime = (id, t) => {
    const row = rows.get(id);
    const base = old.scene(id);
    if (!row || !base) return null;
    const cut = removedFrom(id).reduce((n, s) => n + Math.max(0, Math.min(s.to, t) - s.from), 0);
    return Math.min(row.to, Math.max(row.from, row.from + (t - base.from - cut) * ratio));
  };
  const mapped = (fromId, toId, r) => {
    const from = mapTime(fromId, r.from);
    const to = mapTime(toId, r.to);
    return from == null || to == null ? null : span(from, to);
  };
  const range = (at) => {
    switch (at.type) {
      case 'whole': return total == null ? null : span(0, total);
      case 'scene': return row(at.sceneId);
      case 'scenes': return union(at.sceneIds.map(row));
      case 'take': { const o = old.range(at); return o && mapped(at.sceneId, at.sceneId, o); }
      case 'cue': {
        const o = old.range(at);
        const first = o && old.sceneAt(o.from);
        const last = o && old.sceneAt(Math.max(o.from, o.to - CUE_END_EPS));
        return first && last ? mapped(first, last, o) : null;
      }
      default: return null;
    }
  };
  return { total, range };
}

/**
 * An item without its place, with its old and new video range. `atNew` is the new place when it differs from `at` (a caption
 * that moved). `estimated` is true when the item carries a modelled number: a new range, or a changed length in seconds.
 */
export function placeItem({ at, atNew = at, ...item }, oldClock, newClock) {
  const newRange = newClock.range(atNew);
  return { ...item, oldRange: oldClock.range(at), newRange, estimated: newRange !== null || (typeof item.deltaSeconds === 'number' && item.deltaSeconds !== 0) };
}
