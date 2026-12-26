// Block: the photo print. The picture he stops on becomes a print of him: a paper edge cut by hand round his outline, a
// little lifted off his own dimmed wall, with its shadow. It is put together once, pixel for pixel, from the still, his
// cut-out and the empty wall (all the size of the video). Inside him the still's pixels are not touched.
import { valueNoise } from './noise.js';

const SOLID = 247; // 0.97 of 255: the camera's own pixel
const PAPER = Object.freeze([247, 242, 230]);
const LIFT = Object.freeze({ x: 16, y: 22, soft: 8, dark: 0.45 }); // the print's shadow, px of a 1080 wide picture
const linear = Float64Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2);
const coded = (v) => Math.round(255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2));

/** How far each pixel is from him, in px (a two pass chamfer), no further than `most`. */
function distanceFrom(him, width, height, most) {
  const far = most + 2;
  const away = new Float32Array(width * height);
  for (let i = 0; i < away.length; i += 1) away[i] = him[i] >= 128 ? 0 : far;
  const [straight, slant] = [1, Math.SQRT2];
  const pass = (from, to, step, up) => {
    for (let y = from; y !== to; y += step) {
      for (let k = 0; k < width; k += 1) {
        const x = step > 0 ? k : width - 1 - k;
        const at = y * width + x;
        let best = away[at];
        if (!best) continue;
        const beside = x - step;
        if (beside >= 0 && beside < width) best = Math.min(best, away[at - step] + straight);
        if (y !== up) {
          const row = at - step * width;
          best = Math.min(best, away[row] + straight);
          if (x > 0) best = Math.min(best, away[row - 1] + slant);
          if (x < width - 1) best = Math.min(best, away[row + 1] + slant);
        }
        away[at] = best;
      }
    }
  };
  pass(0, height, 1, 0);
  pass(height - 1, -1, -1, height - 1);
  return away;
}

/** A soft copy of `cover` (0..1) as a small grid, read with `at(x, y)`. */
function softened(cover, width, height, cell) {
  const [w, h] = [Math.ceil(width / cell) + 2, Math.ceil(height / cell) + 2];
  let grid = new Float32Array(w * h);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) grid[Math.floor(y / cell) * w + Math.floor(x / cell)] += cover[y * width + x] / (cell * cell);
  }
  for (const step of [1, w, 1, w]) {
    const from = grid;
    grid = from.map((v, i) => (v + (from[i - step] ?? v) + (from[i + step] ?? v)) / 3);
  }
  return (x, y) => {
    const [gx, gy] = [Math.max(0, x / cell - 0.5), Math.max(0, y / cell - 0.5)];
    const [i, j] = [Math.min(w - 2, Math.floor(gx)), Math.min(h - 2, Math.floor(gy))];
    const [f, g] = [gx - i, gy - j];
    return (grid[j * w + i] * (1 - f) + grid[j * w + i + 1] * f) * (1 - g) + (grid[(j + 1) * w + i] * (1 - f) + grid[(j + 1) * w + i + 1] * f) * g;
  };
}

/** How much of each pixel the paper of the print covers: him and an edge round him that is as wide as a hand cuts it. */
function paperOf(him, { width, height, edge, seed }) {
  const scale = width / 1080;
  const most = edge * scale * 1.4; // the widest the paper ever is
  const away = distanceFrom(him, width, height, most);
  const cover = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      if (away[at] >= most + 0.5) continue;
      const wide = edge * scale * (1 + 0.55 * (valueNoise(x / (46 * scale), y / (46 * scale), seed) - 0.5) + 0.25 * (valueNoise(x / (8 * scale), y / (8 * scale), seed + 1) - 0.5));
      cover[at] = Math.min(1, Math.max(0, wide - away[at] + 0.5));
    }
  }
  return cover;
}

/**
 * The print as one RGBA picture. still, wall: RGBA; him: one byte a pixel; edge: px of paper round him (at 1080 wide);
 * light: how light his wall stays (linear light, 1 as filmed).
 */
export function composePrint({ still, wall, him, width, height, edge, light, seed = 0 }) {
  const scale = width / 1080;
  const paper = paperOf(him, { width, height, edge, seed });
  const shadow = softened(paper, width, height, Math.max(1, Math.round(LIFT.soft * scale)));
  const dim = light ** (1 / 2.2);
  const lip = Math.max(1, Math.round(2 * scale));
  const made = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      const p = 4 * at;
      made[p + 3] = 255;
      if (him[at] >= SOLID) { made[p] = still[p]; made[p + 1] = still[p + 1]; made[p + 2] = still[p + 2]; continue; }
      const share = him[at] / 255;
      const covered = paper[at];
      const behind = covered < 1 ? dim * (1 - LIFT.dark * (1 - covered) * shadow(x - LIFT.x * scale, y - LIFT.y * scale)) : 0;
      // the tooth of the paper, and a thin darker line where the print was cut: it has a thickness
      const tooth = covered > 0 ? 9 * (valueNoise(x / (2.5 * scale), y / (2.5 * scale), seed + 2) - 0.5) - (covered < 0.999 || paper[Math.min(height - 1, y + lip) * width + Math.min(width - 1, x + lip)] < 0.5 ? 34 : 0) : 0;
      // at his edge the wall's share of the pixel becomes paper, so no rim of the wall is stuck on the print
      const near = Math.min(1, Math.max(0, (share - 0.02) / 0.23));
      for (let c = 0; c < 3; c += 1) {
        const onPaper = covered > 0
          ? coded(linear[still[p + c]] + (1 - share) * (linear[Math.round(PAPER[c] + tooth)] - (linear[still[p + c]] * (1 - near) + linear[wall[p + c]] * near)))
          : 0;
        made[p + c] = onPaper * covered + still[p + c] * behind * (1 - covered);
      }
    }
  }
  return made;
}
