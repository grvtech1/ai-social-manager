// Pace and pauses of the joined takes, over the whole video.
import { makeItem, orNull, round3, sameValue } from './shared.js';

/** The pace of a project: its own, else the context default (Setup's), else as recorded. */
export const paceOf = (pkg, ctx) => pkg.takePlan?.speed ?? ctx.defaultSpeed ?? 1;

const timingItem = (fields) => makeItem({ kind: 'timing', at: { type: 'whole' }, ...fields });

/**
 * `lengths` = { before, after }: the video seconds before (the render, exact) and after (modelled, all changes together); null
 * without a render; `complete` is false when added points of unknown length are not in `after`. The pace item shows the pace alone (before x old pace / new pace); the length item shows the total.
 */
export function diffTiming(before, after, ctx, lengths) {
  const items = [];
  const [oldSpeed, newSpeed] = [paceOf(before, ctx), paceOf(after, ctx)];
  const paceOnly = lengths.before == null ? null : round3((lengths.before * oldSpeed) / newSpeed);
  if (oldSpeed !== newSpeed) {
    items.push(timingItem({
      id: 'timing:speed', labelKey: 'diff.timing.speed', command: 'pace.set',
      before: { speed: oldSpeed, durationSeconds: lengths.before }, after: { speed: newSpeed, durationSeconds: paceOnly, durationEstimated: true },
    }));
  }
  const was = before.takePlan?.pauseScales ?? {};
  const now = after.takePlan?.pauseScales ?? {};
  const changed = ['face', 'broll'].filter((side) => !sameValue(was[side], now[side]));
  if (changed.length) {
    const pick = (source) => Object.fromEntries(changed.map((side) => [side, orNull(source[side])]));
    items.push(timingItem({ id: 'timing:pauses', labelKey: 'diff.timing.pauses', command: 'pauses.set', before: pick(was), after: pick(now) }));
  }
  // The older single pause scale has no editor command any more; it is shown, not applied.
  if (before.takePlan?.pauseScale !== after.takePlan?.pauseScale) {
    items.push(timingItem({
      id: 'timing:pause_scale', labelKey: 'diff.timing.pause_scale',
      before: { pauseScale: orNull(before.takePlan?.pauseScale) }, after: { pauseScale: orNull(after.takePlan?.pauseScale) },
    }));
  }
  if (lengths.before != null && lengths.after != null && round3(lengths.before) !== lengths.after) {
    items.push(timingItem({
      id: 'length:total', kind: 'length', labelKey: 'diff.length.total', lengthBefore: round3(lengths.before), lengthAfter: lengths.after, lengthComplete: lengths.complete,
    }));
  }
  return items;
}
