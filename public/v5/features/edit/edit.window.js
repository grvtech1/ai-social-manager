// Editor 2c: ask the server for a section preview and follow its job (browser side, no strings). `ask()` is
// POST .../editor/window-preview; `job(id)` is GET /api/jobs/:id's job. Every step goes to onState (window.model.js
// states); nothing happens after `signal` aborts. A refusal (a 409 such as a newer saved version) is shown in its own
// plain words; anything else ends quietly with the last good section kept.
import { fromAnswer, fromJob } from './window.model.js';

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
    show(fromAnswer(answer, from));
    if (!answer?.preview && kept && state.phase === 'making') show({ ...state, preview: kept });
  } catch (err) {
    show({ ...state, phase: 'failed', why: err?.status === 409 || err?.status === 422 ? String(err.message ?? '') : '' });
    return;
  }
  let left = tries;
  const step = () => {
    if (!live() || state.phase !== 'making' || !state.jobId) return;
    left -= 1;
    Promise.resolve().then(() => job(state.jobId)).then((j) => {
      if (!live()) return;
      show(fromJob(j, state));
      if (state.phase === 'making') {
        if (left > 0) timers.setTimeout(step, every);
        else show({ ...state, phase: 'failed', jobId: null });
      }
    }).catch(() => { if (live()) show({ ...state, phase: 'failed', jobId: null }); });
  };
  if (state.phase === 'making' && state.jobId) timers.setTimeout(step, every);
}
