// Pace and pauses of the joined takes, over the whole video.
import { makeItem, orNull, sameValue } from './shared.js';

/** The pace of a project: its own, else the context default (Setup's), else as recorded. */
export const paceOf = (pkg, ctx) => pkg.takePlan?.speed ?? ctx.defaultSpeed ?? 1;

const timingItem = (fields) => makeItem({ kind: 'timing', at: { type: 'whole' }, ...fields });

/** `lengths` = { before, after }: the estimated video seconds (null without a render). */
export function diffTiming(before, after, ctx, lengths) {
  const items = [];
  const [oldSpeed, newSpeed] = [paceOf(before, ctx), paceOf(after, ctx)];
  if (oldSpeed !== newSpeed) {
    items.push(timingItem({
      id: 'timing:speed', labelKey: 'diff.timing.speed', command: 'pace.set',
      before: { speed: oldSpeed, durationSeconds: lengths.before }, after: { speed: newSpeed, durationSeconds: lengths.after },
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
  return items;
}
