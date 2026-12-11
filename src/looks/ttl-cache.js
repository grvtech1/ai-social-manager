// A small cache with a time limit, for the slow reads of the Make screen (it polls every 3 s, from the laptop and the phone).
//   const cache = createTtlCache({ now });  cache.get(key, ttlMs, compute) -> the saved value, or compute() when there is none
// A value is kept for `ttlMs` from the moment it was made. A compute that throws (or an async one that rejects) is not kept, so
// the next call tries again. The key decides what counts as the same read (put the settings it depends on in it).
export function createTtlCache({ now = Date.now } = {}) {
  const saved = new Map();
  return {
    get(key, ttlMs, compute) {
      const hit = saved.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const value = compute();
      saved.set(key, { at: now(), value });
      if (value && typeof value.then === 'function') {
        value.catch(() => { if (saved.get(key)?.value === value) saved.delete(key); });
      }
      return value;
    },
  };
}
