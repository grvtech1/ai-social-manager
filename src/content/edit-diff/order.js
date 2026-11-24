// Changes to the list of points: moved, split, merged, duplicated, added or removed.
import { makeItem } from './shared.js';

const words = (text) => text.trim().split(/\s+/).filter(Boolean);
const norm = (text) => words(text).join(' ');

// A score is [points kept, displacement of the kept points, bias to keep early points]; scores compare left to right.
const isBetter = (a, b) => { const at = a.findIndex((v, k) => v !== b[k]); return at >= 0 && a[at] > b[at]; };
const addScores = (a, b) => a.map((v, k) => v + b[k]);

/**
 * The points that must move for the common points to end up in the new order (the others stay put). The points kept are the
 * longest run already in order; among equal runs, the one that moves the least distance in total; among those, the one that
 * keeps the EARLIER points, so a point that jumped over its neighbour is the one reported. Moving a point by one place gives
 * the same list as moving its neighbour by one the other way; the diff cannot know which, so it names the jumper.
 */
function movedIds(before, after) {
  const place = new Map(before.map((s, i) => [s.id, i]));
  const sequence = after.filter((s) => place.has(s.id)).map((s) => s.id);
  const rank = sequence.map((id) => place.get(id));
  const gain = rank.map((r, i) => [1, Math.abs(r - i), sequence.length - r]);
  const score = [...gain];
  const previous = rank.map(() => -1);
  rank.forEach((value, i) => {
    for (let j = 0; j < i; j += 1) {
      const candidate = addScores(score[j], gain[i]);
      if (rank[j] < value && isBetter(candidate, score[i])) { score[i] = candidate; previous[i] = j; }
    }
  });
  let end = score.reduce((best, s, i) => (best < 0 || isBetter(s, score[best]) ? i : best), -1);
  const kept = new Set();
  while (end >= 0) { kept.add(sequence[end]); end = previous[end]; }
  return sequence.filter((id) => !kept.has(id));
}

/** Sorts the differences between two scene lists into moves, splits, merges, duplicates, additions and removals. */
export function analyzeScenes(before, after) {
  const was = new Map(before.map((s, i) => [s.id, { scene: s, index: i }]));
  const now = new Map(after.map((s, i) => [s.id, { scene: s, index: i }]));
  const structure = { moves: [], splits: [], merges: [], duplicates: [], adds: [], removed: [], splitShares: new Map(), derived: new Map(), merged: new Map() };
  after.forEach((scene, i) => {
    if (was.has(scene.id)) return;
    const left = after[i - 1];
    const original = left && was.get(left.id)?.scene;
    if (original && norm(left.narration) !== norm(original.narration) && `${norm(left.narration)} ${norm(scene.narration)}` === norm(original.narration)) {
      const share = words(left.narration).length / (words(original.narration).length || 1);
      structure.splits.push({ left, right: scene, original, wordIndex: words(left.narration).length });
      structure.splitShares.set(left.id, share);
      structure.derived.set(scene.id, { sourceId: left.id, factor: 1 - share });
      return;
    }
    const source = before.find((s) => now.has(s.id) && norm(s.narration) === norm(scene.narration));
    if (source) {
      structure.duplicates.push({ scene, sourceId: source.id });
      structure.derived.set(scene.id, { sourceId: source.id, factor: 1 });
    } else structure.adds.push(scene);
  });
  before.forEach((scene, i) => {
    if (now.has(scene.id)) return;
    const keep = before[i - 1];
    const joined = keep && now.get(keep.id)?.scene;
    if (joined && `${norm(keep.narration)} ${norm(scene.narration)}` === norm(joined.narration)) {
      structure.merges.push({ keep: joined, gone: scene, original: keep });
      structure.merged.set(keep.id, [...(structure.merged.get(keep.id) ?? []), scene.id]);
    } else structure.removed.push(scene);
  });
  structure.moves = movedIds(before, after).map((id) => ({ id, from: was.get(id).index, to: now.get(id).index }));
  return structure;
}

const orderIds = (scenes) => scenes.map((s) => s.id);

/**
 * One order item per structure change, in the order moves, splits, merges, duplicates, additions. `lengthKnown` is false when
 * the point has no old length to derive from (an added point; also the pieces of a split into three, which read as additions).
 * A move item's `after.index` is its FINAL place, so a set of moves is valid only applied in ascending `replayOrder`; it is
 * `replayable: false` when the structure changed too (the commands would not reproduce the list) or custom caption cues exist
 * (point.move refuses them; `captionsLocked`).
 */
export function diffOrder(structure, before, after, captionsLocked = false) {
  const structural = [structure.splits, structure.merges, structure.duplicates, structure.adds, structure.removed].some((list) => list.length);
  const replayable = !captionsLocked && !structural;
  const byPlace = [...structure.moves].sort((a, b) => a.to - b.to).map((m) => m.id);
  const moves = structure.moves.map(({ id, from, to }) => makeItem({
    id: `order:move:${id}`, kind: 'order', change: 'move', labelKey: 'diff.order.move', sceneId: id, command: 'point.move', lengthKnown: true,
    replayOrder: byPlace.indexOf(id), replayable,
    before: { index: from, order: orderIds(before) }, after: { index: to, order: orderIds(after) }, at: { type: 'scene', sceneId: id },
  }));
  const splits = structure.splits.map(({ left, right, original, wordIndex }) => makeItem({
    id: `order:split:${left.id}`, kind: 'order', change: 'split', labelKey: 'diff.order.split', sceneId: left.id, command: 'point.split', wordIndex, lengthKnown: true,
    before: { sceneIds: [left.id], narrations: [original.narration] }, after: { sceneIds: [left.id, right.id], narrations: [left.narration, right.narration] },
    at: { type: 'scenes', sceneIds: [left.id, right.id] },
  }));
  const merges = structure.merges.map(({ keep, gone, original }) => makeItem({
    id: `order:merge:${keep.id}`, kind: 'order', change: 'merge', labelKey: 'diff.order.merge', sceneId: keep.id, lengthKnown: true,
    before: { sceneIds: [keep.id, gone.id], narrations: [original.narration, gone.narration] }, after: { sceneIds: [keep.id], narrations: [keep.narration] },
    at: { type: 'scenes', sceneIds: [keep.id, gone.id] },
  }));
  const duplicates = structure.duplicates.map(({ scene, sourceId }) => makeItem({
    id: `order:duplicate:${scene.id}`, kind: 'order', change: 'duplicate', labelKey: 'diff.order.duplicate', sceneId: scene.id, sourceSceneId: sourceId,
    command: 'point.duplicate', lengthKnown: true, after: { narration: scene.narration }, at: { type: 'scene', sceneId: scene.id },
  }));
  const adds = structure.adds.map((scene) => makeItem({
    id: `order:add:${scene.id}`, kind: 'order', change: 'add', labelKey: 'diff.order.add', sceneId: scene.id, lengthKnown: false,
    after: { narration: scene.narration }, at: { type: 'scene', sceneId: scene.id },
  }));
  return [...moves, ...splits, ...merges, ...duplicates, ...adds];
}
