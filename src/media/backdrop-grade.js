// Your own studio photo, brought to the light of the room you really sat in (15 Oct, the bookshelf
// video). The edge of a cut-out always keeps a trace of the wall behind you, so a photo much darker
// or of another colour than that wall draws a rim round you. Measured in a band around you (the
// wall the cut-out found there, over a few frames), the photo is made as bright as that wall where
// it meets you and moved most of the way to its colour, a little less saturated. Only the photo
// changes: your own pixels are never touched.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';

// Raise when the grade changes what a studio clip with your photo looks like (part of its cache key).
export const PHOTO_GRADE_VERSION = 'room-match-v1';
const GRID_W = 135; // the measuring grid (1/8 of a 1080-wide picture)
const SAMPLES = 7; // frames measured
const BAND = 0.1; // the band around you, as a share of the picture height (~200 px of 1920)
const SOLID = 200; // matte values counted as you
const WALL = 13; // and as the room
const MIN_BAND = 0.01; // less than 1 % of the picture in the band: nothing to match
const COLOUR_PULL = 0.7;
const DESATURATE = 0.9;
const GAIN = [0.5, 1.8];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Full-range BT.601 Y, Cb, Cr of an RGB triple (0–255). */
export function ycc([r, g, b]) {
  return [0.299 * r + 0.587 * g + 0.114 * b, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b];
}

/**
 * The grade that brings the photo to the wall: { gain } on brightness, and { cb, cr } added to the
 * colour after it is taken DESATURATE of the way from grey. `wall` and `photo` are mean Y, Cb, Cr
 * of the band around you.
 */
export function roomGrade({ wall, photo }) {
  const gain = clamp(wall[0] / Math.max(photo[0], 1), GAIN[0], GAIN[1]);
  const pull = (k) => (wall[k] - (128 + (photo[k] - 128) * DESATURATE)) * COLOUR_PULL;
  return { gain, cb: pull(1), cr: pull(2) };
}

/** A new RGB picture (packed rgb24) with the grade applied; the given one is not changed. */
export function applyGrade(rgb, { gain, cb, cr }) {
  const out = Buffer.alloc(rgb.length);
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const [y0, cb0, cr0] = ycc([rgb[i], rgb[i + 1], rgb[i + 2]]);
    const y = y0 * gain;
    const u = (cb0 - 128) * DESATURATE + cb;
    const v = (cr0 - 128) * DESATURATE + cr;
    out[i] = clamp(Math.round(y + 1.402 * v), 0, 255);
    out[i + 1] = clamp(Math.round(y - 0.344136 * u - 0.714136 * v), 0, 255);
    out[i + 2] = clamp(Math.round(y + 1.772 * u), 0, 255);
  }
  return out;
}

/** Where the rows and columns within `r` cells of a marked cell are (a square around each). */
function grow(mask, w, h, r) {
  const across = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    let count = 0;
    for (let x = 0; x < Math.min(w, r); x += 1) count += mask[y * w + x];
    for (let x = 0; x < w; x += 1) {
      if (x + r < w) count += mask[y * w + x + r];
      if (x - r - 1 >= 0) count -= mask[y * w + x - r - 1];
      across[y * w + x] = count > 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x += 1) {
    let count = 0;
    for (let y = 0; y < Math.min(h, r); y += 1) count += across[y * w + x];
    for (let y = 0; y < h; y += 1) {
      if (y + r < h) count += across[(y + r) * w + x];
      if (y - r - 1 >= 0) count -= across[(y - r - 1) * w + x];
      out[y * w + x] = count > 0 ? 1 : 0;
    }
  }
  return out;
}

let rawSeq = 0;
/** One frame of `file` (at `at` seconds) through `vf`, as raw bytes. */
async function rawFrame(file, vf, { dir, at = 0 }) {
  rawSeq += 1;
  const raw = path.join(dir, `grade_${process.pid}_${rawSeq}.raw`);
  try {
    await ffmpeg(['-v', 'error', ...(at > 0 ? ['-ss', at.toFixed(3)] : []), '-i', file, '-an', '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', raw], { timeoutMs: 2 * 60_000 });
    return fs.readFileSync(raw);
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

/**
 * The wall around you in the clip: { wall: mean [Y, Cb, Cr], band: the cells measured (grid w×h) },
 * or null when the cut-out shows too little room next to you. A few frames spread over the clip,
 * each read by seeking (a long recording is never decoded whole).
 */
export async function measureWall({ video, matte, W, H, dir }) {
  const w = GRID_W;
  const h = Math.max(2, Math.round((GRID_W * H) / W / 2) * 2);
  const seconds = Number((await probe(video)).format?.duration);
  const times = Number.isFinite(seconds) && seconds > 0 ? Array.from({ length: SAMPLES }, (_, k) => (seconds * (k + 0.5)) / SAMPLES) : [0];
  const vf = (fmt) => `scale=${w}:${h}:flags=area,format=${fmt}`;
  const cells = w * h;
  const pic = Buffer.alloc(times.length * cells * 3);
  const mat = Buffer.alloc(times.length * cells);
  let n = 0;
  for (const at of times) {
    const [p, m] = await Promise.all([rawFrame(video, vf('rgb24'), { dir, at }), rawFrame(matte, vf('gray'), { dir, at })]);
    if (p.length < cells * 3 || m.length < cells) continue; // past the end of a shorter matte
    p.copy(pic, n * cells * 3, 0, cells * 3);
    m.copy(mat, n * cells, 0, cells);
    n += 1;
  }
  const r = Math.max(2, Math.round(BAND * h));
  const band = new Uint8Array(cells);
  const sum = [0, 0, 0];
  let count = 0;
  for (let f = 0; f < n; f += 1) {
    const m = mat.subarray(f * cells, (f + 1) * cells);
    const you = Uint8Array.from(m, (v) => (v > SOLID ? 1 : 0));
    const near = grow(you, w, h, r);
    for (let i = 0; i < cells; i += 1) {
      if (!near[i] || m[i] >= WALL) continue;
      band[i] = 1;
      const p = (f * cells + i) * 3;
      const c = ycc([pic[p], pic[p + 1], pic[p + 2]]);
      sum[0] += c[0];
      sum[1] += c[1];
      sum[2] += c[2];
      count += 1;
    }
  }
  const covered = band.reduce((a, v) => a + v, 0);
  if (!n || covered < MIN_BAND * cells) return null;
  return { wall: sum.map((s) => s / count), band, w, h };
}

/** Mean [Y, Cb, Cr] of the photo over the band, the photo placed as the studio places it (cover W×H). */
async function photoInBand({ backdrop, W, H, band, w, h, dir }) {
  const pic = await rawFrame(backdrop, `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},scale=${w}:${h}:flags=area,format=rgb24`, { dir });
  const sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < w * h; i += 1) {
    if (!band[i]) continue;
    const c = ycc([pic[i * 3], pic[i * 3 + 1], pic[i * 3 + 2]]);
    sum[0] += c[0];
    sum[1] += c[1];
    sum[2] += c[2];
    count += 1;
  }
  return sum.map((s) => s / count);
}

/**
 * The studio photo (`backdrop`, 1080×1920 PNG) graded to the room you recorded in: a new PNG in
 * `dir`, or the photo as it was when the room cannot be measured (logged; the video still renders).
 * `W`×`H`: the clip's picture size as shown.
 */
export async function roomMatchedBackdrop({ dir, video, matte, backdrop, W, H, log = () => {} }) {
  try {
    const measured = await measureWall({ video, matte, W, H, dir });
    if (!measured) {
      log('studio photo: too little of your room shows around you to match the photo to it (used as it is)');
      return backdrop;
    }
    const photo = await photoInBand({ backdrop, W, H, ...measured, dir });
    const grade = roomGrade({ wall: measured.wall, photo });
    const v = (await probe(backdrop)).streams.find((s) => s.codec_type === 'video');
    const pic = await rawFrame(backdrop, 'format=rgb24', { dir });
    const graded = path.join(dir, 'studio_backdrop_room.rgb');
    const out = path.join(dir, 'studio_backdrop_room.png');
    fs.writeFileSync(graded, applyGrade(pic, grade));
    try {
      await ffmpeg(['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${v.width}x${v.height}`, '-i', graded, '-frames:v', '1', out], { timeoutMs: 60_000 });
    } finally {
      fs.rmSync(graded, { force: true });
    }
    log(`studio photo: brought to the light of the room you recorded in (brightness ×${grade.gain.toFixed(2)}, colour moved towards your wall)`);
    return out;
  } catch (err) {
    log(`studio photo: could not be matched to your room, used as it is (${String(err.message).slice(0, 160)})`, null, 'warn');
    return backdrop;
  }
}
