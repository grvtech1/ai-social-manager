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

/** A window shorter than the minimum takes the next line, else the one before, while it stays within the maximum. */
function atLeastMin(lines, [a, b], total) {
  const span = (x, y) => endEdge(lines, y, total) - startEdge(lines, x);
  let [x, y] = [a, b];
  while (span(x, y) < WINDOW.min - EPS) {
    if (y + 1 < lines.length && span(x, y + 1) <= WINDOW.max + EPS) y += 1;
    else if (x > 0 && span(x - 1, y) <= WINDOW.max + EPS) x -= 1;
    else break;
  }
  return [x, y];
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
  return atLeastMin(lines, [a, b], total);
}

/**
 * What he chose, as the { from, length } of windowOf: the sentence `line` (its id); when it is not in the video the next one that is, in the order of the plan
 * (`planned`: its ids), after all of them the last. `until` { takeId, word }: the last of the words he chose, which the window reaches when 10 s are enough.
 */
export function chosenWindow(edit, planned, { line, until = null, length = 8 }) {
  const inVideo = new Map((edit.lines ?? []).map((l) => [l.id, l]));
  const at = inVideo.get(planned.slice(Math.max(0, planned.indexOf(line))).find((id) => inVideo.has(id))) ?? edit.lines?.at(-1);
  if (!at) return { from: 0, length };
  const last = until && edit.places.find((p) => p.takeId === until.takeId && p.word === until.word);
  return { from: (at.start + at.end) / 2, length: last ? clamp(last.end - at.start + 0.5, WINDOW.min, WINDOW.max) : length };
}

/** The window's first frame: at or before its first word; past the line before's last word when a frame allows. */
function startFrame(lines, k) {
  const f = Math.floor(startEdge(lines, k) * FPS + EPS);
  if (!k) return f;
  const prevEnd = Math.ceil(lines[k - 1].end * FPS - EPS);
  return f >= prevEnd ? f : Math.min(prevEnd, Math.floor(lines[k].start * FPS + EPS));
}

/** The window's end frame (exclusive): at or after its last word; before the next line's first word when a frame allows. */
function endFrame(lines, k, total) {
  const f = Math.ceil(endEdge(lines, k, total) * FPS - EPS);
  if (k === lines.length - 1) return f;
  const nextStart = Math.floor(lines[k + 1].start * FPS + EPS);
  return f <= nextStart ? f : Math.max(nextStart, Math.ceil(lines[k].end * FPS - EPS));
}

/**
 * The window from an output-time hint (s): { f0, f1 } (output frames, f1 exclusive), { start, end, seconds } and the
 * whole lines in it. `length` is held to 5-10 s; a shorter window takes a neighbouring line when it stays within 10 s.
 * One line longer than 10 s is still taken whole (cut inside, its captions could no longer be matched to its words).
 */
export function windowOf(edit, from, length = 8) {
  if (!Number.isFinite(from) || from < 0) throw invalid('Choose where the section starts: a time in seconds, 0 or more');
  const lines = edit.lines ?? [];
  if (!lines.length) throw invalid('This clip has no line to preview yet');
  const total = framesOf(edit.segments ?? []);
  const seconds = total / FPS;
  const want = clamp(Number.isFinite(length) ? length : WINDOW.max, WINDOW.min, WINDOW.max);
  const [a, b] = lineSpan(lines, from, want, seconds);
  const f0 = clamp(startFrame(lines, a), 0, Math.max(0, total - 1));
  const f1 = clamp(endFrame(lines, b, seconds), f0 + 1, Math.max(f0 + 1, total));
  return { f0, f1, start: r3(f0 / FPS), end: r3(f1 / FPS), seconds: r3((f1 - f0) / FPS), lineIds: lines.slice(a, b + 1).map((l) => l.id) };
}

/** One part cut to output frames [head, frames - tail): its source frames moved by the same time at its own speed, else the pace. */
function trimmed(s, head, tail, pace) {
  if (!head && !tail) return s;
  const speed = s.speed ?? pace;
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
 * The plan cut down to window { f0, f1, lineIds? }: { segments, words, lines, markers, cuts, seconds, speed } on the
 * window's clock (0 = the window's first frame). Its lines are `lineIds` (windowOf's), else those starting inside it;
 * a word is in it when its middle is (a sliver of the next line's first word in the last frame is not). A window over
 * the whole clip gives the whole plan.
 */
export function sliceEdit(edit, win) {
  const t0 = win.f0 / FPS;
  const t1 = win.f1 / FPS;
  const speed = edit.speed ?? 1;
  const segments = sliceSegments(edit.segments, win.f0, win.f1, speed);
  const shift = (x) => ({ ...x, start: r3(Math.max(x.start, t0) - t0), end: r3(Math.min(x.end, t1) - t0) });
  // Where the picture cuts: where each part starts, except a part that only changes speed (a speed seam).
  let frame = 0;
  const cuts = segments.flatMap((s, k) => { const at = frame; frame += s.frames; return k && !s.speedSeam ? [r3(at / FPS)] : []; });
  const lineIn = Array.isArray(win.lineIds) ? (l) => win.lineIds.includes(l.id) : (l) => inside(l.start, t0, t1);
  return {
    segments,
    words: edit.words.filter((w) => inside((w.start + w.end) / 2, t0, t1)).map(shift),
    lines: edit.lines.filter(lineIn).map(shift),
    markers: (edit.markers ?? []).filter((m) => m > t0 + EPS && m < t1 - EPS).map((m) => r3(m - t0)),
    cuts,
    seconds: r3(framesOf(segments) / FPS),
    speed,
  };
}
