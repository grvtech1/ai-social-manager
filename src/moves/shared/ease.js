// Pure easing utilities (browser + Node safe; no Date / Math.random / fetch).
// All functions are deterministic: same input always gives the same output.

/** Clamp x to [a, b] (defaults 0..1). */
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

/** Linear interpolation: a at k=0, b at k=1. */
export const lerp = (a, b, k) => a + (b - a) * k;

/**
 * Normalised progress 0→1: 0 at t=t0, 1 at t=t0+d, clamped outside that range.
 * The last frame holds outside its span (prog(t, t0, d) === 1 for all t ≥ t0+d).
 */
export const prog = (t, t0, d) => clamp((t - t0) / d);

/** Cubic ease-out: fast start, slow finish. */
export const easeOut = (x) => 1 - (1 - x) ** 3;

/** Cubic ease-in: slow start, fast finish. */
export const easeIn = (x) => x ** 3;

/** Cubic ease-in-out: slow start, fast middle, slow finish. */
export const easeInOut = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

/**
 * Back ease-out: overshoots slightly before settling (entrance spring).
 * c1 = 1.70158 gives ~10 % overshoot, matching the motion-svg.js spring.
 */
export const easeBack = (x) => {
  const c1 = 1.70158;
  return 1 + (c1 + 1) * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};
