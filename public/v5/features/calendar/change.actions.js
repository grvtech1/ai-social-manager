// App v5 Calendar: "Fill empty days" and "Plan again". A press only SHOWS which days would change (read fresh from the server and the shared
// videos); the plan is changed only when he confirms that list, and only after the list is worked out again and found to be the same.
// Browser only. `ctx` is the page: { api, ui(), set(patch), videos(), facts() -> { now, tz, time, perDay }, reload(), say(text) }.
import { fmt } from '../../strings/en.js';
import { CAL } from '../../strings/en.calendar.js';
import { addDays, todayIn } from './calendar.model.js';
import { PLAN_DAYS, previewChange } from './plan.model.js';
import { fillPlan, loadPlan } from './calendar.api.js';

const C = CAL.change;
const why = (err) => err?.message ?? String(err);
const key = (preview) => JSON.stringify([preview.start, preview.days, preview.skipDates]);

/** The preview from what the server and the page know right now. */
async function previewNow(ctx, mode) {
  const { now, tz, time, perDay } = ctx.facts();
  const start = addDays(todayIn(now, tz), 1);
  const slots = await loadPlan(ctx.api, start, addDays(start, PLAN_DAYS - 1));
  return previewChange({ mode, start, days: PLAN_DAYS, slots, videos: ctx.videos(), now, tz, time, perDay });
}

export async function openChange(ctx, mode) {
  ctx.set({ change: { mode, phase: 'loading' } });
  try {
    const preview = await previewNow(ctx, mode);
    if (ctx.ui().change?.mode === mode) ctx.set({ change: { mode, phase: 'ready', preview } });
  } catch (err) {
    if (ctx.ui().change?.mode === mode) ctx.set({ change: { mode, phase: 'failed', why: why(err) } });
  }
}

export const closeChange = (ctx) => ctx.set({ change: null });

/** Sends the plan he confirmed. If the days are not the days he was shown any more, the new list is shown instead and nothing is sent. */
export async function confirmChange(ctx) {
  const shown = ctx.ui().change;
  if (shown?.phase !== 'ready' || !shown.preview.count) return;
  const { mode, preview } = shown;
  ctx.set({ change: { ...shown, phase: 'working', say: '', bad: false } });
  try {
    const again = await previewNow(ctx, mode);
    if (key(again) !== key(preview)) { ctx.set({ change: { mode, phase: 'ready', preview: again, say: C.stale, bad: true } }); return; }
    const result = await fillPlan(ctx.api, { start: preview.start, days: PLAN_DAYS, overwrite: mode === 'again', skipDates: [...preview.skipDates] });
    const got = Array.isArray(result?.dates) ? result.dates.length : Number(result?.created) || 0;
    const text = got === preview.count ? (got === 1 ? C.doneOne : fmt(C.done, { n: got })) : fmt(C.differs, { got, said: preview.count });
    ctx.set({ change: { mode, phase: 'done', say: text } });
    ctx.say(text);
    await ctx.reload();
  } catch (err) {
    ctx.set({ change: { ...shown, phase: 'ready', say: fmt(C.runFailed, { why: why(err) }), bad: true } });
  }
}
