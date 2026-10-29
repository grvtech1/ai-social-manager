// Deterministic easing functions for move animations. No Date, Math.random, fetch, or CSS animations.
// Browser + Node safe; relative imports only.

/** Clamp t to [0, 1]. */
export function clamp(t) {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Linear (no-op). */
export function linear(t) {
  return t;
}

/** Ease-out cubic: fast start, gentle stop. */
export function easeOutCubic(t) {
  const c = 1 - clamp(t);
  return 1 - c * c * c;
}

/** Ease-in cubic: gentle start, fast stop. */
export function easeInCubic(t) {
  const c = clamp(t);
  return c * c * c;
}

/** Ease-in-out quad: symmetric S-curve. */
export function easeInOutQuad(t) {
  const c = clamp(t);
  return c < 0.5 ? 2 * c * c : 1 - (-2 * c + 2) ** 2 / 2;
}

/** Ease-out back: slight overshoot, then settle. */
export function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp(t) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

/**
 * Progress within a local time window.
 * @param {number} t local time (seconds since move started)
 * @param {number} a window start (seconds)
 * @param {number} b window end (seconds)
 * @returns {number} progress in [0, 1]
 */
export function windowProgress(t, a, b) {
  if (b <= a) return 1;
  return clamp((t - a) / (b - a));
}
