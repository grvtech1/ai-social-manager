// "Ask for changes" reads its answer again while the AI works: every 2 seconds, after half a minute every 5, for 5 minutes at most. A page in the
// background waits until he looks at it again. Browser only.
import { POLL_LIMITS, pollDelay } from '../../../js/editor-suggest-model.js';

/** read(): asks once (and calls next() again while there is no answer); late(): the 5 minutes are over. -> { next, stop } */
export function createWatch({ read, late, signal, win = globalThis, now = Date.now }) {
  const page = win.document;
  let timer = null;
  let since = null;
  const stop = () => { win.clearTimeout(timer); timer = null; since = null; };
  function tick() {
    timer = null;
    if (signal?.aborted) return;
    if (page?.hidden) page.addEventListener('visibilitychange', tick, { once: true, signal }); else read();
  }
  function next() {
    if (timer !== null || signal?.aborted) return;
    since ??= now();
    const past = now() - since;
    if (past >= POLL_LIMITS.CAP_MS) { stop(); late(); return; }
    timer = win.setTimeout(tick, pollDelay(past));
  }
  signal?.addEventListener?.('abort', stop, { once: true });
  return Object.freeze({ next, stop });
}
