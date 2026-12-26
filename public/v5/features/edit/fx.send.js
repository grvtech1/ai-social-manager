// A control he is moving sends at most about 6 changes a second, and always the last value; `flush` sends what waits.
export const EVERY_MS = 170;

export function createThrottle(send, { every = EVERY_MS, timers = globalThis, now = () => Date.now() } = {}) {
  let waiting = null;
  let timer = null;
  let sentAt = -Infinity;
  const go = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    if (waiting === null) return;
    const value = waiting;
    waiting = null;
    sentAt = now();
    send(value);
  };
  return Object.freeze({
    push(value) {
      // two controls moved in one breath: each keeps its own last value
      waiting = waiting && waiting.id === value.id ? { id: value.id, params: { ...waiting.params, ...value.params } } : value;
      if (timer !== null) return;
      const left = every - (now() - sentAt);
      if (left <= 0) go(); else timer = timers.setTimeout(go, left);
    },
    flush: go,
    pending: () => (waiting === null ? 0 : 1),
  });
}
