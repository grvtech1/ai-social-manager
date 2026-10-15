// A stray frame at a cut — one frame of another shot, or of black, between two that belong
// together — is easy to miss and looks broken on a phone. Every cut of the finished video (the jump
// cuts and the joins of his takes) is checked frame by frame, from one small grey decode of it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../media/ffmpeg.js';

const W = 32;
const H = 56;
const FPS = 30;
// Mean grey difference (0–255) between two tiny frames that makes them different pictures.
const FLASH = 18;
// A frame darker than this on average is black.
const BLACK = 20;

/** The tiny grey frames of `file` at 30 fps, back to back (W×H bytes each). */
async function greyFrames(file) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cuts-'));
  try {
    const raw = path.join(work, 'frames.gray');
    await ffmpeg(['-y', '-v', 'error', '-i', file, '-an', '-vf', `fps=${FPS},scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', raw], { timeoutMs: 10 * 60_000 });
    return fs.readFileSync(raw);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const SIZE = W * H;
const mad = (d, i, j) => {
  let s = 0;
  for (let k = 0; k < SIZE; k += 1) s += Math.abs(d[i * SIZE + k] - d[j * SIZE + k]);
  return s / SIZE;
};
const mean = (d, i) => {
  let s = 0;
  for (let k = 0; k < SIZE; k += 1) s += d[i * SIZE + k];
  return s / SIZE;
};

/**
 * Stray frames at the cuts: [{ t, kind: 'flash' | 'black' }] — a frame unlike both its neighbours
 * while they are alike, or a black frame between two that are not, at a cut or a frame either side
 * of it. frames: greyFrames() output; times: the cuts in seconds.
 */
export function strayFrames(frames, times, { fps = FPS } = {}) {
  const count = Math.floor(frames.length / SIZE);
  const found = new Map();
  for (const t of times) {
    const n = Math.round(t * fps);
    for (const k of [n - 1, n, n + 1]) {
      if (k < 1 || k > count - 2 || found.has(k)) continue;
      const [a, b, c] = [mad(frames, k - 1, k), mad(frames, k, k + 1), mad(frames, k - 1, k + 1)];
      if (mean(frames, k) < BLACK && mean(frames, k - 1) >= BLACK + 10 && mean(frames, k + 1) >= BLACK + 10) found.set(k, 'black');
      else if (a > FLASH && b > FLASH && c < FLASH / 2) found.set(k, 'flash');
    }
  }
  return [...found].sort((x, y) => x[0] - y[0]).map(([k, kind]) => ({ t: Math.round((k / fps) * 1000) / 1000, kind }));
}

/** strayFrames() of a video file at `times`. */
export async function strayFramesIn(file, times) {
  if (!times.length) return [];
  return strayFrames(await greyFrames(file), times);
}
