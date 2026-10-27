// Where you are in the picture, read from your cut-out (the matte): the top of your head, your
// neck (the narrowest row between head and shoulders) and your face centre between them. Used to
// frame your face (instead of a guessed face height), to keep pop-ups above your head, and to
// tuck the opening title just behind it.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';

const GRID_W = 96;
const SOLID = 128; // matte value (0–255) counted as you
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

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/**
 * Your shape in a matte video, from frames sampled over its first `seconds`: { headTop, neck,
 * faceY } as fractions of the height (medians, so a hand or a turn does not move it), or null
 * when too few frames show a person.
 */
export async function silhouette(matteFile, { dir, seconds = 10 } = {}) {
  const v = (await probe(matteFile)).streams.find((s) => s.codec_type === 'video');
  if (!v?.width || !v?.height) return null;
  const h = Math.max(2, Math.round((GRID_W * v.height) / v.width / 2) * 2);
  const raw = path.join(dir, `silhouette_${process.pid}_${Date.now()}.gray`);
  try {
    await ffmpeg(['-v', 'error', '-t', String(seconds), '-i', matteFile, '-an', '-vf', `fps=2,scale=${GRID_W}:${h}:flags=area,format=gray`, '-f', 'rawvideo', raw], { timeoutMs: 2 * 60_000 });
    const data = fs.readFileSync(raw);
    const size = GRID_W * h;
    const shapes = [];
    for (let f = 0; f + size <= data.length; f += size) {
      const rows = Array.from({ length: h }, (_, y) => {
        let on = 0;
        for (let x = 0; x < GRID_W; x += 1) if (data[f + y * GRID_W + x] >= SOLID) on += 1;
        return on / GRID_W;
      });
      const shape = frameShape(rows);
      if (shape) shapes.push(shape);
    }
    if (shapes.length < 2) return null;
    const round = (x) => Math.round(x * 1000) / 1000;
    return { headTop: round(median(shapes.map((s) => s.headTop))), neck: round(median(shapes.map((s) => s.neck))), faceY: round(median(shapes.map((s) => s.faceY))), frames: shapes.length };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}
