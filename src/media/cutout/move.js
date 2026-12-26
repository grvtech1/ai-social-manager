// The empty wall moved to where a picture shows it: to the side, up or down, and a little larger or smaller. A lens that
// focuses on him instead of the room shows the wall in another size; without that the far edges lie some pixels beside it.
import { blur, enlarge, shrink } from './pixels.js';

const ROUNDS = 10; // at most; it stops when a round moves no place by more than STILL cells
const STILL = 0.02;
const GRAIN = 1.5; // both are blurred this much first, or grain would look like something that moved
const WIDE = 6; // the neighbourhood a place is compared with
const CLEAR = 0.95; // this much of a neighbourhood must be wall, or the place does not count
const EDGE = 4; // cells at the border that a moved wall may not reach
const MOST = { shift: 3, zoom: 0.02 }; // more than this is not a lens that focuses: the first answer stays
const LOOSE = [1, 1, 0.004].map((v) => (1 / 255 / v) ** 2); // holds the answer where the wall shows nothing to go by

/** One axis moved: the two source cells of each cell (the border repeats) and the share of the second. */
export function slide(n, d, zoom = 0) {
  const [low, high, part] = [new Int32Array(n), new Int32Array(n), new Float32Array(n)];
  const cell = (v) => Math.min(n - 1, Math.max(0, v));
  for (let i = 0; i < n; i += 1) {
    const from = i - d - zoom * (i - n / 2);
    const whole = Math.floor(from);
    low[i] = cell(whole);
    high[i] = cell(whole + 1);
    part[i] = from - whole;
  }
  return { low, high, part };
}

/** A plane moved by a fraction of a pixel (cv2.warpAffine, INTER_LINEAR, BORDER_REPLICATE). */
export function moved(plane, { width, height }, { dx, dy, zoom }) {
  const across = slide(width, dx, zoom);
  const down = slide(height, dy, zoom);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const a = down.low[y] * width;
    const b = down.high[y] * width;
    for (let x = 0; x < width; x += 1) {
      const l = across.low[x];
      const r = across.high[x];
      const part = across.part[x];
      const upper = plane[a + l] + (plane[a + r] - plane[a + l]) * part;
      const lower = plane[b + l] + (plane[b + r] - plane[b + l]) * part;
      out[y * width + x] = upper + (lower - upper) * down.part[y];
    }
  }
  return out;
}

/** The average around each place, taken on a copy four times smaller: it changes slowly. */
function around(plane, size) {
  const small = { width: Math.round(size.width / 4), height: Math.round(size.height / 4) };
  return enlarge(blur(shrink(plane, size, small), small, WIDE / 4), small, size);
}

/**
 * What stands out from its neighbourhood: the same in any light that changes slowly from place to place. `wall`: 1 where the
 * plane shows the wall; the rest (him, or what was never seen) is left out of the average, or it would light up the wall
 * beside it. Returns { rest, share }: what stands out, and how much of each neighbourhood is wall.
 */
export function contrast(plane, size, wall) {
  const usual = around(plane.map((v, i) => v * wall[i]), size);
  const share = around(wall, size);
  return { rest: blur(plane, size, GRAIN).map((v, i) => (v * share[i]) / Math.max(usual[i], 1e-4) - 1), share };
}

/** The three unknowns of [[a, b, c], [b, d, e], [c, e, f]] * answer = v; never without an answer here: LOOSE is in a, d and f. */
function solved([a, b, c, d, e, f], [u, v, w]) {
  const [p, q, r] = [d * f - e * e, c * e - b * f, b * e - c * d];
  const all = a * p + b * q + c * r;
  return [(p * u + q * v + r * w) / all, (q * u + (a * f - c * c) * v + (b * c - a * e) * w) / all, (r * u + (b * c - a * e) * v + (a * d - b * b) * w) / all];
}

/** One step closer: how the wall as it lies now would have to move for the least difference to the picture. */
function step(now, wall, clear, { width, height }, gone) {
  let [sum, n] = [0, 0];
  for (let i = 0; i < wall.length; i += 1) if (clear[i]) { sum += Math.abs(now[i] - wall[i]); n += 1; }
  const usual = (3 * sum) / Math.max(1, n); // what differs more than that is a thing that moved: it counts less
  let [a, b, c, d, e, f, u, v, w] = [LOOSE[0], 0, 0, LOOSE[1], 0, LOOSE[2], ...LOOSE.map((hold, k) => -hold * gone[k])];
  for (let y = EDGE; y < height - EDGE; y += 2) {
    for (let x = EDGE; x < width - EDGE; x += 2) {
      const i = y * width + x;
      if (!clear[i]) continue;
      const rest = now[i] - wall[i];
      const count = Math.abs(rest) > usual ? usual / Math.abs(rest) : 1;
      // the slope of both, or the grain of one of them would look like a movement
      const gx = (wall[i + 1] - wall[i - 1] + now[i + 1] - now[i - 1]) / 4;
      const gy = (wall[i + width] - wall[i - width] + now[i + width] - now[i - width]) / 4;
      const gz = gx * (x - width / 2) + gy * (y - height / 2);
      a += count * gx * gx;
      b += count * gx * gy;
      c += count * gx * gz;
      d += count * gy * gy;
      e += count * gy * gz;
      f += count * gz * gz;
      u -= count * gx * rest;
      v -= count * gy * rest;
      w -= count * gz * rest;
    }
  }
  return solved([a, b, c, d, e, f], [u, v, w]);
}

/**
 * Where the wall really lies, from all of it that is free. `now`, `then`: the contrast of the picture and of the wall, planes
 * of `size`. `start`: { dx, dy } as the camera's movement says. Returns { dx, dy, zoom },
 * all in cells of these planes; zoom 0.01 = the picture shows the wall one percent larger.
 */
export function settle(now, then, size, start) {
  const clear = now.share.map((v, i) => (v > CLEAR && then.share[i] > CLEAR ? 1 : 0));
  let at = { ...start, zoom: 0 };
  for (let round = 0; round < ROUNDS; round += 1) {
    const [dx, dy, zoom] = step(now.rest, moved(then.rest, size, at), clear, size, [at.dx - start.dx, at.dy - start.dy, at.zoom]);
    at = { dx: at.dx + dx, dy: at.dy + dy, zoom: at.zoom + zoom };
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(zoom) * (size.height / 2) < STILL) break;
  }
  const far = Math.max(Math.abs(at.dx - start.dx), Math.abs(at.dy - start.dy));
  return far <= MOST.shift && Math.abs(at.zoom) <= MOST.zoom ? at : { ...start, zoom: 0 };
}
