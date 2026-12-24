// UI3 step 6: the scrolling prompter's rules. Pure and immutable: no DOM, no clock. The route feeds it the time that passed and the scrollable
// height; it returns the next state. With "less motion" asked for, the text never scrolls by itself: buttons move it by a page.

/** Pixels per second at the base text size, slowest to fastest. */
export const SPEEDS = Object.freeze([20, 32, 46, 64, 90, 124]);
export const DEFAULT_SPEED = 2;
/** The longest time one frame may move the text: a hidden tab that wakes up does not make it jump. */
export const MAX_DT_MS = 100;
const PAGE = 0.8; // a page button moves 80% of the visible height, so the last line stays in view

const make = (s) => Object.freeze({ running: false, pos: 0, speed: DEFAULT_SPEED, mirror: false, atEnd: false, reduced: false, ...s });
const clampSpeed = (n) => Math.max(0, Math.min(SPEEDS.length - 1, n));
const atEndOf = (pos, max) => pos >= max;

export const prompterStart = ({ reduced = false } = {}) => make({ reduced: reduced === true });

/** Start or pause. At the end, Start begins again from the top. With less motion asked for, Start does nothing. */
export function toggle(s) {
  if (s.reduced) return s;
  if (s.running) return make({ ...s, running: false });
  return make({ ...s, running: true, ...(s.atEnd ? { pos: 0, atEnd: false } : {}) });
}

export const faster = (s) => make({ ...s, speed: clampSpeed(s.speed + 1) });
export const slower = (s) => make({ ...s, speed: clampSpeed(s.speed - 1) });
export const toggleMirror = (s) => make({ ...s, mirror: !s.mirror });
export const restart = (s) => make({ ...s, pos: 0, atEnd: false, running: false });

/** The next state after `dtMs` of time, `max` = the most it can scroll (scroll height minus visible height). */
export function tick(s, dtMs, max) {
  if (!s.running || s.reduced) return s;
  const pos = Math.min(max, s.pos + (SPEEDS[s.speed] * Math.min(MAX_DT_MS, Math.max(0, dtMs))) / 1000);
  const atEnd = atEndOf(pos, max);
  return make({ ...s, pos, atEnd, running: atEnd ? false : s.running });
}

/** Move by a page (dir 1 = down, -1 = up): the button for people who asked for less motion. */
export function pageBy(s, dir, { view, max }) {
  const pos = Math.max(0, Math.min(max, s.pos + dir * view * PAGE));
  return make({ ...s, pos, atEnd: atEndOf(pos, max), running: false });
}

/** He scrolled by hand (wheel, touch, scroll bar): the position follows. */
export function scrollTo(s, pos, max) {
  const next = Math.max(0, Math.min(max, pos));
  return make({ ...s, pos: next, atEnd: atEndOf(next, max) });
}
