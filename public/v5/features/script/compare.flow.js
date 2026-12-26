// UI3, Script screen: one run of "ask two AIs" (POST /api/ai/compare), for a line ("Other ways") and for the whole script ("Two new scripts").
// It lives in ctx.ui[key]: phase 'loading' (who is free?), 'cannot', 'ready' (he may ask), 'writing', 'results', 'failed', 'slow' or 'laptop'; plan; run.
// Nothing is asked before start(). A run goes on when he leaves: open() finds it again instead of starting another. No DOM, no words of its own.
import { plainError } from './script.api.js';

export const POLL_MS = 3000;
export const POLL_TRIES = 100; // 5 minutes; a run takes 1 to 3
const WAITING = Object.freeze(['queued', 'running']);

export function compareFlow(ctx, key) {
  let turn = 0; // a newer press or a closed panel makes the older wait stop
  const put = (mine, patch) => {
    if (mine !== turn || !ctx.alive) return;
    ctx.update({ [key]: Object.freeze({ ...ctx.ui[key], ...patch }) });
  };
  const failed = (mine, err) => put(mine, err?.code === 'laptop_only' ? { phase: 'laptop' } : { phase: 'failed', error: plainError(err, { read: true }) });
  const ended = (run) => (run.status === 'ready' ? { phase: 'results', run } : { phase: 'failed', error: '' });

  async function follow(mine, runId) {
    for (let i = 0; i < POLL_TRIES; i += 1) {
      await new Promise((resolve) => ctx.timers.set(resolve, POLL_MS));
      if (mine !== turn || !ctx.alive) return;
      const run = await ctx.calls.compareRun(runId).catch(() => null); // one lost answer is not the end of the run
      if (!run || WAITING.includes(run.status)) continue;
      put(mine, ended(run));
      return;
    }
    put(mine, { phase: 'slow' });
  }

  /** Who is free now, and the newest run about the same thing when it still waits or its answers still fit. quiet: the ui to begin with. */
  async function open(quiet, query, fits) {
    const mine = ++turn;
    ctx.update({ [key]: Object.freeze({ ...quiet, phase: 'loading' }) });
    try {
      const [plan, rows] = await Promise.all([ctx.calls.comparePlan(query), ctx.calls.compareRuns(query).catch(() => [])]);
      const last = rows[0] && (rows[0].status === 'ready' || WAITING.includes(rows[0].status)) ? rows[0] : null; // one before it was written for something older
      const run = last ? await ctx.calls.compareRun(last.id).catch(() => null) : null;
      if (run && WAITING.includes(run.status)) {
        put(mine, { plan, phase: 'writing' });
        await follow(mine, run.id);
      } else if (run?.status === 'ready' && fits(run)) put(mine, { plan, ...ended(run) });
      else put(mine, { plan, phase: plan?.canRun ? 'ready' : 'cannot' });
    } catch (err) {
      failed(mine, err);
    }
  }

  /** His press on the button that names the AIs and the cost. */
  async function start(body) {
    const mine = ++turn;
    put(mine, { phase: 'writing', run: null, error: '' });
    try {
      const { runId } = await ctx.calls.compareStart(body);
      await follow(mine, runId);
    } catch (err) {
      failed(mine, err);
    }
  }

  return { open, start, stop: () => { turn += 1; } };
}
