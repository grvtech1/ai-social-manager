// Cuts: lines left out or put back, source ranges excluded or restored, points removed.
// Times in `takeRange` and `words` are on the take's own clock; oldRange/newRange (added later) are the video clock.
import { makeItem, mergeRanges, round3 } from './shared.js';

const EPS = 1e-9;
const linesOf = (pkg) => pkg.takePlan?.lines ?? [];

function lineAction(was, now) {
  if (was.status === 'kept' && now.status === 'dropped') return 'drop_line';
  if (was.status === 'dropped' && now.status === 'kept') return 'restore_line';
  if (was.status === 'missing' && now.status === 'missing' && (was.decision ?? null) !== (now.decision ?? null)) return now.decision ? 'leave_line' : 'wait_line';
  return null;
}

const wordsIn = (ctx, takeId, from, to) => (Object.hasOwn(ctx.takeWords ?? {}, takeId) ? ctx.takeWords[takeId] : [])
  .filter((w) => w.start >= from - EPS && w.start < to - EPS)
  .map(({ text, start, end }) => ({ text, start, end }));

// Seconds the video gets longer (+) or shorter (-); a line left out that no take holds changes nothing.
const SIGN = { drop_line: -1, cut_range: -1, cut_words: -1, restore_line: 1, restore_range: 1, restore_words: 1, leave_line: 0, wait_line: 0 };

function cutItem({ id, action, sceneId, command, before, after, take, ctx, speed }) {
  const length = take ? take.to - take.from : 0;
  return makeItem({
    id, kind: 'cut', action, labelKey: `diff.cut.${action}`, sceneId, command, before, after,
    takeRange: take ? { ...take, clock: 'take' } : null,
    words: take ? wordsIn(ctx, take.takeId, take.from, take.to) : [],
    deltaSeconds: round3((SIGN[action] * length) / speed) + 0,
    at: take && sceneId ? { type: 'take', sceneId, ...take } : sceneId ? { type: 'scene', sceneId } : { type: 'none' },
  });
}

function diffLines(before, after, ctx, speed) {
  const was = new Map(linesOf(before).map((l) => [l.id, l]));
  return linesOf(after).flatMap((now) => {
    const old = was.get(now.id);
    const action = old && lineAction(old, now);
    if (!action) return [];
    const src = now.takeId ? now : old;
    const take = src.takeId && src.end > src.start ? { takeId: src.takeId, from: src.start, to: src.end } : null;
    return [cutItem({
      id: `cut:line:${now.id}`, action, sceneId: now.sceneId, command: 'line.decision', take, ctx, speed,
      before: { status: old.status, text: old.text }, after: { status: now.status, text: now.text },
    })];
  });
}

/** What is left of one range after a hole is cut out of it: 0, 1 or 2 pieces. */
const without = (piece, hole) => {
  if (hole.to <= piece.from || hole.from >= piece.to) return [piece];
  return [...(hole.from > piece.from ? [{ from: piece.from, to: hole.from }] : []), ...(hole.to < piece.to ? [{ from: hole.to, to: piece.to }] : [])];
};

/** The parts of `ranges` that no range of `holes` covers. */
const subtract = (ranges, holes) => holes.reduce((pieces, hole) => pieces.flatMap((piece) => without(piece, hole)), ranges);

const excludesOf = (pkg) => new Map((pkg.takePlan?.takeExcludes ?? []).map((x) => [x.takeId, mergeRanges(x.ranges)]));
// P1C word cuts (takePlan.wordCuts): the same take ranges, cut by `words.cut`.
const wordCutsOf = (pkg) => new Map((pkg.takePlan?.wordCuts ?? []).map((x) => [x.takeId, mergeRanges(x.ranges.map((r) => ({ from: r.from, to: r.to })))]));
const EXCLUDES = { of: excludesOf, command: 'take.exclude', cut: 'cut_range', restore: 'restore_range', id: 'range' };
const WORD_CUTS = { of: wordCutsOf, command: 'words.cut', cut: 'cut_words', restore: 'restore_words', id: 'words' };

/** The point of the old plan that holds most of a take range. */
function sceneOf(before, takeId, range) {
  const overlap = (p) => Math.min(p.end, range.to) - Math.max(p.start, range.from);
  const best = (before.takePlan?.points ?? []).filter((p) => p.takeId === takeId && overlap(p) > 0).sort((a, b) => overlap(b) - overlap(a))[0];
  return best?.sceneId ?? null;
}

function diffRanges(before, after, ctx, speed, kind = EXCLUDES) {
  const was = kind.of(before);
  const now = kind.of(after);
  return [...new Set([...now.keys(), ...was.keys()])].flatMap((takeId) => {
    const old = was.get(takeId) ?? [];
    const next = now.get(takeId) ?? [];
    const changes = [...subtract(next, old).map((r) => [kind.cut, r]), ...subtract(old, next).map((r) => [kind.restore, r])];
    return changes.map(([action, r]) => cutItem({
      id: `cut:${kind.id}:${takeId}:${r.from}-${r.to}:${action}`, action, sceneId: sceneOf(before, takeId, r), command: kind.command,
      take: { takeId, from: r.from, to: r.to }, ctx, speed,
      before: { excluded: action === kind.restore }, after: { excluded: action === kind.cut },
    }));
  });
}

function diffPoints(structure, oldClock) {
  return structure.removed.map((scene) => {
    const range = oldClock.scene(scene.id);
    return makeItem({
      id: `cut:point:${scene.id}`, kind: 'cut', action: 'remove_point', labelKey: 'diff.cut.remove_point', sceneId: scene.id, command: 'point.remove',
      before: { narration: scene.narration }, after: null, takeRange: null, words: [],
      deltaSeconds: range ? round3(range.from - range.to) : null, at: { type: 'scene', sceneId: scene.id },
    });
  });
}

/** `speed` is the old pace: a cut of N take seconds shortens the video by N / speed. */
export function diffCuts({ before, after, ctx, structure, oldClock, speed }) {
  return [...diffLines(before, after, ctx, speed), ...diffRanges(before, after, ctx, speed), ...diffRanges(before, after, ctx, speed, WORD_CUTS), ...diffPoints(structure, oldClock)];
}
