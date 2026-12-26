// A take's face through the take (AI Edit plan, stages 3–4), measured on this PC by the MediaPipe
// Python the covers already use (scripts/creator/look/take_scan.py): where his eyes look, whether
// they are open, how sharp his face is, where it sits in the frame. The take chooser uses it for
// the picture part of an attempt's score and for how far a cut between two takes jumps; the
// test-take check for "eyes on the lens". It never leaves this PC and is never shown to an AI (his
// choice of 15 Oct: the AI reads transcripts only). Without that Python it is simply left out.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locateFfmpeg, runBinary } from './ffmpeg.js';
import { localTools } from '../core/local-tools.js';
import { AppError } from '../core/errors.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, '..', '..', 'scripts', 'creator', 'look', 'take_scan.py');
// The scan's columns.
const COL = Object.freeze({ t: 0, gaze: 1, down: 2, open: 3, sharp: 4, cx: 5, cy: 6, h: 7, alone: 8 });
// Eyes on the lens: the gaze measure under this (0 = straight into it; the covers' scale).
export const GAZE_ON = 0.16;
// Eyes shut: the lid gap per eye width under this (a blink, or eyes closed).
export const EYES_SHUT = 0.12;
// A long take is scanned more sparsely (its scan stays small enough to keep with it).
const LONG_TAKE = 360;

/** The Python with MediaPipe named on this PC (data/local-tools.json), or null. */
export function facePython() {
  const exe = localTools().pythonExe;
  return exe && fs.existsSync(exe) ? exe : null;
}

/**
 * A take's face scan { fps, rows: [[t, gaze, down, open, sharp, cx, cy, h, alone]] }, or null when
 * this PC has no Python with MediaPipe. `seconds`: the take's length (a long one is scanned at 1 fps);
 * `maxSeconds`: read at most that much (a file's header can claim any length); `timeoutMs`: the
 * longest the scan may run. `run(args)`: for the tests.
 */
export async function scanTakeFace(file, { seconds = null, maxSeconds = null, timeoutMs = 20 * 60_000, run = null, rate = null } = {}) {
  const python = run ? null : facePython();
  if (!run && !python) return null;
  const { ffmpeg, ffprobe } = locateFfmpeg();
  const fps = rate ?? (seconds && seconds > LONG_TAKE ? 1 : 2);
  const args = [SCRIPT, file, '--fps', String(fps), ...(maxSeconds > 0 ? ['--max-seconds', String(Math.ceil(maxSeconds))] : []), '--ffmpeg', ffmpeg, '--ffprobe', ffprobe];
  const { stdout } = await (run ? run(args) : runBinary(python, ['-I', ...args], { timeoutMs }));
  const last = String(stdout).trim().split('\n').at(-1) ?? '';
  let out;
  try {
    out = JSON.parse(last);
  } catch {
    throw new AppError('face_scan_failed', `The face scan gave no result: ${last.slice(0, 160) || 'no output'}`, { hint: 'Check that the Python named as pythonExe in data\\local-tools.json has mediapipe and opencv-python.' });
  }
  const rows = (Array.isArray(out?.rows) ? out.rows : []).filter((r) => Array.isArray(r) && r.length === 9 && r.every(Number.isFinite));
  return { fps: Number(out?.fps) || fps, rows };
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * The face over [start, end] of a take: { samples, onLens, shut, down, sharp, cy, h } — shares of
 * the samples with the eyes on the lens and shut, how far the eyes look down (the median; above
 * about 0.05 he reads below the lens), the sharpness against the take's sharpest moments (0–1),
 * and where the face sits — or null with fewer than 2 samples.
 */
export function faceOver(scan, start, end) {
  if (!scan?.rows?.length) return null;
  const rows = scan.rows.filter((r) => r[COL.t] >= start - 0.25 && r[COL.t] <= end + 0.25);
  if (rows.length < 2) return null;
  const best = scan.rows.map((r) => r[COL.sharp]).sort((a, b) => b - a)[Math.min(2, scan.rows.length - 1)] || 1;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return {
    samples: rows.length,
    onLens: r3(rows.filter((r) => r[COL.gaze] < GAZE_ON).length / rows.length),
    shut: r3(rows.filter((r) => r[COL.open] < EYES_SHUT).length / rows.length),
    down: r3(median(rows.map((r) => r[COL.down]))),
    sharp: r3(Math.min(1, median(rows.map((r) => r[COL.sharp])) / best)),
    cy: r3(median(rows.map((r) => r[COL.cy]))),
    h: r3(median(rows.map((r) => r[COL.h]))),
  };
}

/** The picture part of an attempt, 0–1: eyes on the lens most, then eyes open, then a sharp face. */
export const pictureOf = (f) => (f ? Math.round((0.6 * f.onLens + 0.25 * (1 - f.shut) + 0.15 * Math.min(1, f.sharp / 0.6)) * 1000) / 1000 : null);

/** Where a take's face sits, over the whole take: { cy, h } medians, or null. */
export function faceSpot(scan) {
  if (!scan?.rows?.length) return null;
  return { cy: median(scan.rows.map((r) => r[COL.cy])), h: median(scan.rows.map((r) => r[COL.h])) };
}

/**
 * How far a cut from one take's face to another's jumps, 0–1 (0 = the same place and size; a
 * tenth of the frame's height, or a quarter of the face's size, is a full jump), or null when unknown.
 */
export function faceJump(a, b) {
  if (!a || !b || !(a.h > 0) || !(b.h > 0)) return null;
  const pos = Math.abs(a.cy - b.cy) / 0.1;
  const size = Math.abs(a.h - b.h) / Math.max(a.h, b.h) / 0.25;
  return Math.round(Math.min(1, Math.max(pos, size)) * 1000) / 1000;
}
