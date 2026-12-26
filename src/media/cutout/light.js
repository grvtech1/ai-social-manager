// The empty wall as one picture of him sees it: moved with the camera and in that picture's light. The cut-out compares
// the two, so the closer they are where he is not, the cleaner his outline. The light is matched on a small copy, from
// what is surely wall. A picture is RGBA rows; a tensor is what the model reads: all of red, then green, then blue, 0 to 1.
import { cameraShift, view } from './camera.js';
import { between, blur, shrink } from './pixels.js';

const GAMMA = 2.2;
const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** GAMMA);
const SMALL = 4; // the copy the light is matched on is this much smaller
const COARSE = 4; // light changes slowly from place to place: its averages are taken on a copy this much smaller again
const NEAR = 18; // how far the light is looked at around a place, in pixels of the small copy
const FAR = 80; // where there is no wall that near (behind him), the wider light counts
const ENOUGH = 0.15; // this much wall near a place is enough to go by the near light alone
const LIGHT = [0.7, 1.3]; // a room's light does not change more than this in one recording
const TOP = 0.25; // the part of the picture the camera's movement is read from: wall, seldom him

const less = ({ width, height }, by) => ({ width: Math.round(width / by), height: Math.round(height / by) });
/** The size of the copy the light is matched on: where a caller marks what may be him. */
export const smallSize = (size) => less(size, SMALL);
const topOf = ({ width, height }) => ({ width, height: Math.round(height * TOP) });

/** The first rows of a picture in grey (cv2.COLOR_RGB2GRAY). */
export function greyOf(picture, { width, height }) {
  const out = new Float32Array(width * height);
  for (let i = 0, at = 0; i < out.length; i += 1, at += 4) out[i] = Math.round(0.299 * picture[at] + 0.587 * picture[at + 1] + 0.114 * picture[at + 2]);
  return out;
}

/**
 * What the camera's movement is read from, in one picture (camera.js compares two of these). `him`: a mask of smallSize;
 * what may be him is taken out, or a head high in the picture would be followed instead of the wall.
 */
export function cameraOf(picture, size, him = null) {
  const top = topOf(size);
  const small = smallSize(size);
  const grey = greyOf(picture, top);
  const hidden = new Uint8Array(grey.length);
  if (him) {
    for (let y = 0; y < top.height; y += 1) {
      const row = Math.min(small.height - 1, Math.floor(y / SMALL)) * small.width;
      for (let x = 0; x < top.width; x += 1) hidden[y * top.width + x] = him[row + Math.min(small.width - 1, Math.floor(x / SMALL))];
    }
  }
  let [sum, n] = [0, 0];
  for (let i = 0; i < grey.length; i += 1) if (!hidden[i]) { sum += grey[i]; n += 1; }
  const middle = n ? sum / n : 0;
  return view(grey.map((v, i) => (hidden[i] ? 0 : v - middle)), top);
}

/** The empty wall made ready, once per run: `picture` its RGBA rows, `known` a mask of what was really seen (null: all). */
export function openWall(picture, size, known = null) {
  return {
    picture, size, known,
    small: shrink(picture, { ...size, step: 4, planes: 3, table: LINEAR }, smallSize(size)),
    camera: cameraOf(picture, size),
  };
}

/** One axis moved by d pixels: the two source cells of each cell (the border repeats) and the share of the second. */
function slide(n, d) {
  const from = Math.floor(-d);
  const cells = (more) => Int32Array.from({ length: n }, (_, i) => Math.min(n - 1, Math.max(0, i + from + more)));
  return { low: cells(0), high: cells(1), part: -d - from };
}

/** A plane moved by a fraction of a pixel (cv2.warpAffine, INTER_LINEAR, BORDER_REPLICATE). */
function moved(plane, { width, height }, dx, dy) {
  const across = slide(width, dx);
  const down = slide(height, dy);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const a = down.low[y] * width;
    const b = down.high[y] * width;
    for (let x = 0; x < width; x += 1) {
      const l = across.low[x];
      const r = across.high[x];
      const upper = plane[a + l] + (plane[a + r] - plane[a + l]) * across.part;
      const lower = plane[b + l] + (plane[b + r] - plane[b + l]) * across.part;
      out[y * width + x] = upper + (lower - upper) * down.part;
    }
  }
  return out;
}

/**
 * How the camera moved and how the light changed between the empty wall and this picture. `him`: a mask of smallSize,
 * 1 wherever he may be. Returns { shift: { dx, dy, response }, gain: a plane per colour, coarse: their size }.
 */
export function matchLight(wall, picture, him) {
  const { size } = wall;
  const small = smallSize(size);
  const coarse = less(small, COARSE);
  const shift = cameraShift(wall.camera, cameraOf(picture, size, him));
  const count = small.width * small.height;
  const seen = shrink(picture, { ...size, step: 4, planes: 3 }, small);
  const free = Float32Array.from(him, (v) => 1 - v);
  const [ax, ay] = [coarse.width / small.width, coarse.height / small.height];
  const soft = (plane, reach) => blur(plane, coarse, reach * ax, reach * ay);
  const wallNear = shrink(free, small, coarse);
  const trust = soft(wallNear, NEAR).map((v) => Math.min(1, v / ENOUGH));
  const gain = [0, 1, 2].map((p) => {
    const behind = moved(wall.small.subarray(p * count, (p + 1) * count), small, shift.dx / SMALL, shift.dy / SMALL);
    const now = shrink(free.map((f, i) => f * LINEAR[Math.round(seen[p * count + i])]), small, coarse);
    const then = shrink(free.map((f, i) => f * behind[i]), small, coarse);
    const ratio = (reach) => {
      const [n, t] = [soft(now, reach), soft(then, reach)];
      return n.map((v, i) => v / Math.max(t[i], 1e-4));
    };
    const [near, far] = [ratio(NEAR), ratio(FAR)];
    return near.map((v, i) => Math.min(LIGHT[1], Math.max(LIGHT[0], v * trust[i] + far[i] * (1 - trust[i]))) ** (1 / GAMMA));
  });
  return { shift, gain, coarse };
}

/** Writes the wall, moved and lit as matchLight found it, into the tensor `out`. */
export function layWall(out, wall, { shift, gain, coarse }) {
  const { picture, size: { width, height } } = wall;
  const across = slide(width, shift.dx);
  const down = slide(height, shift.dy);
  const wide = between(coarse.width, width);
  const tall = between(coarse.height, height);
  const line = (plane, row, into) => {
    for (let x = 0; x < width; x += 1) {
      const a = plane[row * coarse.width + wide.low[x]];
      into[x] = a + (plane[row * coarse.width + wide.high[x]] - a) * wide.part[x];
    }
  };
  const upperGain = new Float32Array(width);
  const lowerGain = new Float32Array(width);
  for (let p = 0; p < 3; p += 1) {
    let row = -1;
    for (let y = 0; y < height; y += 1) {
      if (tall.low[y] !== row) {
        row = tall.low[y];
        line(gain[p], row, upperGain);
        line(gain[p], tall.high[y], lowerGain);
      }
      const a = down.low[y] * width * 4 + p;
      const b = down.high[y] * width * 4 + p;
      const at = (p * height + y) * width;
      for (let x = 0; x < width; x += 1) {
        const l = across.low[x] * 4;
        const r = across.high[x] * 4;
        const upper = picture[a + l] + (picture[a + r] - picture[a + l]) * across.part;
        const lower = picture[b + l] + (picture[b + r] - picture[b + l]) * across.part;
        const light = upperGain[x] + (lowerGain[x] - upperGain[x]) * tall.part[y];
        out[at + x] = Math.min(1, ((upper + (lower - upper) * down.part) * light) / 255);
      }
    }
  }
  return out;
}

/** Writes a picture into the tensor `out`. */
export function layPicture(out, picture, { width, height }) {
  const count = width * height;
  for (let i = 0, at = 0; i < count; i += 1, at += 4) {
    out[i] = picture[at] / 255;
    out[count + i] = picture[at + 1] / 255;
    out[2 * count + i] = picture[at + 2] / 255;
  }
  return out;
}

/** A tensor as a picture again (RGBA). */
export function pictureOf(tensor, { width, height }) {
  const count = width * height;
  const out = Buffer.alloc(count * 4, 255);
  for (let i = 0; i < count; i += 1) for (let p = 0; p < 3; p += 1) out[i * 4 + p] = Math.round(tensor[p * count + i] * 255);
  return out;
}

/** The mask of what is known of the wall, moved with the camera to the nearest pixel; null when all of it is known. */
export function knownAt(wall, { dx, dy }) {
  if (!wall.known) return null;
  const { width, height } = wall.size;
  const across = slide(width, Math.round(dx)).low;
  const down = slide(height, Math.round(dy)).low;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out[y * width + x] = wall.known[down[y] * width + across[x]];
  return out;
}
