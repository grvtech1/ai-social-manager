// Parts of his takes played at their own speed (takePlan.speedRanges, `speed.range`): one row per run of words whose
// speed changes the same way (before and after; null = Normal).
import { makeItem } from './shared.js';

const MAX_TEXT = 160;

/** { [takeId]: Map(wordIndex -> speed) } of a package's speed ranges. */
function speedsByWord(pkg) {
  const out = {};
  for (const r of pkg.takePlan?.speedRanges ?? []) {
    const map = out[r.takeId] ?? new Map();
    for (let i = r.firstWord; i <= r.lastWord; i += 1) map.set(i, r.speed);
    out[r.takeId] = map;
  }
  return out;
}

/** Runs of word indices whose (before, after) speeds differ, each with one pair: [{ firstWord, lastWord, was, now }]. */
function changedRuns(was, now) {
  const indices = [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => a - b);
  return indices.reduce((runs, i) => {
    const pair = { was: was.get(i) ?? null, now: now.get(i) ?? null };
    if (pair.was === pair.now) return runs;
    const last = runs.at(-1);
    if (last && last.lastWord === i - 1 && last.was === pair.was && last.now === pair.now) return [...runs.slice(0, -1), { ...last, lastWord: i }];
    return [...runs, { firstWord: i, lastWord: i, ...pair }];
  }, []);
}

const textOf = (words, a, b) => (Array.isArray(words) ? words.slice(a, b + 1).map((w) => w.text).join(' ').slice(0, MAX_TEXT) : null);

/** The speed rows between two packages; ctx.takeWords names the words of each part when given. */
export function diffSpeedRanges(before, after, ctx) {
  const was = speedsByWord(before);
  const now = speedsByWord(after);
  const takes = [...new Set([...Object.keys(was), ...Object.keys(now)])].sort((a, b) => a.localeCompare(b));
  return takes.flatMap((takeId) => changedRuns(was[takeId] ?? new Map(), now[takeId] ?? new Map()).map((run) => makeItem({
    kind: 'timing', at: { type: 'whole' }, id: `timing:speed_range:${takeId}:${run.firstWord}`, labelKey: 'diff.timing.speed_range', command: 'speed.range',
    takeId, firstWord: run.firstWord, lastWord: run.lastWord, text: textOf(ctx.takeWords?.[takeId], run.firstWord, run.lastWord),
    before: { speed: run.was }, after: { speed: run.now },
  })));
}

const rangeSeconds = (r) => Math.max(0, r.to - r.from);
const sum = (list, one) => list.reduce((n, r) => n + one(r), 0);

/**
 * What the speed ranges add to the video's length (seconds) over the clock that scales everything by the pace: a part
 * at its own speed lasts its take seconds over that speed and is never scaled by the pace. `ratio` = old pace over new
 * pace, `newPace` = the new pace. Each old range (inside the render's length, scaled by `ratio` there) goes back to the
 * pace, each new range then moves from the pace to its own speed.
 */
export function speedLengthShift(before, after, { ratio, newPace }) {
  const [was, now] = [before, after].map((pkg) => pkg.takePlan?.speedRanges ?? []);
  const back = sum(was, (r) => rangeSeconds(r) * (1 / newPace - ratio / r.speed));
  const forth = sum(now, (r) => rangeSeconds(r) * (1 / r.speed - 1 / newPace));
  return back + forth;
}
