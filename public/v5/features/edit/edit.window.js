// Editor 2c: ask the server for a section preview and follow its job (browser side, no strings). `ask()` is
// POST .../editor/window-preview; `job(id)` is GET /api/jobs/:id's job. Every step goes to onState (window.model.js
// states); nothing happens after `signal` aborts (the waiting check is cleared too). A refusal (a 409 such as a newer
// saved version) is shown in its own plain words; anything else ends quietly with the last good section kept.
import { fromAnswer, fromJob } from './window.model.js';

const LOST_CHECKS = 3; // job checks lost in a row that are tried again before it ends failed

/**
 * kept: the last good preview (shown while the new one is made). Asks the job again every `every` ms, at most `tries`
 * times. Resolves once the first answer is in (the job is then followed with timers).
 */
export async function askWindow({ ask, job, from, kept = null, onState, signal, every = 3000, tries = 100, timers = globalThis }) {
  const live = () => !signal?.aborted;
  let state = { phase: 'making', from, preview: kept, jobId: null, why: '' };
  const show = (next) => { state = next; if (live()) onState(next); };
  show(state);
  try {
    const answer = await ask();
    if (!live()) return;
    show(fromAnswer(answer, from, kept));
  } catch (err) {
    show({ ...state, phase: 'failed', why: err?.status === 409 || err?.status === 422 ? String(err.message ?? '') : '' });
    return;
  }
  followJob({ job, every, tries, timers, signal, live, get: () => state, show });
}

/** Asks the job until it ends, `tries` runs out or LOST_CHECKS + 1 checks in a row are lost. */
function followJob({ job, every, tries, timers, signal, live, get, show }) {
  let left = tries;
  let lost = 0;
  let pending = null;
  const fail = () => show({ ...get(), phase: 'failed', jobId: null });
  const later = () => { pending = timers.setTimeout(step, every); };
  function step() {
    pending = null;
    const state = get();
    if (!live() || state.phase !== 'making' || !state.jobId) return;
    left -= 1;
    Promise.resolve().then(() => job(state.jobId)).then((j) => {
      if (!live()) return;
      lost = 0;
      show(fromJob(j, get()));
      if (get().phase !== 'making') return;
      if (left > 0) later(); else fail();
    }, () => {
      if (!live()) return;
      lost += 1;
      if (lost <= LOST_CHECKS && left > 0) later(); else fail();
    });
  }
  if (get().phase !== 'making' || !get().jobId) return;
  signal?.addEventListener('abort', () => { if (pending !== null) timers.clearTimeout(pending); pending = null; }, { once: true });
  later();
}
