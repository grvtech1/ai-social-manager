// The way to a first edit on a video whose lines come from the newest take only (GET .../editor `firstEdit`): asks the
// server to make it, follows the job, and opens the edit again. After a change of his own the server offers it no more.
import { FIRST as F } from '../../strings/en.first.js';

const EVERY = 3000; // ms between looks at the job
const TRIES = 400; // twenty minutes: long takes, and other jobs before it

/** make: { start(ai) -> { job }, job(id), done(): opens the edit again }; state(): { s }; draw(): the slip; signal: the page goes away. */
export function createOffer({ make, state, draw, signal, timers = globalThis }) {
  let making = false;
  let error = '';
  const look = () => new Promise((resolve) => { timers.setTimeout(resolve, EVERY); });
  const now = () => { const { s } = state(); return s && !s.approved && !s.draft.stale && !s.draft.canUndo ? s.raw.editor.firstEdit ?? null : null; };

  /** '' when it is made, else what to say: "not made" only when the job says so. */
  async function follow(id) {
    let job = null;
    for (let left = TRIES; left > 0 && !signal.aborted; left -= 1) {
      await look();
      if (signal.aborted) break;
      job = await make.job(id).catch(() => null); // a lost look is tried again
      if (job?.status === 'succeeded') return '';
      if (['failed', 'cancelled'].includes(job?.status)) return F.makeFailed;
    }
    return job ? F.makeSlow : F.makeUnknown;
  }
  return Object.freeze({
    now, state: () => ({ making, error }),
    async press(ai) {
      const offer = now();
      if (making || !offer) return;
      making = true; error = '';
      draw();
      try {
        const { job } = await make.start(ai && offer.ai !== 'none');
        error = await follow(job.id);
      } catch (err) {
        error = !Number.isInteger(err?.status) ? F.makeUnknown : (err.status < 500 && err.message) || F.makeFailed; // no status: the answer was lost
      }
      making = false;
      if (signal.aborted) return;
      if (!error) { await make.done(); return; }
      draw();
    },
  });
}
