// The empty wall as one picture of him sees it: moved with the camera and in that picture's light. The cut-out compares
// the two, so the closer they are where he is not, the cleaner his outline. The light is matched on a small copy, from
// what is surely wall. A picture is RGBA rows; a tensor is what the model reads: all of red, then green, then blue, 0 to 1.
import { cameraShift, view } from './camera.js';
import { contrast, moved, settle, slide } from './move.js';
import { between, blur, shrink } from './pixels.js';

const GAMMA = 2.2;
const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** GAMMA);
const SMALL = 4; // the copy the light is matched on is this much smaller
const COARSE = 4; // light changes slowly from place to place: its averages are taken on a copy this much smaller again
const NEAR = 18; // how far the light is looked at around a place, in pixels of the small copy
const FAR = 80; // where there is no wall that near (behind him), the wider light counts
const ENOUGH = 0.15; // this much wall near a place is enough to go by the near light alone
const LIGHT = [0.7, 1.3]; // one place does not change more than this against the whole wall
const EXPOSURE = [0.35, 2.8]; // and the whole wall not more than this: the camera makes the picture darker or brighter
const TOP = 0.25; // the part of the picture the camera's movement is read from: wall, seldom him
/** Below this the two pictures have too little in common to say how the camera moved (0.8 to 1 in the pictures of the trial). */
export const LEAST_SURE = 0.12;

const within = ([least, most], v) => Math.min(most, Math.max(least, v));
const total = (plane) => plane.reduce((a, v) => a + v, 0);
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
 * what may be him is taken out, or a head high in the picture would be followed instead of the wall. `from`: the first row.
 */
export function cameraOf(picture, size, him = null, from = 0) {
  const top = topOf(size);
  const small = smallSize(size);
  const first = Math.min(from, size.height - top.height);
  const grey = greyOf(picture.subarray(first * size.width * 4), top);
  const hidden = new Uint8Array(grey.length);
  if (him) {
    for (let y = 0; y < top.height; y += 1) {
      const row = Math.min(small.height - 1, Math.floor((first + y) / SMALL)) * small.width;
      for (let x = 0; x < top.width; x += 1) hidden[y * top.width + x] = him[row + Math.min(small.width - 1, Math.floor(x / SMALL))];
    }
  }
  let [sum, n] = [0, 0];
  for (let i = 0; i < grey.length; i += 1) if (!hidden[i]) { sum += grey[i]; n += 1; }
  const middle = n ? sum / n : 0;
  return view(grey.map((v, i) => (hidden[i] ? 0 : v - middle)), top);
}

const greenOf = (planes) => planes.subarray(planes.length / 3, (planes.length / 3) * 2); // green has the least grain

/**
 * The empty wall made ready, once per run: `picture` its RGBA rows, `known` a mask of what was really seen (null: all).
 * `copied`, `mixed`: where his picture was pushed down, the rows above it are a soft copy of the whole picture, and down to
 * `mixed` it shines through: no wall, so the light and the camera are not read from it.
 */
export function openWall(picture, size, known = null, { copied = 0, mixed = 0 } = {}) {
  const at = smallSize(size);
  const small = shrink(picture, { ...size, step: 4, planes: 3, table: LINEAR }, at);
  const seen = known ? shrink(known, size, at) : new Float32Array(at.width * at.height).fill(1);
  return { picture, size, known, small, copied, mixed, contrast: contrast(greenOf(small), at, seen), camera: cameraOf(picture, size, known && Uint8Array.from(seen, (v) => (v < 0.99 ? 1 : 0)), mixed) };
}

/**
 * How the camera moved and how the light changed between the empty wall and this picture. `him`: a mask of smallSize,
 * 1 wherever he may be. Returns { shift: { dx, dy, zoom, response }, gain: a plane per colour, coarse: their size }.
 */
export function matchLight(wall, picture, him) {
  const { size } = wall;
  const small = smallSize(size);
  const coarse = less(small, COARSE);
  const first = cameraShift(wall.camera, cameraOf(picture, size, him, wall.mixed));
  const start = first.response < LEAST_SURE ? { dx: 0, dy: 0 } : { dx: first.dx / SMALL, dy: first.dy / SMALL }; // a plain wall: as if on a tripod
  const count = small.width * small.height;
  const seen = shrink(picture, { ...size, step: 4, planes: 3 }, small);
  const above = Math.ceil(wall.mixed / SMALL) * small.width;
  const free = Float32Array.from(him, (v, i) => (i < above ? 0 : 1 - v));
  const [ax, ay] = [coarse.width / small.width, coarse.height / small.height];
  const soft = (plane, reach) => blur(plane, coarse, reach * ax, reach * ay);
  const wallNear = shrink(free, small, coarse);
  const trust = soft(wallNear, NEAR).map((v) => Math.min(1, v / ENOUGH));
  const planes = [0, 1, 2].map((p) => ({ then: wall.small.subarray(p * count, (p + 1) * count), now: Float32Array.from(free, (_, i) => LINEAR[Math.round(seen[p * count + i])]) }));
  const at = settle(contrast(planes[1].now, small, free), wall.contrast, small, start);
  const gain = planes.map(({ then: before, now: picked }) => {
    const now = shrink(picked.map((v, i) => v * free[i]), small, coarse);
    const then = shrink(moved(before, small, at).map((v, i) => v * free[i]), small, coarse);
    const ratio = (reach) => {
      const [n, t] = [soft(now, reach), soft(then, reach)];
      return n.map((v, i) => v / Math.max(t[i], 1e-4));
    };
    const [near, far] = [ratio(NEAR), ratio(FAR)];
    const whole = within(EXPOSURE, total(now) / Math.max(total(then), 1e-4));
    return near.map((v, i) => (whole * within(LIGHT, (v * trust[i] + far[i] * (1 - trust[i])) / whole)) ** (1 / GAMMA));
  });
  return { shift: { dx: at.dx * SMALL, dy: at.dy * SMALL, zoom: at.zoom, response: first.response }, gain, coarse };
}

/** Writes the wall, moved and lit as matchLight found it, into the tensor `out`. */
export function layWall(out, wall, { shift, gain, coarse }) {
  const { picture, size: { width, height } } = wall;
  const across = slide(width, shift.dx, shift.zoom);
  const down = slide(height, shift.dy, shift.zoom);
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
        const upper = picture[a + l] + (picture[a + r] - picture[a + l]) * across.part[x];
        const lower = picture[b + l] + (picture[b + r] - picture[b + l]) * across.part[x];
        const light = upperGain[x] + (lowerGain[x] - upperGain[x]) * tall.part[y];
        out[at + x] = Math.min(1, ((upper + (lower - upper) * down.part[y]) * light) / 255);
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
export function knownAt(wall, { dx, dy, zoom }) {
  if (!wall.known) return null;
  const { width, height } = wall.size;
  const across = slide(width, dx - 0.5, zoom).low;
  const down = slide(height, dy - 0.5, zoom).low;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out[y * width + x] = wall.known[down[y] * width + across[x]];
  return out;
}
