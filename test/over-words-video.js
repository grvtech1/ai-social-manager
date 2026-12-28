// Made-up clips for "Show something real over the words", and the reader that finds a frame's number again where the clip
// stands in the finished video. Every frame of a clip carries its own number (the bands of insert-trace-fixture.js).
import fs from 'node:fs';
import path from 'node:path';
import { boxAbove, seamFor } from '../public/v5/features/edit/over.shape.js';
import { ffmpeg, locateFfmpeg, runBinary } from '../src/media/ffmpeg.js';
import { BITS, CODE_X0, FRAME_BYTES, H, SLOT, W, takeFile } from './insert-trace-fixture.js';

/** The sound of every made-up clip, in Hz: no finished video may hold it. */
export const TONE = 1500;

/** A 9:16 clip whose frame n carries the number `offset` + n, with a loud tone of its own. */
export async function numberedClip(dir, name, { seconds, offset }) {
  const silent = await takeFile(dir, `${name}-silent`, { words: [{ start: 0, end: 0 }], seconds, offset, windows: [] });
  const file = path.join(dir, `${name}.mp4`);
  await ffmpeg(['-i', silent, '-f', 'lavfi', '-i', `sine=frequency=${TONE}:duration=${seconds},volume=8`, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', file]);
  fs.rmSync(silent);
  return file;
}

/** The whole picture, in px of 1080x1920. */
export const WHOLE = Object.freeze({ x: 0, y: 0, w: 1080, h: 1920 });

/** Where a 9:16 clip lies above him and his own picture under it, when the clip has come in as far as `e` (0 to 1): over.shape.js seamFor. */
export function halvesAt(half, e = 1) {
  const size = { iw: 1080, ih: 1920 };
  const { seam, up, y } = seamFor(half, size);
  const box = boxAbove(size, up);
  const w = (box.h * 9) / 16;
  return { upper: { x: (1080 - w) / 2, y: box.y + seam * (e - 1), w, h: box.h }, lower: { ...WHOLE, y: y * e } };
}

/**
 * The number that stands in frame k of a video decoded to 180x320 (insert-trace-fixture decode), in a 9:16 picture that lies
 * in `place`; -1 when none can be read there. `rows`: where to read, as shares of that picture's height.
 */
export function numberIn(buf, k, place = WHOLE, rows = [0.55, 0.64]) {
  const px = (v) => (v * W) / 1080;
  const grey = (slot) => {
    const middle = px(place.x + ((CODE_X0 + (slot + 0.5) * SLOT) / W) * place.w);
    const reach = Math.max(0.5, px((SLOT / W) * place.w) / 4);
    let sum = 0;
    let n = 0;
    for (let y = Math.ceil(px(place.y + rows[0] * place.h)); y < Math.floor(px(place.y + rows[1] * place.h)); y += 1) {
      for (let x = Math.round(middle - reach); x < Math.max(Math.round(middle + reach), Math.round(middle - reach) + 1); x += 1) {
        const o = k * FRAME_BYTES + (y * W + x) * 3;
        sum += 0.299 * buf[o] + 0.587 * buf[o + 1] + 0.114 * buf[o + 2];
        n += 1;
      }
    }
    return sum / n;
  };
  const [white, black] = [grey(0), grey(1)];
  if (white - black < 90) return -1;
  const bits = Array.from({ length: BITS + 1 }, (_, i) => (grey(2 + i) > (white + black) / 2 ? 1 : 0));
  const value = bits.slice(0, BITS).reduce((sum, bit, i) => sum + bit * 2 ** i, 0);
  return bits.slice(0, BITS).reduce((a, b) => a + b, 0) % 2 === bits[BITS] ? value : -1;
}

/** The mean colour of a box (px of 1080x1920) in frame k of a decoded video. */
export function colourIn(buf, k, { x, y, w, h }) {
  const [x0, x1, y0, y1] = [x, x + w, y, y + h].map((v) => Math.round((v * W) / 1080));
  const sum = [0, 0, 0];
  for (let row = Math.max(0, y0); row < Math.min(H, y1); row += 1) {
    for (let col = Math.max(0, x0); col < Math.min(W, x1); col += 1) {
      const o = k * FRAME_BYTES + (row * W + col) * 3;
      for (const c of [0, 1, 2]) sum[c] += buf[o + c];
    }
  }
  return sum.map((v) => Math.round(v / ((x1 - x0) * (y1 - y0))));
}

/** How loud a band round `hz` is in the sound of a video between two seconds, in dB. */
export async function loudness(file, hz, [from, to]) {
  const { stderr } = await runBinary(locateFfmpeg().ffmpeg, ['-hide_banner', '-ss', String(from), '-t', String(to - from), '-i', file, '-vn', '-af', `bandpass=f=${hz}:width_type=h:w=60,volumedetect`, '-f', 'null', '-'], { timeoutMs: 120_000 });
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr)?.[1] ?? Number.NaN);
}
