// Fakes for the Picture posts tests (not a test file): a clock that only moves when the test says.

/** A clock that only moves when the test says: set(fn, ms) like setTimeout, advance(ms) runs what is due, in order, letting promises settle between. */
export function clock() {
  let now = 0;
  let seq = 0;
  const jobs = new Map();
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  return {
    timers: { set: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn }); return id; }, clear: (id) => { jobs.delete(id); } },
    now: () => now,
    pending: () => jobs.size,
    after: (ms) => new Promise((resolve) => { const id = ++seq; jobs.set(id, { at: now + ms, fn: resolve }); void id; }),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const next = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        jobs.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fn();
      }
      now = end;
      await settle();
    },
  };
}

