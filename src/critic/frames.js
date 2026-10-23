// The critic's look at the picture of a finished video, from one small grey decode of it:
//   - double exposure: one picture fading out while the next fades in over it (102 at 39.2 s: the "18 July"
//     timeline rose in over the still-visible Fox Business card). Its mark is a large area whose pixels all
//     change slowly and steadily one way over many frames; a camera move makes pixels flicker as text passes, a
//     slide or a cut changes them within a frame or two, and a card's own 0.18 s fade is too short;
//   - an empty frame on a cut: a near-uniform frame right after a cut, between busy ones (PLAYBOOK §20: a card
//     entering on the cut left one dark frame).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';

export const FPS = 30;
export const GREY = { w: 72, h: 128 };

/**
 * The small grey frames of `file` at 30 fps, back to back (w×h bytes each).
 * Pass `maxSeconds` to decode only the first N seconds (useful for motion checks on the opening).
 */
export async function greyFrames(file, { w = GREY.w, h = GREY.h, maxSeconds = null } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-critic-'));
  try {
    const raw = path.join(work, 'frames.gray');
    await ffmpeg(['-y', '-v', 'error', '-i', file, ...(maxSeconds != null ? ['-t', String(maxSeconds)] : []), '-an', '-vf', `fps=${FPS},scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', raw], { timeoutMs: 10 * 60_000 });
    return fs.readFileSync(raw);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * The maximum mean absolute difference between consecutive frames in the first `n` frames of
 * a grey-frame buffer at size `w`×`h` (bytes per frame = w×h). Returns 0 when fewer than 2
 * frames are available. Used by critic.first_frame_motion to detect a static opening.
 */
export function maxInterFrameDiff(d, { w = GREY.w, h = GREY.h, n = FPS } = {}) {
  const size = w * h;
  const count = Math.min(n, Math.floor(d.length / size));
  if (count < 2) return 0;
  let maxDiff = 0;
  for (let k = 1; k < count; k++) {
    let diff = 0;
    for (let i = 0; i < size; i++) diff += Math.abs(d[k * size + i] - d[(k - 1) * size + i]);
    const mad = diff / size;
    if (mad > maxDiff) maxDiff = mad;
  }
  return maxDiff;
}

function frameStats(d, size, k) {
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < size; i += 1) {
    const v = d[k * size + i];
    s += v;
    s2 += v * v;
  }
  const mean = s / size;
  return { mean, std: Math.sqrt(Math.max(0, s2 / size - mean * mean)) };
}

/**
 * The share of the frame (0–1) fading at frame k: pixels that, over the `half`·2 frames around k, change by at
 * least `minChange` grey levels, one way (steps the other way at most `against` levels), and slowly: from 10 % to
 * 90 % of the change takes at least `minFrames` frames.
 */
function fadingShare(d, size, k, { half, minChange, against, minFrames }) {
  const a = k - half;
  const b = k + half;
  let fading = 0;
  for (let i = 0; i < size; i += 1) {
    const total = d[b * size + i] - d[a * size + i];
    const mag = Math.abs(total);
    if (mag < minChange) continue;
    const sign = Math.sign(total);
    let ok = true;
    let t10 = -1;
    let t90 = -1;
    for (let j = a + 1; j <= b; j += 1) {
      const step = (d[j * size + i] - d[(j - 1) * size + i]) * sign;
      if (step < -against) {
        ok = false;
        break;
      }
      const done = (d[j * size + i] - d[a * size + i]) * sign;
      if (t10 < 0 && done >= 0.1 * mag) t10 = j;
      if (t90 < 0 && done >= 0.9 * mag) t90 = j;
    }
    if (ok && t10 >= 0 && t90 - t10 >= minFrames) fading += 1;
  }
  return fading / size;
}

/**
 * Double exposures: [{ start, end }] in seconds, stretches where at least `minShare` of the frame is fading
 * (fadingShare) for `minRunFrames` frames or more.
 */
export function doubleExposures(d, { w = GREY.w, h = GREY.h, fps = FPS, half = 5, minChange = 40, against = 3, minFrames = 5, minShare = 0.06, minRunFrames = 3 } = {}) {
  const size = w * h;
  const count = Math.floor(d.length / size);
  const opts = { half, minChange, against, minFrames };
  // Only frames where the picture is changing at all are measured (a still or a talking head is skipped fast).
  const moving = (k) => {
    let s = 0;
    for (let i = 0; i < size; i += 64) s += Math.abs(d[(k + 1) * size + i] - d[(k - 1) * size + i]);
    return s / Math.ceil(size / 64) >= 1.5;
  };
  const found = [];
  let start = -1;
  for (let k = half; k <= count - half; k += 1) {
    const on = k < count - half && moving(k) && fadingShare(d, size, k, opts) >= minShare;
    if (on && start < 0) start = k;
    if (!on && start >= 0) {
      if (k - start >= minRunFrames) found.push({ start: round3((start - half) / fps), end: round3((k - 1 + half) / fps) });
      start = -1;
    }
  }
  // Overlapping stretches (one fade seen from neighbouring frames) are one.
  return found.reduce((out, f) => (out.length && f.start <= out.at(-1).end ? [...out.slice(0, -1), { start: out.at(-1).start, end: Math.max(out.at(-1).end, f.end) }] : [...out, f]), []);
}

/** Frames that change all at once from the one before (a cut), as frame numbers: for a video whose cuts are not known. */
export function detectCuts(d, { w = GREY.w, h = GREY.h, jump = 18, calm = 8 } = {}) {
  const size = w * h;
  const count = Math.floor(d.length / size);
  const mad = (i, j) => {
    let s = 0;
    for (let x = 0; x < size; x += 1) s += Math.abs(d[i * size + x] - d[j * size + x]);
    return s / size;
  };
  const cuts = [];
  for (let k = 2; k < count - 1; k += 1) {
    if (mad(k - 1, k) > jump && mad(k - 2, k - 1) < calm) cuts.push(k);
  }
  return cuts;
}

/**
 * Empty frames on cuts: [{ t }] where the first or second frame after a cut (times in seconds) is near-uniform
 * (std under `emptyStd`) while the frame before the cut is busy (std over `busyStd`).
 */
export function emptyFramesOnCuts(d, times, { w = GREY.w, h = GREY.h, fps = FPS, emptyStd = 4, busyStd = 12 } = {}) {
  const size = w * h;
  const count = Math.floor(d.length / size);
  const out = new Map();
  for (const t of times) {
    const c = Math.round(t * fps);
    if (c < 1 || c >= count) continue;
    if (frameStats(d, size, c - 1).std <= busyStd) continue;
    for (const k of [c, c + 1]) {
      if (k < count && frameStats(d, size, k).std < emptyStd && !out.has(k)) out.set(k, { t: round3(k / fps) });
    }
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

const round3 = (x) => Math.round(x * 1000) / 1000;
