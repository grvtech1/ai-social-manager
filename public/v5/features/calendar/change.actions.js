// App v5 Calendar: "Fill empty days" and "Plan again". A press only SHOWS which days would change (read fresh from the server and the shared
// videos); the plan is changed only when he confirms that list, and only after the list is worked out again, with the videos read again, and found
// to be the same. The server is also told to leave any day that has a post alone, so this list is not the only guard.
// Browser only. `ctx` is the page: { api, ui(), set(patch), videos(), freshVideos(), facts() -> { now, tz, time, perDay }, reload() -> boolean, say(text) }.
import { fmt } from '../../strings/en.js';
import { CAL } from '../../strings/en.calendar.js';
import { addDays, todayIn } from './calendar.model.js';
import { PLAN_DAYS, previewChange } from './plan.model.js';
import { fillPlan, loadPlan } from './calendar.api.js';

const C = CAL.change;
const why = (err) => err?.message ?? String(err);
const turns = new WeakMap(); // per page: the number of the newest press; an older press that comes back late is over
const nextTurn = (ctx) => { const n = (turns.get(ctx) ?? 0) + 1; turns.set(ctx, n); return n; };
const key = (preview) => JSON.stringify([preview.start, preview.days, preview.skipDates]);

/** The preview from what the server and the page know right now; `fresh` reads the videos from the server first (a post made in another tab). */
async function previewNow(ctx, mode, fresh = false) {
  const { now, tz, time, perDay } = ctx.facts();
  const start = addDays(todayIn(now, tz), 1);
  const [slots, videos] = await Promise.all([loadPlan(ctx.api, start, addDays(start, PLAN_DAYS - 1)), fresh ? ctx.freshVideos() : ctx.videos()]);
  return previewChange({ mode, start, days: PLAN_DAYS, slots, videos, now, tz, time, perDay });
}

export async function openChange(ctx, mode) {
  const mine = nextTurn(ctx);
  ctx.set({ change: { mode, phase: 'loading' } });
  try {
    const preview = await previewNow(ctx, mode);
    if (turns.get(ctx) === mine && ctx.ui().change?.mode === mode) ctx.set({ change: { mode, phase: 'ready', preview } });
  } catch (err) {
    if (turns.get(ctx) === mine && ctx.ui().change?.mode === mode) ctx.set({ change: { mode, phase: 'failed', why: why(err) } });
  }
}

/** Closes the list. Once the plan is on its way it cannot be taken back, so the list stays. */
export function closeChange(ctx) {
  if (ctx.ui().change?.phase === 'sending') return;
  nextTurn(ctx);
  ctx.set({ change: null });
}

/** True while this very question is still on screen, at work, for the same button: what he did meanwhile (Cancel, the other button) decides. */
const stillMine = (ctx, mine, mode, phases) => { const c = ctx.ui().change; return turns.get(ctx) === mine && Boolean(c) && c.mode === mode && phases.includes(c.phase); };

/** Sends the plan he confirmed. If the days are not the days he was shown any more, the new list is shown instead and nothing is sent. */
export async function confirmChange(ctx) {
  const shown = ctx.ui().change;
  if (shown?.phase !== 'ready' || !shown.preview.count) return;
  const { mode, preview } = shown;
  const mine = nextTurn(ctx);
  ctx.set({ change: { ...shown, phase: 'working', say: '', bad: false } });
  let sent = false;
  try {
    const again = await previewNow(ctx, mode, true);
    if (!stillMine(ctx, mine, mode, ['working'])) return; // he cancelled, or pressed the other button, while the days were checked
    if (key(again) !== key(preview)) { ctx.set({ change: { mode, phase: 'ready', preview: again, say: C.stale, bad: true } }); return; }
    ctx.set({ change: { ...shown, phase: 'sending', say: '', bad: false } });
    sent = true;
    const result = await fillPlan(ctx.api, { start: preview.start, days: PLAN_DAYS, overwrite: mode === 'again', skipDates: [...preview.skipDates] });
    const got = Array.isArray(result?.dates) ? result.dates.length : Number(result?.created) || 0;
    const text = got === preview.count ? (got === 1 ? C.doneOne : fmt(C.done, { n: got })) : fmt(C.differs, { got, said: preview.count });
    const fresh = await ctx.reload().catch(() => false); // the plan is made: a refresh that fails is said apart, never as a failed plan
    const line = fresh === false ? `${text} ${C.reloadFailed}` : text;
    ctx.set({ change: { mode, phase: 'done', say: line } });
    ctx.say(line);
  } catch (err) {
    if (!stillMine(ctx, mine, mode, ['working', 'sending'])) return;
    ctx.set({ change: { ...shown, phase: 'ready', say: fmt(sent ? C.runFailed : C.failed, { why: why(err) }), bad: true } });
  }
}
