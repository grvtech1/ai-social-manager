// Editor 2c, "Preview this section": a few seconds of the joined clip (src/edit/plan.js), picked by output time and
// snapped to whole lines, and the plan cut down to them. The first and last parts are trimmed to exact frames (a
// join honours `frames`, so the window lasts exactly its frames); the words, lines, point starts and picture cuts move
// onto the window's own clock. Pure: the plan in, the window's plan out; nothing given is changed.
import { invalid } from '../core/errors.js';
import { FPS } from './cut.js';

export const WINDOW = Object.freeze({ min: 5, max: 10, lead: 0.2 });
const EPS = 1e-6;
const r3 = (x) => Math.round(x * 1000) / 1000;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const framesOf = (segments) => segments.reduce((t, s) => t + s.frames, 0);

/** Where line k's window edge may start: a little before its first word, never before the middle of the pause. */
function startEdge(lines, k) {
  const l = lines[k];
  const floor = k ? (lines[k - 1].end + l.start) / 2 : 0;
  return Math.max(floor, l.start - WINDOW.lead, 0);
}

/** Where line k's window edge may end: a little after its last word, never past the middle of the next pause. */
function endEdge(lines, k, total) {
  const l = lines[k];
  const ceil = k < lines.length - 1 ? (l.end + lines[k + 1].start) / 2 : total;
  return Math.min(ceil, l.end + WINDOW.lead, total);
}

/** The first and last line of the window: forward from the hinted line, back only when the clip ran out of lines. */
function lineSpan(lines, from, length, total) {
  let a = lines.findIndex((l) => l.end > from);
  if (a < 0) a = lines.length - 1;
  let b = a;
  while (b + 1 < lines.length && endEdge(lines, b + 1, total) - startEdge(lines, a) <= length + EPS) b += 1;
  if (b === lines.length - 1) {
    while (a > 0 && endEdge(lines, b, total) - startEdge(lines, a - 1) <= length + EPS) a -= 1;
  }
  return [a, b];
}

/**
 * The window from an output-time hint (s): { f0, f1 } (output frames, f1 exclusive), { start, end, seconds } and the
 * whole lines in it. `length` is held to 5-10 s; one line longer than that is still taken whole.
 */
export function windowOf(edit, from, length = 8) {
  if (!Number.isFinite(from) || from < 0) throw invalid('Choose where the section starts: a time in seconds, 0 or more');
  const lines = edit.lines ?? [];
  if (!lines.length) throw invalid('This clip has no line to preview yet');
  const total = framesOf(edit.segments ?? []);
  const seconds = total / FPS;
  const want = clamp(Number.isFinite(length) ? length : WINDOW.max, WINDOW.min, WINDOW.max);
  const [a, b] = lineSpan(lines, from, want, seconds);
  const f0 = clamp(Math.round(startEdge(lines, a) * FPS), 0, Math.max(0, total - 1));
  const f1 = clamp(Math.round(endEdge(lines, b, seconds) * FPS), f0 + 1, Math.max(f0 + 1, total));
  return { f0, f1, start: r3(f0 / FPS), end: r3(f1 / FPS), seconds: r3((f1 - f0) / FPS), lineIds: lines.slice(a, b + 1).map((l) => l.id) };
}

/** One part cut to output frames [head, frames - tail): its source frames moved by the same time at its pace. */
function trimmed(s, head, tail, speed) {
  if (!head && !tail) return s;
  const frames = s.frames - head - tail;
  const f0 = s.f0 + (speed === 1 ? head : Math.round(head * speed));
  const f1 = tail ? Math.min(s.f1, f0 + Math.max(1, speed === 1 ? frames : Math.round(frames * speed))) : s.f1;
  return { ...s, in: f0 / FPS, out: f1 / FPS, f0, f1, frames };
}

/** The parts of the plan inside output frames [f0, f1), the first and last trimmed to exact frames. */
export function sliceSegments(segments, f0, f1, speed = 1) {
  const out = [];
  let at = 0;
  for (const s of segments) {
    const a = at;
    const b = at + s.frames;
    at = b;
    if (b <= f0 || a >= f1) continue;
    out.push(trimmed(s, Math.max(0, f0 - a), Math.max(0, b - f1), speed));
  }
  return out;
}

/** Times (s) inside [t0, t1) moved onto the window's clock. */
const inside = (t, t0, t1) => t >= t0 - EPS && t < t1 - EPS;

/**
 * The plan cut down to window { f0, f1 }: { segments, words, lines, markers, cuts, seconds, speed } on the window's
 * clock (0 = the window's first frame). A window over the whole clip gives the whole plan.
 */
export function sliceEdit(edit, win) {
  const t0 = win.f0 / FPS;
  const t1 = win.f1 / FPS;
  const speed = edit.speed ?? 1;
  const segments = sliceSegments(edit.segments, win.f0, win.f1, speed);
  const shift = (x) => ({ ...x, start: r3(x.start - t0), end: r3(Math.min(x.end, t1) - t0) });
  let frame = 0;
  const cuts = segments.slice(0, -1).map((s) => { frame += s.frames; return r3(frame / FPS); });
  return {
    segments,
    words: edit.words.filter((w) => inside(w.start, t0, t1)).map(shift),
    lines: edit.lines.filter((l) => inside(l.start, t0, t1)).map(shift),
    markers: (edit.markers ?? []).filter((m) => m > t0 + EPS && m < t1 - EPS).map((m) => r3(m - t0)),
    cuts,
    seconds: r3(framesOf(segments) / FPS),
    speed,
  };
}
