// His face was never looked for in this take: the app does it now, on this computer, before a stamp or a print may stand near it (src/content/his-face.js).
// The page says so where he wants one of those; when the app has looked, the draft is read again.
const EVERY = 4000; // ms between looks at the job
const TRIES = 450; // half an hour
const DONE = ['succeeded', 'failed', 'cancelled'];

/** calls: editApi; face(): { state, job? } of the draft; again(): the draft is read again; signal: ends it. -> { check() }. */
export function createFaceLook({ calls, id, face, again, signal, timers = globalThis }) {
  let begun = false;
  const pause = () => new Promise((go) => {
    const timer = timers.setTimeout(go, EVERY);
    signal.addEventListener('abort', () => { timers.clearTimeout(timer); go(); }, { once: true });
  });
  async function look(job) {
    for (let left = TRIES; left > 0 && !signal.aborted; left -= 1) {
      if (DONE.includes((await calls.job(job))?.status)) return again();
      await pause();
    }
    return undefined;
  }
  return Object.freeze({
    /** Once for each time the page is opened. A failure is not said: nothing of his is lost by it, and the next opening tries again. */
    async check() {
      const now = face();
      if (begun || !['can', 'looking'].includes(now?.state)) return;
      begun = true;
      try {
        await look(now.state === 'looking' ? now.job : (await calls.lookForFace(id)).id);
      } catch { /* the next opening of the page tries again */ }
    },
  });
}
