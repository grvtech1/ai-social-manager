// App v5 P1D (PR D4): how the Make screen keeps its shots fresh. Plain code, no DOM: the route passes the clock and the
// "is the tab hidden" check. One round at a time, every 3 s while a shot is queued or being made; a 4xx answer stops it (the
// server said no: signed out, gone, refused, so asking again cannot help); a 5xx or no answer waits longer each time.
export const POLL_MS = 3000;
export const MAX_POLL_MS = 60000;
const RETRY_4XX = new Set([408, 429]); // timed out, too many requests: worth asking again later

/** The wait before the next round after `failures` failed rounds in a row: 3 s, then 6, 12, 24, 48, 60 s at most. */
export const delayFor = (failures) => Math.min(MAX_POLL_MS, POLL_MS * 2 ** Math.max(0, failures));

/** A failed round -> { stop } (a 4xx other than 408/429) or { delay } before the next try. */
export function afterFailure(err, failures) {
  const status = Number(err?.status);
  if (status >= 400 && status < 500 && !RETRY_4XX.has(status)) return Object.freeze({ stop: true, delay: null });
  return Object.freeze({ stop: false, delay: delayFor(failures) });
}

/**
 * deps = { tick (async, throws on failure), active () -> a shot is queued or making, hidden () -> the tab is hidden,
 * onFail (err, verdict), report (err: the page's error report), schedule (fn, ms), cancel (handle) }. kick() (re)starts
 * the wait; stop() ends it until resume() (a change went through, or Try again), which also forgets the back-off.
 */
export function createPoller({ tick, active, hidden, onFail, report = (e) => globalThis.reportError?.(e), schedule = setTimeout, cancel = clearTimeout }) {
  let timer = null;
  let failures = 0;
  let stopped = false;
  let ticking = false;
  const clear = () => { if (timer !== null) cancel(timer); timer = null; };
  function kick() {
    clear();
    if (stopped || ticking || hidden() || !active()) return;
    timer = schedule(round, delayFor(failures));
  }
  async function round() {
    timer = null;
    if (stopped || hidden()) return; // visible again -> the route kicks
    ticking = true;
    try {
      await tick();
      failures = 0;
    } catch (err) {
      const verdict = afterFailure(err, failures + 1);
      if (verdict.stop) stopped = true;
      else failures += 1;
      try { onFail(err, verdict); } catch (again) { report(again); } // a broken redraw never ends the polling silently
    } finally {
      ticking = false;
    }
    kick();
  }
  const resume = () => { stopped = false; failures = 0; kick(); };
  return Object.freeze({ kick, resume, stop: () => { stopped = true; clear(); }, get stopped() { return stopped; } });
}

/**
 * load () -> the answer. refresh() never runs two loads at once (a second call waits, then loads again, so it sees the newest
 * state); an answer whose load began before the last wrote() is dropped (null), so a slow poll cannot undo a newer change.
 */
export function createRefresher(load) {
  let running = null;
  let writes = 0;
  async function once() {
    const at = writes;
    const answer = await load();
    return at === writes ? answer : null;
  }
  async function refresh() {
    while (running) await running.catch(() => {});
    const mine = once();
    running = mine;
    try { return await mine; } finally { if (running === mine) running = null; }
  }
  return Object.freeze({ refresh, wrote: () => { writes += 1; } });
}
