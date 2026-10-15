// The shirt against the wall behind him, from a test take (AI Edit plan, stage 3). On 15 Oct a grey
// shirt on a grey wall left the background change nothing to separate them by (PLAYBOOK §14), and an
// edit cannot fix that afterwards: it is caught before the real take. The picture is read small and
// upright (like the light check in take-check.js): the shirt is the lower middle of a talking-head
// frame, the wall the band above his head and the strips beside it. Colours are compared in CIELAB.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from './ffmpeg.js';

const GRID = { w: 36, h: 64 };
const SHIRT = [{ x0: 0.36, x1: 0.64, y0: 0.76, y1: 0.95 }];
const WALL = [{ x0: 0, x1: 1, y0: 0, y1: 0.15 }, { x0: 0, x1: 0.12, y0: 0.15, y1: 0.45 }, { x0: 0.88, x1: 1, y0: 0.15, y1: 0.45 }];
const FRAMES = 8;

// Closer than this (CIE76 ΔE) the two are hard to tell apart; two greys (chroma under `grey`) need
// this much more lightness between them.
export const SHIRT_WALL = Object.freeze({ minDe: 18, grey: 10, greyDl: 22 });

const toLinear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
// Back from linear light to an sRGB value (0–255).
const toEncoded = (l) => 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);
const labF = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (t * 24389) / 27 / 116 + 16 / 116);

/** An sRGB colour (0–255 each) in CIELAB (D65): { L, a, b }. */
export function labOf([r, g, b]) {
  const [R, G, B] = [r, g, b].map(toLinear);
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const [fx, fy, fz] = [x, y, z].map(labF);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

const chroma = (c) => Math.hypot(c.a, c.b);
const median = (xs) => {
  const s = [...xs].sort((p, q) => p - q);
  return s[Math.floor((s.length - 1) / 2)];
};

/** The shirt and the wall from raw upright RGB frames (GRID size): { shirt, wall, de } in Lab, or null. */
export function shirtAndWall(rgb) {
  const size = GRID.w * GRID.h * 3;
  const frames = Math.floor(rgb.length / size);
  if (!frames) return null;
  // Averaged in linear light (a plain average of sRGB values gives the dark pixels too much weight).
  const mean = (f, boxes) => {
    const sum = [0, 0, 0];
    let n = 0;
    for (const bx of boxes) {
      for (let y = Math.floor(bx.y0 * GRID.h); y < Math.ceil(bx.y1 * GRID.h); y += 1) {
        for (let x = Math.floor(bx.x0 * GRID.w); x < Math.ceil(bx.x1 * GRID.w); x += 1) {
          const i = f * size + (y * GRID.w + x) * 3;
          sum[0] += toLinear(rgb[i]);
          sum[1] += toLinear(rgb[i + 1]);
          sum[2] += toLinear(rgb[i + 2]);
          n += 1;
        }
      }
    }
    return labOf(sum.map((v) => toEncoded(v / n)));
  };
  const per = Array.from({ length: frames }, (_, f) => ({ shirt: mean(f, SHIRT), wall: mean(f, WALL) }));
  const pick = (k) => ({ L: median(per.map((p) => p[k].L)), a: median(per.map((p) => p[k].a)), b: median(per.map((p) => p[k].b)) });
  const shirt = pick('shirt');
  const wall = pick('wall');
  return { shirt, wall, de: Math.hypot(shirt.L - wall.L, shirt.a - wall.a, shirt.b - wall.b) };
}

/** Measured from a clip (a few frames, small and upright); null when it cannot be read. */
export async function measureShirtWall(file, work) {
  const raw = path.join(work, 'frames.rgb');
  await ffmpeg(['-v', 'error', '-t', '120', '-i', file, '-an', '-vf', `fps=1/2,scale=${GRID.w}:${GRID.h}:force_original_aspect_ratio=increase:flags=area,crop=${GRID.w}:${GRID.h},format=rgb24`, '-frames:v', String(FRAMES), '-f', 'rawvideo', raw], { timeoutMs: 2 * 60_000 });
  return shirtAndWall(fs.readFileSync(raw));
}

/** The advice when the shirt is too close to the wall: { id, issue, fix }, or null. */
export function shirtWallAdvice(m) {
  if (!m || !Number.isFinite(m.de)) return null;
  const greys = chroma(m.shirt) < SHIRT_WALL.grey && chroma(m.wall) < SHIRT_WALL.grey;
  const close = m.de < SHIRT_WALL.minDe || (greys && Math.abs(m.shirt.L - m.wall.L) < SHIRT_WALL.greyDl);
  if (!close) return null;
  return {
    id: 'shirt_wall',
    issue: greys ? 'your shirt and the wall behind you look grey alike' : 'your shirt looks close in colour to the wall behind you',
    fix: 'Wear a shirt that stands out from the wall (dark on a light wall, a clear colour on a grey one): the background change cannot tell them apart afterwards.',
  };
}
