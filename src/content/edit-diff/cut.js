// Cuts: lines left out or put back, source ranges excluded or restored, points removed.
// Times in `takeRange` and `words` are on the take's own clock; oldRange/newRange (added later) are the video clock.
import { makeItem, round3 } from './shared.js';

const EPS = 1e-9;
const linesOf = (pkg) => pkg.takePlan?.lines ?? [];

function lineAction(was, now) {
  if (was.status === 'kept' && now.status === 'dropped') return 'drop_line';
  if (was.status === 'dropped' && now.status === 'kept') return 'restore_line';
  if (was.status === 'missing' && now.status === 'missing' && (was.decision ?? null) !== (now.decision ?? null)) return now.decision ? 'leave_line' : 'wait_line';
  return null;
}

const wordsIn = (ctx, takeId, from, to) => (ctx.takeWords?.[takeId] ?? [])
  .filter((w) => w.start >= from - EPS && w.start < to - EPS)
  .map(({ text, start, end }) => ({ text, start, end }));

// Seconds the video gets longer (+) or shorter (-); a line left out that no take holds changes nothing.
const SIGN = { drop_line: -1, cut_range: -1, restore_line: 1, restore_range: 1, leave_line: 0, wait_line: 0 };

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

function merged(ranges) {
  const out = [];
  for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && r.from <= last.to) out[out.length - 1] = { from: last.from, to: Math.max(last.to, r.to) };
    else out.push({ from: r.from, to: r.to });
  }
  return out;
}

/** The parts of `ranges` that no range of `holes` covers. */
const subtract = (ranges, holes) => ranges.flatMap((r) => holes.reduce((pieces, h) => pieces.flatMap((p) => (h.to <= p.from || h.from >= p.to ? [p]
  : [...(h.from > p.from ? [{ from: p.from, to: h.from }] : []), ...(h.to < p.to ? [{ from: h.to, to: p.to }] : [])])), [r]));

const excludesOf = (pkg) => new Map((pkg.takePlan?.takeExcludes ?? []).map((x) => [x.takeId, merged(x.ranges)]));

/** The point of the old plan that holds most of a take range. */
function sceneOf(before, takeId, range) {
  const overlap = (p) => Math.min(p.end, range.to) - Math.max(p.start, range.from);
  const best = (before.takePlan?.points ?? []).filter((p) => p.takeId === takeId && overlap(p) > 0).sort((a, b) => overlap(b) - overlap(a))[0];
  return best?.sceneId ?? null;
}

function diffRanges(before, after, ctx, speed) {
  const was = excludesOf(before);
  const now = excludesOf(after);
  return [...new Set([...now.keys(), ...was.keys()])].flatMap((takeId) => {
    const old = was.get(takeId) ?? [];
    const next = now.get(takeId) ?? [];
    const changes = [...subtract(next, old).map((r) => ['cut_range', r]), ...subtract(old, next).map((r) => ['restore_range', r])];
    return changes.map(([action, r]) => cutItem({
      id: `cut:range:${takeId}:${r.from}-${r.to}:${action}`, action, sceneId: sceneOf(before, takeId, r), command: 'take.exclude',
      take: { takeId, from: r.from, to: r.to }, ctx, speed,
      before: { excluded: action === 'restore_range' }, after: { excluded: action === 'cut_range' },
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
  return [...diffLines(before, after, ctx, speed), ...diffRanges(before, after, ctx, speed), ...diffPoints(structure, oldClock)];
}
