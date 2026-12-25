// Where you are in the picture, read from your cut-out (the matte): the top of your head, your
// neck (the narrowest row between head and shoulders) and your face centre between them. Used to
// frame your face (instead of a guessed face height), to keep pop-ups above your head, and to
// tuck the opening title just behind it.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';

const GRID_W = 96;
const SOLID = 128; // matte value (0–255) counted as you
// Single source of truth for the sampling rate: the fps= filter and the per-frame
// timestamp calculation both derive from this constant so they can never drift apart.
export const SAMPLE_FPS = 2;
const MIN_ROW = 0.03; // a row with less than 3 % of you is above your head
const FACE_FROM_TOP = 0.58; // the face centre (nose) sits ~58 % of the way from head top to neck
const NARROWED = 0.9; // past the widest part of the head once a row is 10 % narrower
const SHOULDERS = 1.25; // and at the shoulders once a row is 25 % wider than the narrowest since

/** Head top, neck and face centre (0–1 of the height) of one frame given as row coverages. */
export function frameShape(rows) {
  const n = rows.length;
  const top = rows.findIndex((c, i) => c >= MIN_ROW && (rows[i + 1] ?? 0) >= MIN_ROW && (rows[i + 2] ?? 0) >= MIN_ROW);
  if (top < 0 || top > n * 0.7) return null;
  // Walking down: the head widens to its widest (ears, glasses), narrows to the neck, then the
  // shoulders widen again. The neck is the narrowest row once the rows have clearly narrowed from
  // the head's widest and before they clearly widen again. (A close selfie's head fills half the
  // frame and its shoulders widen slowly, so simpler rules land on the crown or the eyes.)
  let peak = top;
  let neck = -1;
  let shoulders = false;
  for (let i = top + 1; i < n; i += 1) {
    // The bottom of a cut-out is not a neck. A cropped torso or an uncertain matte can
    // end without showing any anatomy; do not turn empty rows into a measurement.
    if (rows[i] < MIN_ROW) break;
    if (neck < 0) {
      if (rows[i] > rows[peak]) peak = i;
      else if (rows[i] <= rows[peak] * NARROWED) neck = i;
    } else if (rows[i] < rows[neck]) {
      neck = i;
    } else if (rows[i] >= rows[neck] * SHOULDERS) {
      shoulders = true;
      break;
    }
  }
  if (neck <= top || !shoulders) return null;
  const neckY = neck;
  return { headTop: top / n, neck: neckY / n, faceY: (top + (neckY - top) * FACE_FROM_TOP) / n };
}

/** The outermost solid columns (0–1 of the width) of rows from..to (not including to) of one matte frame, or null. */
export function headSpan(data, offset, w, from, to) {
  let left = w;
  let right = 0;
  for (let y = from; y < to; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (data[offset + y * w + x] < SOLID) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
    }
  }
  return right > left ? { left: left / w, right: right / w } : null;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/**
 * The widest face band (highest headTop / lowest neck) of per-frame samples whose timestamp
 * falls inside [start, end). When no sample lands in that window, falls back to the nearest.
 * Returns { faceTop, faceBottom } in output pixels (0..height-1), or null when samples is
 * empty/falsy. margin (default 20 px) widens each edge to account for small movements.
 * 29 Oct 2026: per-cue face extent for caption placement when faceTrack is on.
 */
export function faceExtentForCue(samples, start, end, height, margin = 20) {
  if (!samples?.length) return null;
  const inside = samples.filter((s) => s.t >= start && s.t < end);
  const use = inside.length
    ? inside
    : [samples.reduce((best, s) => Math.abs(s.t - (start + end) / 2) < Math.abs(best.t - (start + end) / 2) ? s : best, samples[0])];
  const minHeadTop = Math.min(...use.map((s) => s.headTop));
  const maxNeck = Math.max(...use.map((s) => s.neck));
  return {
    faceTop: Math.max(0, Math.round(minHeadTop * height) - margin),
    faceBottom: Math.min(height - 1, Math.round(maxNeck * height) + margin),
  };
}

/**
 * Your shape in a matte video, from frames sampled over its first `seconds`: { headTop, neck,
 * faceY } as fractions of the height (medians, so a hand or a turn does not move it), or null
 * when too few frames show a person. `faceX` is the middle of your head and `head` the box it
 * stayed in over those frames (fractions of the width and height). Also returns `samples`: all valid per-frame shapes with
 * their timestamp `t` (seconds), for per-cue face extent when faceTrack is on.
 */
export async function silhouette(matteFile, { dir, seconds = 10 } = {}) {
  const v = (await probe(matteFile)).streams.find((s) => s.codec_type === 'video');
  if (!v?.width || !v?.height) return null;
  const h = Math.max(2, Math.round((GRID_W * v.height) / v.width / 2) * 2);
  const raw = path.join(dir, `silhouette_${process.pid}_${Date.now()}.gray`);
  try {
    await ffmpeg(['-v', 'error', '-t', String(seconds), '-i', matteFile, '-an', '-vf', `fps=${SAMPLE_FPS},scale=${GRID_W}:${h}:flags=area,format=gray`, '-f', 'rawvideo', raw], { timeoutMs: 2 * 60_000 });
    const data = fs.readFileSync(raw);
    const size = GRID_W * h;
    const shapes = [];
    // 29 Oct 2026: also collect per-sample shapes with timestamps for faceExtentForCue
    const samples = [];
    for (let f = 0; f + size <= data.length; f += size) {
      const frameIdx = f / size;
      const t = frameIdx / SAMPLE_FPS; // derived from SAMPLE_FPS to stay consistent with the filter
      const rows = Array.from({ length: h }, (_, y) => {
        let on = 0;
        for (let x = 0; x < GRID_W; x += 1) if (data[f + y * GRID_W + x] >= SOLID) on += 1;
        return on / GRID_W;
      });
      const shape = frameShape(rows);
      if (shape) {
        const span = headSpan(data, f, GRID_W, Math.round(shape.headTop * h), Math.round(shape.neck * h));
        shapes.push({ ...shape, ...span });
        samples.push({ t, headTop: shape.headTop, neck: shape.neck, faceY: shape.faceY });
      }
    }
    if (shapes.length < 2) return null;
    const round = (x) => Math.round(x * 1000) / 1000;
    const head = {
      left: round(Math.min(...shapes.map((s) => s.left))),
      right: round(Math.max(...shapes.map((s) => s.right))),
      top: round(Math.min(...shapes.map((s) => s.headTop))),
      bottom: round(Math.max(...shapes.map((s) => s.neck))),
    };
    const faceX = round(median(shapes.map((s) => (s.left + s.right) / 2)));
    return { headTop: round(median(shapes.map((s) => s.headTop))), neck: round(median(shapes.map((s) => s.neck))), faceY: round(median(shapes.map((s) => s.faceY))), faceX, head, frames: shapes.length, samples };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}
