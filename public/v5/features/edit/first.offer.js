// The way to a first edit on a video whose lines come from the newest take only (GET .../editor `firstEdit`): asks the
// server to make it, follows the job, and opens the edit again. After a change of his own the server offers it no more.
import { FIRST as F } from '../../strings/en.first.js';

const EVERY = 3000; // ms between looks at the job
const ASK_AGAIN = /ask again/i; // what the app says when something changed since the press (src/content/his-words.js)
const TRIES = 400; // twenty minutes: long takes, and other jobs before it

/** make: { start(ai, reader: who the offer says reads his words, takeIds, asks: what the offer is about) -> { job }, job(id), done(): opens the edit again }; state(): { s }; draw(): the slip; signal: the page goes away. */
export function createOffer({ make, state, draw, signal, timers = globalThis }) {
  let making = false;
  let error = '';
  let old = false; // the page shows the video as it was: the app refused for that
  let note = ''; // what is no error: it takes longer than he can be kept waiting
  const look = () => new Promise((resolve) => { timers.setTimeout(resolve, EVERY); });
  const now = () => { const { s } = state(); return s && !s.approved && !s.draft.stale && !s.draft.canUndo ? s.raw.editor.firstEdit ?? null : null; };

  /** What to say when it is not there: "not made" only when the job says so, and a note while it is still being made. */
  async function follow(id) {
    let job = null;
    for (let left = TRIES; left > 0 && !signal.aborted; left -= 1) {
      await look();
      if (signal.aborted) break;
      job = await make.job(id).catch(() => null); // a lost look is tried again
      if (job?.status === 'succeeded') return;
      if (['failed', 'cancelled'].includes(job?.status)) { old = ASK_AGAIN.test(job.last_error ?? ''); error = old ? job.last_error : F.makeFailed; return; }
    }
    if (job) note = F.makeSlow; else error = F.makeUnknown;
  }
  return Object.freeze({
    now, state: () => ({ making, error, note }),
    async press(ai) {
      const offer = now();
      if (making || !offer) return;
      making = true; error = ''; note = ''; old = false;
      draw();
      try {
        const { job } = await make.start(ai && offer.ai !== 'none', offer.ai, offer.takeIds, offer.asks);
        await follow(job.id);
      } catch (err) {
        old = err?.status === 409;
        error = !Number.isInteger(err?.status) ? F.makeUnknown : (err.status < 500 && err.message) || F.makeFailed; // no status: the answer was lost
      }
      making = false;
      if (signal.aborted) return;
      if (old) await make.done(); // the next press is about the video as it is now
      if (error || note) { draw(); return; }
      await make.done();
      if (offer.short && now()?.short) { note = F.shortNoAnswer; draw(); } // made again, and still by rules alone
    },
  });
}
