// Is a cut-out of him clean enough to put something behind him? The empty wall is known, so each picture says by itself
// where its cut-out is wrong: a pixel that looks like the wall but was kept, or one that does not and was cut away. No
// reference, no taste. It is looked at where the effect is; without a place (a print, which shows all of him) the whole
// picture counts, its lower part by edge.js.
import { throughHim } from './edge.js';
import { blur, countIn, depth, grown, loose, marked, opened, shrunk, sums } from './pixels.js';

const AROUND = 60; // pixels around an effect that count too
const MARGIN = 70; // rows below what counts that are looked at too, so that its last rows are measured like the others
const FREE = 0.55; // of the height: down to here his wall is free beside him; below, a chair or a desk may have come after it was filmed
/**
 * The most a picture may show. rim, eaten, seeThrough, halo: pixels of fault per pixel of his outline, in the worst
 * 97 x 97 window. softWidth: how wide the soft edge is, in pixels. ghost, lost, left, loose, pop: pixels. flicker: how
 * much the edge trembles where the picture stood still, of 255. wallOff: percent of the open wall that looks different.
 * Each lies between the worst good picture and the mildest planted fault of the trial (25 and 26 Dec 2026, 90 pictures
 * before two walls each).
 */
export const LIMITS = Object.freeze({
  rim: 0.4, // wall kept as a rim around him
  eaten: 1, // a strip of him cut away (worst good picture 0.4; 2 px eaten, or 3 px to the side, 1.7 to 2.7)
  seeThrough: 4, // clearly him, but what is behind would shine through (worst good picture 2.9; an edge blurred by 4 px 4.6 to 8.3, softWidth sees it first)
  halo: 0.3, // a veil of wall around him
  ghost: 120, // a see-through patch where nobody is
  lost: 200, // a bigger piece of him gone
  left: 300, // a bigger piece of wall kept
  softWidth: 5.5,
  loose: 150, // a piece that hangs in the air
  flicker: 4,
  pop: 200, // a part that comes or goes although the picture stood still
  wallOff: 0.15, // 0 in every good picture, 0.2 to 0.7 with a wall 12 px beside its place
  onCopy: 1, // percent of the effect's place
  through: 60, // percent of his outline at one place, low in a print, that goes through him (worst good picture 38; an arm or a hole of 120 px gone 70 to 100, one of 60 px now and then under 60)
  alike: 50, // percent of his edge at one place that has nearly the wall's colour: a piece cut off there would not be seen
});
const ONE_IS_ENOUGH = new Set(['lost', 'left', 'loose', 'pop', 'wallOff', 'onCopy']); // these are seen at once
const SELDOM = 30; // of the others, one picture in this many may be over
/** The most the middle picture of a run may show. A rim of 3 px stays under the limit of each picture but is in all of them:
 * 0.17 to 0.28 in the middle picture, where a true cut-out has 0 and only a fast hand has more now and then. */
const MIDDLE = Object.freeze({ halo: 0.1 });
export const LEAST_KNOWN = 90; // percent of the wall right beside him that must really have been seen

export const NOT_CLEAN = 'The cut-out of you is not clean enough here, so this effect is left out. Try it on a moment where you move less.';
export const OTHER_WALL = 'The room behind you looks different here than in the rest of the recording, so this effect is left out. Try it on another point.';
export const TOO_ALIKE = 'Your shirt or skin has nearly the colour of the wall here, so the cut-out cannot be checked and this effect is left out. Next time, wear something darker or lighter than your wall.';
export const ON_COPY = 'The top of this picture is a soft copy of the rest, and you show in it, so this effect is left out. Put the effect lower in the picture.';
export const UNKNOWN_WALL = 'The wall behind you was never seen empty, so this effect is left out. Next time, let the camera run for 3 seconds before you sit down.';

const inside = (v, most) => Math.min(most, Math.max(0, v));

/** Where an effect is, { x, y, width, height }, as sides on a grid of AROUND: a word moved a little is still at its place. */
export function placeOf({ width, height }, box) {
  if (![box?.x, box?.y, box?.width, box?.height].every(Number.isFinite)) return null;
  const [down, up] = [(v) => Math.floor(v / AROUND) * AROUND, (v) => Math.ceil(v / AROUND) * AROUND];
  return { left: inside(down(box.x), width), top: inside(down(box.y), height), right: inside(up(box.x + box.width), width), bottom: inside(up(box.y + box.height), height) };
}

/**
 * What is looked at: `window`: where he is held against his wall, the place of the effect and AROUND it, or without a place
 * the free wall. `size`: the rows from the top down to a margin below it, or all; `cut`: the picture goes on below them.
 */
export function measured({ width, height }, place = null) {
  const window = place ? { left: inside(place.left - AROUND, width), top: inside(place.top - AROUND, height), right: inside(place.right + AROUND, width), bottom: inside(place.bottom + AROUND, height) }
    : { left: 0, top: 0, right: width, bottom: Math.round(height * FREE) };
  const rows = place ? Math.min(height, window.bottom + MARGIN) : height;
  return { size: { width, height: rows }, window, place, cut: rows < height, whole: width * height };
}

/** The set pixels of a mask inside the sides given. */
function countOf(mask, width, { left, top, right, bottom }) {
  let sum = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) sum += mask[y * width + x];
  return sum;
}

/** How far each pixel is from the wall in this picture's light, 0 to 255. `wall`: the tensor of light.js, `full`: its size. */
export function offWall(picture, wall, full, size) {
  const count = full.width * full.height;
  const out = new Float32Array(size.width * size.height);
  for (let i = 0, at = 0; i < out.length; i += 1, at += 4) {
    out[i] = Math.max(Math.abs(picture[at] - wall[i] * 255), Math.abs(picture[at + 1] - wall[count + i] * 255), Math.abs(picture[at + 2] - wall[2 * count + i] * 255));
  }
  return blur(out, size, 1.2);
}

const halfOf = ({ width, height }) => ({ width: width >> 1, height: height >> 1 });

/** The picture in grey, half as large and without its noise: two of them say what moved. */
export function calm(picture, size) {
  const half = halfOf(size);
  const out = new Float32Array(half.width * half.height);
  const row = size.width * 4;
  for (let y = 0; y < half.height; y += 1) {
    for (let x = 0; x < half.width; x += 1) {
      const a = 2 * y * row + 8 * x;
      const sum = (p) => picture[a + p] + picture[a + 4 + p] + picture[a + row + p] + picture[a + row + 4 + p];
      out[y * half.width + x] = (0.299 * sum(0) + 0.587 * sum(1) + 0.114 * sum(2)) / 4;
    }
  }
  return blur(out, half, 1);
}

/** Where something moves fast (a mask half as large): what is smeared there is half see-through in the camera's own picture. */
export function fastParts(now, others, size) {
  const half = halfOf(size);
  const moves = marked(now.length, (i) => others.some((o) => Math.abs(now[i] - o[i]) > 20));
  const parts = opened(moves, half, 3);
  return parts.includes(1) ? grown(parts, half, 7) : parts;
}

const HALF = 48; // of the 97 pixels wide window a fault is counted in
const SHORT = 70; // pixels of outline: with less of it in a window nothing is said about it
const NOT_WALL = 30; // levels from the wall: surely not the wall. Closer than this nobody can tell a shirt from a shadow on the wall
const STRIP = Object.freeze({ share: 0.3, most: 45, around: 20, deep: 4 }); // see stripLevel
const LEAST_WALL = 0.2; // a small window has little wall: a lamp in it would be a big part of it, so this much of the picture counts
const round = (v) => Math.round(v * 100) / 100;

/** The places on his outline that count, [x, y, pixels of outline in the window around them]. */
function outline(edge, size, { left, top, right, bottom }) {
  const table = sums(edge, size);
  const places = [];
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      if (!edge[y * size.width + x]) continue;
      const length = countIn(table, size, x, y, HALF) / 2;
      if (length > SHORT) places.push([x, y, length]);
    }
  }
  return places;
}

/**
 * From how many levels beside the wall a pixel just outside his outline is a strip cut off him: a third of what he is there
 * himself. Dark clothes before a light wall have a wide soft edge in the camera's own picture, light ones hardly any.
 */
function stripLevel(off, solid, far, size) {
  const his = marked(off.length, (i) => solid[i] && far[i] > STRIP.deep);
  const [many, levels] = [sums(his, size), sums(off.map((o, i) => (his[i] ? o : 0)), size)];
  return (x, y) => {
    const n = countIn(many, size, x, y, STRIP.around);
    return n ? Math.min(STRIP.most, Math.max(NOT_WALL, (STRIP.share * countIn(levels, size, x, y, STRIP.around)) / n)) : STRIP.most;
  };
}

/** What each pixel is by itself: his (`solid`), surely wall, and what lies near to the wall or to him. */
function partsOf({ alpha, off, known }, size) {
  const [solid, plain, strange] = [0, 1, 2].map(() => new Uint8Array(alpha.length));
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i] > 127) solid[i] = 1;
    if (off[i] < 14 && (!known || known[i])) plain[i] = 1;
    else if (off[i] > NOT_WALL) strange[i] = 1;
  }
  const wall = opened(plain, size, 3);
  const far = depth(solid, size);
  return { solid, wall, far, strip: stripLevel(off, solid, far, size), nearWall: grown(wall, size, 10), nearHim: grown(opened(strange, size, 3), size, 4) };
}

/** Marks every pixel that shows a fault, and counts what was looked at. */
function marksOf({ alpha, off, known, fast, mixed }, { solid, wall, far, strip, nearWall, nearHim }, { size: { width, height }, window: { left, top, right, bottom } }) {
  const mask = Object.fromEntries(['edge', 'rim', 'eaten', 'seeThrough', 'halo', 'ghost', 'lost', 'left', 'inner', 'alike'].map((name) => [name, new Uint8Array(alpha.length)]));
  const n = { soft: 0, edge: 0, open: 0, strange: 0, beside: 0, seen: 0 };
  for (let y = mixed, i = mixed * width; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 1) {
      const [a, o, d] = [alpha[i], off[i], far[i]]; // d: how deep in him, or how far from him
      const seen = !known || known[i] === 1;
      const counts = y >= top && y < bottom && x >= left && x < right;
      if (counts && a > 25 && a < 230) n.soft += 1;
      if (counts && !solid[i] && d <= 6) { n.beside += 1; if (seen) n.seen += 1; }
      if (!seen) continue;
      if (a > 20 && wall[i] && !nearHim[i]) mask.ghost[i] = 1;
      const smear = fast[(y >> 1) * (width >> 1) + (x >> 1)] === 1; // of a fast hand: the camera itself shows the wall through it
      const his = a < 26 && o > (smear ? STRIP.most : NOT_WALL); // cut away, so d is how far from him
      if (his && d <= 60) mask.lost[i] = 1;
      if (a > 229 && o < 9 && d > 3 && d <= 30) mask.left[i] = 1;
      if (d < 1.5) { mask.edge[i] = 1; if (counts) n.edge += 1; }
      if (counts && !solid[i] && d > 60) { n.open += 1; if (o > 25) n.strange += 1; }
      if (a > 229 && o < 14 && d <= 14) mask.rim[i] = 1;
      if (solid[i] && d >= 4 && d <= 14) { mask.inner[i] = 1; if (o >= 14 && o <= NOT_WALL) mask.alike[i] = 1; } // under 14 it is wall that was kept: rim, left
      if (his && d <= 14 && o > strip(x, y)) mask.eaten[i] = 1;
      if (a < 26 || smear) continue;
      if (a < 250 && o > NOT_WALL && !nearWall[i]) mask.seeThrough[i] = 1;
      if (wall[i] && !nearHim[i]) mask.halo[i] = 1;
    }
  }
  return { mask, n };
}

/** The most of his edge, inside him, that has nearly the colour of the wall around one place of his outline, in percent. */
function mostAlike({ inner, alike }, places, size) {
  if (!alike.includes(1)) return 0;
  const [all, near] = [sums(inner, size), sums(alike, size)];
  const share = ([x, y]) => { const n = countIn(all, size, x, y, HALF); return n > 10 * SHORT ? countIn(near, size, x, y, HALF) / n : 0; };
  return Math.round(100 * places.reduce((most, place) => Math.max(most, share(place)), 0));
}

/** How much of the effect's own place lies on the soft copy above his picture and shows something else than wall, in percent. */
function onCopy(off, { size: { width }, place }, mixed) {
  let [all, his] = [0, 0];
  for (let y = place?.top ?? 0; y < Math.min(mixed, place?.bottom ?? 0); y += 1) {
    for (let x = place.left; x < place.right; x += 1) { all += 1; if (off[y * width + x] > 25) his += 1; }
  }
  return all ? round((100 * his) / all) : 0;
}

/**
 * Every fault one picture can show in the window of `measured`. `alpha`: his cut-out, 0 to 255; `off`: offWall; `known`: a
 * mask, null when all of the wall is known; `fast`: fastParts. `mixed`: down to this row the picture is a soft copy of the
 * rest (openWall), which is neither him nor his wall: only whether the effect lies on it is looked at. `picture`: RGBA, for a
 * print. All begin at the top.
 */
export function faultsOf({ alpha, off, known, fast, mixed = 0, picture }, area) {
  const { size, whole, place } = area;
  const window = { ...area.window, top: Math.max(area.window.top, mixed) };
  const parts = partsOf({ alpha, off, known }, size);
  const { mask, n } = marksOf({ alpha, off, known, fast, mixed }, parts, { size, window });
  const places = outline(mask.edge, size, window);
  const worst = (fault) => {
    if (!fault.includes(1)) return 0;
    const table = sums(fault, size);
    return round(places.reduce((most, [x, y, length]) => Math.max(most, countIn(table, size, x, y, HALF) / length), 0));
  };
  const pieces = (fault, r) => (fault.includes(1) ? countOf(opened(fault, size, r), size.width, window) : 0);
  return {
    known: n.beside ? Math.round((100 * n.seen) / n.beside) : 100,
    rim: worst(mask.rim),
    eaten: worst(mask.eaten),
    seeThrough: worst(mask.seeThrough),
    halo: worst(mask.halo),
    ghost: pieces(mask.ghost, 5),
    lost: pieces(mask.lost, 4),
    left: pieces(mask.left, 5),
    softWidth: round(n.soft / Math.max(SHORT, Math.floor(n.edge / 2))),
    loose: countOf(loose(parts.solid, size, area.cut), size.width, place ? window : { ...window, bottom: size.height }),
    wallOff: round((100 * n.strange) / Math.max(n.open, whole * LEAST_WALL)),
    onCopy: onCopy(off, area, mixed),
    through: place ? 0 : throughHim(picture, parts, size, window.bottom),
    alike: mostAlike(mask, places, size),
  };
}

/** Three cut-outs in a row, and their calm grey pictures: how much the middle one trembles where nothing moved. */
export function trembleOf([before, now, after], [first, middle, last], { size, window }, mixed = 0) {
  const { width } = size;
  const { left, right, bottom } = window;
  const top = Math.max(window.top, mixed);
  const half = halfOf(size);
  const still = shrunk(marked(middle.length, (i) => Math.abs(first[i] - last[i]) < 5 && Math.abs(middle[i] - first[i]) < 5), half, 2);
  const total = width * size.height;
  const soft = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) if (now[i] > 12 && now[i] < 243) soft[i] = 1;
  const near = grown(soft, size, 6);
  const mean = (a, i) => (a[i - width - 1] + a[i - width] + a[i - width + 1] + a[i - 1] + a[i] + a[i + 1] + a[i + width - 1] + a[i + width] + a[i + width + 1]) / 9;
  const popped = new Uint8Array(total);
  let sum = 0;
  let n = 0;
  for (let y = 1; y < size.height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (!near[i] && Math.abs(now[i] - (before[i] + after[i]) / 2) < 60) continue;
      if (!still[(y >> 1) * half.width + (x >> 1)]) continue;
      const jump = Math.abs(mean(now, i) - (mean(before, i) + mean(after, i)) / 2);
      if (jump > 89) popped[i] = 1;
      if (near[i] && y >= top && y < bottom && x >= left && x < right) { sum += jump; n += 1; }
    }
  }
  const pop = popped.includes(1) ? countOf(opened(popped, size, 2), width, { ...window, top }) : 0;
  return { flicker: n > 600 ? round(sum / n) : null, pop };
}

/** The numbers of a run of pictures against the limits. Returns { ok, over: { name: pictures over }, reason: a sentence }. */
export function judge(rows, limits = LIMITS) {
  const over = {};
  const bad = Object.keys(limits).filter((name) => {
    const values = rows.map((row) => row[name] ?? 0);
    const everywhere = [...values].sort((a, b) => a - b)[rows.length >> 1] > (MIDDLE[name] ?? Infinity);
    const hits = values.map((value) => value > (everywhere ? MIDDLE[name] : limits[name]));
    const count = hits.filter(Boolean).length;
    if (!count) return false;
    over[name] = count;
    if (everywhere || ONE_IS_ENOUGH.has(name) || rows.length < 3) return true;
    return hits.some((hit, i) => hit && hits[i + 1]) || count > Math.max(1, rows.length / SELDOM);
  });
  const unknown = rows.filter((row) => row.known < LEAST_KNOWN).length;
  if (unknown) return { ok: false, over: { ...over, known: unknown }, reason: UNKNOWN_WALL };
  if (bad.includes('onCopy')) return { ok: false, over, reason: ON_COPY };
  if (bad.includes('wallOff')) return { ok: false, over, reason: OTHER_WALL };
  if (bad.includes('alike')) return { ok: false, over, reason: TOO_ALIKE };
  return bad.length ? { ok: false, over, reason: NOT_CLEAN } : { ok: true, over, reason: null };
}
