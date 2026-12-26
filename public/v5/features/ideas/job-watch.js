// App v5 Ideas: watch one background job until it ends. `pause()` when the tab is left, `resume()` when it is opened again.
import { loadJob } from './ideas.api.js';
import { placeNames } from '../../core/place-names.js';

/** 'done' | 'failed' | 'later' (the app put it off) | 'slow' (we stop looking) | null (still going). */
export function endOf(job, tooLong) {
  if (job?.status === 'done' || job?.status === 'succeeded') return 'done';
  if (job?.status === 'failed' || job?.status === 'cancelled') return 'failed';
  if (job?.status === 'deferred') return 'later';
  return tooLong ? 'slow' : null;
}

/** The first line of a job's error, ending in a full stop. */
export const jobError = (job) => placeNames(`${job?.last_error ?? ''}`.split('\n')[0]).replace(/\.?$/, '.');

export function createJobWatch(ctx, { every, looks, onEnd }) {
  let watched = null; // { id, n }
  let timer = null;
  let paused = false;

  const wait = () => { if (watched && !paused && timer === null) timer = ctx.timers.setTimeout(look, every); };
  async function look() {
    timer = null;
    const mine = watched;
    let job = null;
    try { job = (await loadJob(ctx.api, mine.id))?.job ?? null; } catch { /* a lost look is not the end of the job: look again */ }
    if (!ctx.alive() || watched !== mine) return;
    const end = endOf(job, mine.n >= looks);
    if (end) { watched = null; await onEnd(end, job); return; }
    watched = { id: mine.id, n: mine.n + 1 };
    wait();
  }

  return Object.freeze({
    start(id) { watched = { id, n: 0 }; wait(); },
    pause() { paused = true; if (timer !== null) ctx.timers.clearTimeout(timer); timer = null; },
    resume() { paused = false; wait(); },
  });
}
