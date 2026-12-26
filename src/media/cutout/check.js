// Is a cut-out of him clean enough to put something behind him? The empty wall is known, so each picture says by itself
// where its cut-out is wrong: a pixel that looks like the wall but was kept, or one that does not and was cut away. No
// reference, no taste. Judged down to ZONE of the picture: below it he sits on his chair and nothing is put behind him.
import { countIn, distanceTo, blur, grown, loose, opened, shrunk, sums } from './pixels.js';
import { greyOf } from './light.js';

export const ZONE = 0.6;
const MARGIN = 70; // rows below the zone that are looked at too, so that its last rows are measured like the others
/**
 * The most a picture may show. rim, eaten, seeThrough, halo: pixels of fault per pixel of his outline, in the worst
 * 97 x 97 window. softWidth: how wide the soft edge is, in pixels. ghost, lost, left, loose, pop: pixels. flicker: how
 * much the edge trembles where the picture stood still, of 255. wallOff: percent of the open wall that looks different.
 * Each lies between the worst good picture and the mildest planted fault of the trial (25 Dec 2026).
 */
export const LIMITS = Object.freeze({
  rim: 0.4, // wall kept as a rim around him
  eaten: 1, // a strip of him cut away
  seeThrough: 2.8, // clearly him, but what is behind would shine through
  halo: 0.3, // a veil of wall around him
  ghost: 120, // a see-through patch where nobody is
  lost: 200, // a bigger piece of him gone
  left: 300, // a bigger piece of wall kept
  softWidth: 5.5,
  loose: 150, // a piece that hangs in the air
  flicker: 4,
  pop: 200, // a part that comes or goes although the picture stood still
  wallOff: 0.5,
});
const ONE_IS_ENOUGH = new Set(['lost', 'left', 'loose', 'pop', 'wallOff']); // these are seen at once
const SELDOM = 30; // of the others, one picture in this many may be over
export const LEAST_KNOWN = 90; // percent of the wall right beside him that must really have been seen

export const NOT_CLEAN = 'The cut-out of you is not clean enough here, so this effect is left out. Try it on a moment where you move less.';
export const OTHER_WALL = 'The room behind you looks different here than in the rest of the recording, so this effect is left out. Try it on another point.';
export const UNKNOWN_WALL = 'The wall behind you was never seen empty, so this effect is left out. Next time, let the camera run for 3 seconds before you sit down.';

/** The rows that are measured: { size: with a margin below, zone: the rows that count }. */
export const measured = ({ width, height }) => {
  const zone = Math.round(height * ZONE);
  return { size: { width, height: Math.min(height, zone + MARGIN) }, zone };
};

/** How far each pixel is from the wall in this picture's light, 0 to 255. `wall`: the tensor of light.js, `full`: its size. */
export function offWall(picture, wall, full, size) {
  const count = full.width * full.height;
  const out = new Float32Array(size.width * size.height);
  for (let i = 0, at = 0; i < out.length; i += 1, at += 4) {
    out[i] = Math.max(Math.abs(picture[at] - wall[i] * 255), Math.abs(picture[at + 1] - wall[count + i] * 255), Math.abs(picture[at + 2] - wall[2 * count + i] * 255));
  }
  return blur(out, size, 1.2);
}

/** The picture in grey without its noise: two of them say what moved. */
export const calm = (picture, size) => blur(greyOf(picture, size), size, 2);

/** Where something moves fast: what is smeared there is half see-through in the camera's own picture. */
export function fastParts(now, others, size) {
  const moves = now.map((v, i) => (others.some((o) => Math.abs(v - o[i]) > 20) ? 1 : 0));
  const parts = opened(Uint8Array.from(moves), size, 6);
  return parts.includes(1) ? distanceTo(parts, size).map((d) => (d <= 14 ? 1 : 0)) : parts;
}

const HALF = 48; // of the 97 pixels wide window a fault is counted in
const round = (v) => Math.round(v * 100) / 100;

/**
 * Every fault one picture can show. `alpha`: his cut-out, 0 to 255; `off`: offWall; `known`: a mask, null when all of the
 * wall is known; `fast`: fastParts. All cover `size` rows, the first `zone` of them count.
 */
export function faultsOf({ alpha, off, known, fast }, { size, zone }) {
  const { width } = size;
  const total = width * size.height;
  const counted = width * zone;
  const mask = (test, end = total) => { const out = new Uint8Array(total); for (let i = 0; i < end; i += 1) if (test(i)) out[i] = 1; return out; };
  const seen = known ? (i) => known[i] === 1 : () => true;
  const count = (m) => { let n = 0; for (let i = 0; i < counted; i += 1) n += m[i]; return n; };

  const solid = mask((i) => alpha[i] > 127);
  const inside = distanceTo(mask((i) => !solid[i]), size); // how deep in him
  const outside = distanceTo(solid, size); // how far from him
  const edge = mask((i) => seen(i) && Math.max(inside[i], outside[i]) < 1.5, counted);
  const wall = opened(mask((i) => seen(i) && off[i] < 14), size, 3);
  const him = opened(mask((i) => off[i] > 30), size, 3);
  const toWall = distanceTo(wall, size);
  const toHim = distanceTo(him, size);

  const lengths = sums(edge, size);
  const places = [];
  for (let i = 0; i < counted; i += 1) {
    if (!edge[i]) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    const length = countIn(lengths, size, x, y, HALF) / 2;
    if (length > 70) places.push([x, y, length]);
  }
  const worst = (test) => {
    const table = sums(mask((i) => seen(i) && test(i), counted), size);
    return round(places.reduce((most, [x, y, length]) => Math.max(most, countIn(table, size, x, y, HALF) / length), 0));
  };
  const open = mask((i) => seen(i) && outside[i] > 60, counted);
  const openWall = count(open);
  const strange = count(mask((i) => open[i] && off[i] > 25, counted));
  const beside = mask((i) => outside[i] > 0 && outside[i] <= 6, counted);
  const besideAll = count(beside);
  return {
    known: besideAll ? Math.round((100 * count(mask((i) => beside[i] && seen(i), counted))) / besideAll) : 100,
    rim: worst((i) => alpha[i] > 229 && inside[i] <= 14 && off[i] < 14),
    eaten: worst((i) => alpha[i] < 26 && outside[i] <= 14 && off[i] > 45),
    seeThrough: worst((i) => alpha[i] > 25 && alpha[i] < 250 && off[i] > 45 && toWall[i] > 10 && !fast[i]),
    halo: worst((i) => alpha[i] > 25 && wall[i] && toHim[i] > 4 && !fast[i]),
    ghost: count(opened(mask((i) => alpha[i] > 20 && wall[i] && toHim[i] > 4), size, 5)),
    lost: count(opened(mask((i) => alpha[i] < 26 && seen(i) && off[i] > 45 && outside[i] <= 60), size, 4)),
    left: count(opened(mask((i) => alpha[i] > 229 && inside[i] > 3 && inside[i] <= 30 && seen(i) && off[i] < 9), size, 5)),
    softWidth: round(count(mask((i) => alpha[i] > 25 && alpha[i] < 230)) / Math.max(1, Math.floor(count(edge) / 2))),
    loose: count(loose(solid, size)),
    wallOff: openWall ? round((100 * strange) / openWall) : 100,
  };
}

/** Three cut-outs in a row, and their calm grey pictures: how much the middle one trembles where nothing moved. */
export function trembleOf(alphas, greys, { size, zone }) {
  const counted = size.width * zone;
  const [before, now, after] = greys;
  const still = shrunk(Uint8Array.from(now, (v, i) => (Math.abs(before[i] - after[i]) < 5 && Math.abs(v - before[i]) < 5 ? 1 : 0)), size, 4);
  const soft = alphas[1].map((v) => (v > 12 && v < 243 ? 1 : 0));
  if (!soft.includes(1)) return { flicker: null, pop: 0 };
  const near = distanceTo(soft, size);
  const tables = alphas.map((a) => sums(a, size));
  const jump = new Float32Array(still.length); // of 255, over 3 x 3 pixels
  let sum = 0;
  let n = 0;
  for (let i = 0; i < still.length; i += 1) {
    if (!still[i]) continue;
    const [x, y] = [i % size.width, Math.floor(i / size.width)];
    const [a, b, c] = tables.map((t) => countIn(t, size, x, y, 1) / 9);
    jump[i] = Math.abs(b - (a + c) / 2);
    if (i < counted && near[i] <= 6) { sum += jump[i]; n += 1; }
  }
  const popped = opened(Uint8Array.from(jump, (v) => (v > 89 ? 1 : 0)), size, 2);
  return { flicker: n > 600 ? round(sum / n) : null, pop: popped.subarray(0, counted).reduce((a, v) => a + v, 0) };
}

/** The numbers of a run of pictures against the limits. Returns { ok, over: { name: pictures over }, reason: a sentence }. */
export function judge(rows, limits = LIMITS) {
  const over = {};
  const bad = Object.keys(limits).filter((name) => {
    const hits = rows.map((row) => (row[name] ?? 0) > limits[name]);
    const count = hits.filter(Boolean).length;
    if (!count) return false;
    over[name] = count;
    if (ONE_IS_ENOUGH.has(name) || rows.length < 3) return true;
    return hits.some((hit, i) => hit && hits[i + 1]) || count > Math.max(1, rows.length / SELDOM);
  });
  const unknown = rows.filter((row) => row.known < LEAST_KNOWN).length;
  if (unknown) return { ok: false, over: { ...over, known: unknown }, reason: UNKNOWN_WALL };
  if (bad.includes('wallOff')) return { ok: false, over, reason: OTHER_WALL };
  return bad.length ? { ok: false, over, reason: NOT_CLEAN } : { ok: true, over, reason: null };
}
