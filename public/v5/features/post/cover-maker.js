// App v5 P1A: "Make covers" for a video that has none. One click starts the covers job (the server allows one run at a time per
// render), then the screen looks for the covers every 5 s and stops when they exist, after 3 minutes, or when the screen closes.
// Browser-free: the request, the look, the timers and the clock come in, so tests drive it with a fake clock.
import { lostReply } from '../../core/write-guard.js';
import { WRITE } from '../../strings/en.write.js';
import { STRINGS, fmt } from '../../strings/en.js';

const V = STRINGS.cover;
export const POLL_MS = 5000;
export const GIVE_UP_MS = 180_000;
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/**
 * request(options): starts the job (options = what the click was given, or undefined). found(): true when the covers exist. onChange({ making, error }): redraw.
 * timers = { set, clear, now } (setTimeout, clearTimeout, Date.now).
 */
export function createCoverMaker({ request, found, onChange, timers }) {
  let making = false;
  let closed = false;
  let timer = null;
  let startedAt = 0;

  const finish = (error = '') => {
    making = false;
    if (timer !== null) timers.clear(timer);
    timer = null;
    if (!closed) onChange({ making: false, error });
  };

  const look = async () => {
    timer = null;
    if (closed || !making) return;
    let done = false;
    try { done = await found(); } catch { done = false; } // a failed look is tried again at the next beat
    if (closed || !making) return;
    if (done) { finish(); return; }
    if (timers.now() - startedAt >= GIVE_UP_MS) { finish(V.slow); return; }
    timer = timers.set(look, POLL_MS);
  };

  return Object.freeze({
    get making() { return making; },
    async click(options) {
      if (making || closed) return;
      making = true;
      onChange({ making: true, error: '' });
      try {
        await request(options);
      } catch (err) {
        finish(lostReply(err) ? WRITE.unknown : fmt(V.makeFailed, { why: why(err) }));
        return;
      }
      if (closed) return;
      startedAt = timers.now();
      timer = timers.set(look, POLL_MS);
    },
    stop() {
      closed = true;
      if (timer !== null) timers.clear(timer);
      timer = null;
    },
  });
}
