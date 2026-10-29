// Seeded, deterministic pseudo-random number generator for move animations.
// No Math.random, no Date. Browser + Node safe; relative imports only.

/**
 * Mulberry32 PRNG — fast, well-distributed, seeded, deterministic.
 * Returns a function () => number in [0, 1).
 * @param {number} seed integer seed
 */
export function mulberry32(seed) {
  let s = seed >>> 0;
  return function next() {
    s += 0x6D2B79F5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A seeded RNG that generates integers in [0, n).
 * @param {number} seed
 */
export function seededInt(seed, n) {
  const rng = mulberry32(seed);
  return () => Math.floor(rng() * n);
}

/**
 * Hash a string to a 32-bit seed (deterministic djb2).
 * Useful when a string uid is the natural "seed".
 */
export function strSeed(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h, 33) ^ s.charCodeAt(i);
  }
  return h >>> 0;
}
