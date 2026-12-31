// The drawn parts of the moving looks as point lists, written the same by the render (write-ass.js) and the player (write-svg.js):
// ['M', x, y] · ['L', x, y] · ['C', x1, y1, x2, y2, x, y], from the part's own place. Edges that look torn or hand drawn come from a
// seed, so the preview and the video show the same paper. Pure.

const one = (v) => Math.round(v * 10) / 10;

/** The same numbers for the same seed. */
export function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number for a text (FNV-1a): the seed of a caption's paper is its own words. */
export const seedOf = (text) => [...String(text)].reduce((hash, ch) => Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0, 2166136261);

const polygon = (points) => points.map(([x, y], i) => [i ? 'L' : 'M', one(x), one(y)]);
/** `count` + 1 places from `from` to `to`, a little uneven. */
const along = (from, to, pitch, rnd) => {
  const count = Math.max(1, Math.round(Math.abs(to - from) / pitch));
  return Array.from({ length: count }, (_, i) => from + ((to - from) * (i + (i ? (rnd() - 0.5) * 0.6 : 0))) / count);
};

export function roundRect(w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  const k = r * 0.4477; // how far the control points stand from the corner
  return [['M', r, 0], ['L', w - r, 0], ['C', w - k, 0, w, k, w, r], ['L', w, h - r], ['C', w, h - k, w - k, h, w - r, h],
    ['L', r, h], ['C', k, h, 0, h - k, 0, h - r], ['L', 0, r], ['C', 0, k, k, 0, r, 0]].map(([op, ...v]) => [op, ...v.map(one)]);
}

/** The four torn sides of a strip, each in the order they are drawn round it: top and bottom almost straight, left and right ragged. */
function sidesOf(w, h, seed) {
  const rnd = randomFrom(seed);
  const top = along(14, w - 14, 60, rnd).map((x) => [x, 3 + rnd() * 3]);
  const right = along(4, h - 4, 11, rnd).map((y) => [w - 1 - rnd() * 13, y]);
  const bottom = along(w - 14, 14, 60, rnd).map((x) => [x, h - 3 - rnd() * 3]);
  const left = along(h - 4, 4, 11, rnd).map((y) => [1 + rnd() * 13, y]);
  return { top, right, bottom, left };
}

/** A strip of paper with torn ends. */
export function tornStrip(w, h, seed) {
  const { top, right, bottom, left } = sidesOf(w, h, seed);
  return polygon([...top, ...right, ...bottom, ...left]);
}

/**
 * What shows of a copy of that strip laid (dx, dy) under it: a band along its bottom and one down its right side, each going `reach` px in under
 * the strip. Two thin shapes and not a whole copy: the video's file is drawn frame by frame, and a shape costs by the picture it covers.
 * Low on the right the two follow one line, so they never lie on each other (two see-through shadows on one spot would darken it).
 */
export function underEdges(w, h, seed, { dx, dy, reach }) {
  const { top, right, bottom, left } = sidesOf(w, h, seed);
  const corner = right.at(-1);
  const [low, side] = [[corner, ...bottom, left[0]], [top.at(-1), ...right]];
  const moved = (edge) => edge.map(([x, y]) => [x + dx, y + dy]);
  const inner = ([x, y]) => [x - reach, y + dy]; // the side band's line under the strip
  return [
    polygon([
      ...moved(low),
      ...low.slice(1).filter(([x]) => x + dx < corner[0] - reach - 14).reverse().map(([x, y]) => [x + dx, y - reach]),
      ...right.filter(([, y]) => y + dy > h - reach).map(inner),
    ]),
    polygon([...moved(side), ...[...side].reverse().map(inner)]),
  ];
}

/** One stroke of a wide marker: soft waves above and below, slanted ends. */
export function markerStroke(w, h, seed) {
  const rnd = randomFrom(seed);
  const count = Math.max(3, Math.round(w / 60));
  const steps = Array.from({ length: count + 1 }, (_, i) => i / count);
  const top = steps.map((s) => [8 + (w - 12) * s, 2 + rnd() * 5]);
  const low = steps.map((s) => [(w - 10) * s, h - 2 - rnd() * 6]);
  return polygon([...top, ...low.reverse()]);
}
