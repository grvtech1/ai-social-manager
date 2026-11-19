// util.js - pure helpers (no Date, no Math.random): every visual state is a function of t.
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, t) => { const x = clamp((t - a) / (b - a)); return x * x * (3 - 2 * x); };
export const outBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; x = clamp(x); return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
export const outCubic = (x) => { x = clamp(x); return 1 - Math.pow(1 - x, 3); };

// 0 before t0, then 0 -> ~1.08 -> 1 overshoot (a stamp / pop entrance)
export const pop = (t, t0, dur = 0.26) => (t < t0 ? 0 : outBack((t - t0) / dur));

export function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function el(tag, cls, css, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (css) e.style.cssText = css;
  if (html !== undefined) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}

// register an element in the frame report (box + font size), used by gate-r7.py
export function mark(e, name, kind = 'solid') {
  e.dataset.box = name;
  e.dataset.kind = kind; // solid | text | free (free = may overlap)
  return e;
}

export const px = (n) => `${Math.round(n * 100) / 100}px`;

// deterministic 0..1 hash of an integer (no state, any call order): float phases, per-element jitter
export const hash01 = (n) => { let x = Math.imul((n | 0) ^ 0x9E3779B9, 0x85EBCA6B); x ^= x >>> 13; x = Math.imul(x, 0xC2B2AE35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };

// ---- smoothness kit (engine v1.1). Every function is pure in t: seeking in any order gives the same value. ----
// Entrance 0.15-0.25 s BEFORE the spoken word, hold, settle; one primary mover per beat; never a global grey dip (use softPunch).
/** slow-in slow-out 0..1 (clamped): the default for any move that is not a pop */
export const easeInOut = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
/** 0 before t0, then outCubic to 1 over dur: a prop that arrives and stays (no overshoot) */
export const settle = (t, t0, dur = 0.35) => (t <= t0 ? 0 : outCubic((t - t0) / dur));
/** step response of a damped spring: 0 at t <= 0, overshoots a little, converges to 1. k = stiffness (rad/s), c = damping ratio 0.3-1 (0.55 = one soft overshoot) */
export const springDamped = (t, k = 12, c = 0.55) => {
  if (t <= 0) return 0;
  const d = Math.sqrt(Math.max(1e-6, 1 - c * c));
  return 1 - Math.exp(-c * k * t) * (Math.cos(k * d * t) + (c / d) * Math.sin(k * d * t));
};
/** decaying oscillation around 0 (a settle wobble): amp * e^(-decay t) * sin(2 pi freq t), 0 before t0 */
export const dampedSine = (t, t0 = 0, amp = 1, freq = 3, decay = 4) => (t < t0 ? 0 : amp * Math.exp(-decay * (t - t0)) * Math.sin(2 * Math.PI * freq * (t - t0)));
/** v1.3b: the measured UI pop, ported from reels/_stage/core/ease.js popIn on 2026-11-19 (test/reactprops.test.mjs compares both while both folders exist).
 *  u = seconds since start -> 0 at u <= 0, ease-out to 1.0 at 150 ms, +7 % at 260 ms, smooth settle to 1 by 500 ms, no wobble. Used by motion.chipPop "spring" and reaction props. */
export const POP_IN = Object.freeze({ full: 0.15, peakT: 0.26, peak: 0.07, settle: 0.5 });
export function popIn(u) {
  if (u <= 0) return 0;
  if (u >= POP_IN.settle) return 1;
  if (u < POP_IN.full) { const k = u / POP_IN.full; return 1 - (1 - k) * (1 - k); }
  if (u < POP_IN.peakT) { const k = (u - POP_IN.full) / (POP_IN.peakT - POP_IN.full); return 1 + POP_IN.peak * Math.sin((Math.PI / 2) * k); }
  const k = (u - POP_IN.peakT) / (POP_IN.settle - POP_IN.peakT);
  return 1 + POP_IN.peak * (1 - k * k * (3 - 2 * k));
}
/**
 * eased progress that REACHES 1 exactly when a spoken word is said: followVoice(headline.words, 'terah') -> (t) => 0..1.
 * words = [{w, t}] (absolute times), key = the word text or its index; the ramp starts at the first word. Falls back to the last word.
 */
export function followVoice(words, key) {
  const idx = typeof key === 'number' ? key : words.findIndex((x) => x.w === key);
  const end = (words[idx] || words[words.length - 1]).t, start = words[0].t;
  return (t) => easeInOut((t - start) / Math.max(1e-3, end - start));
}
/**
 * a bounded emphasis pop at t0 instead of a global dim: { s: scale 1..1.04, dy: nudge px (up), rim: warm rim strength 0..0.45 } over dur seconds.
 * Apply to ONE prop (transform: translateY(dy) scale(s); box-shadow rim). Nothing here can darken or flash the whole frame.
 */
export function softPunch(t, t0, { scale = 0.04, nudge = 6, dur = 0.32 } = {}) {
  const k = (t - t0) / dur;
  if (k < 0 || k >= 1) return { s: 1, dy: 0, rim: 0 };
  const bell = Math.sin(Math.PI * k);
  return { s: 1 + Math.min(0.06, scale) * bell, dy: -Math.min(12, nudge) * bell, rim: 0.45 * (1 - k) };
}
