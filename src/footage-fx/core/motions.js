// Movement as a function of time only: the same frame number always gives the same picture. A motion starts at `at`, has
// arrived `frames` later, and is exactly 1 from `at + frames * tail` on (springy goes past first and settles).

export const MOTIONS = Object.freeze({
  glide: Object.freeze({ frames: 14, tail: 1 }),
  snappy: Object.freeze({ frames: 8, tail: 1 }),
  springy: Object.freeze({ frames: 7, tail: 3 }),
  steps: Object.freeze({ frames: 6, tail: 1 }),
  linear: Object.freeze({ frames: 10, tail: 1 }),
});

const clamp = (u) => Math.min(1, Math.max(0, u));
const smoother = (u) => u * u * u * (u * (u * 6 - 15) + 10);

// a critically damped spring: fast off the mark, no overshoot
const SNAP = 6.5; // larger jumps further in the first two frames
const snap = (u) => (1 - (1 + SNAP * u) * Math.exp(-SNAP * u)) / (1 - (1 + SNAP) * Math.exp(-SNAP));

// a spring that first reaches its target at u = 1, goes about 7 % past it and comes back; windowed to rest at u = 3
const DAMPING = 0.65;
const ROOT = Math.sqrt(1 - DAMPING * DAMPING);
const OMEGA = (Math.PI - Math.acos(DAMPING)) / ROOT;
function spring(u) {
  const swing = OMEGA * ROOT * u;
  const rest = Math.exp(-DAMPING * OMEGA * u) * (Math.cos(swing) + (DAMPING / ROOT) * Math.sin(swing));
  return 1 - rest * (1 - smoother(clamp(u - 2)));
}
export const SPRING_OVERSHOOT = Math.exp((-Math.PI * DAMPING) / ROOT);

const CURVES = {
  glide: (u) => smoother(clamp(u)),
  linear: clamp,
  snappy: (u) => snap(clamp(u)),
  springy: (u) => (u >= 3 ? 1 : spring(u)),
  steps: (u) => clamp(Math.ceil(u * 3 - 1e-9) / 3), // three held poses
};

export function progress(name, t, at, frames) {
  // held poses are taken at the frame itself, so no moment of the shutter ever lands on another pose
  const u = ((name === 'steps' ? Math.ceil(t - 0.5) : t) - at) / frames; // half a frame counts as the earlier one
  return u <= 0 ? 0 : CURVES[name](u);
}

/** A slide from 0 to 1 that starts and stops gently and is `k` times as fast as a straight one in the middle. */
export function through(u, k) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const a = u ** k;
  return a / (a + (1 - u) ** k);
}
