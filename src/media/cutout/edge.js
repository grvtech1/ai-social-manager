// Says without the wall whether a cut-out goes through him: his true outline lies on an edge of the picture, one that cuts a
// hole into him or an arm off has the same clothes on both sides. For the part of a print that has a chair or a desk beside
// him: nobody can tell from the empty wall what of that is him.
import { blur, countIn, sums } from './pixels.js';

const REACH = 7; // pixels to each side of his outline: past the camera's own soft edge
const NO_EDGE = 6; // levels: the folds of one shirt differ by about as much
const HALF = 48; // of the 97 pixels wide window his outline is looked at in
const SHORT = 140; // pixels of it on both sides: with less of it in a window nothing is said about it

/** How much the picture changes across his outline at (x, y): the most of its three colours, a few pixels to each side. */
function changeAt(planes, { width, height }, x, y, [dx, dy]) {
  const line = Array.from({ length: 2 * REACH + 1 }, (_, k) => {
    const [u, v] = [Math.round(x + (k - REACH) * dx), Math.round(y + (k - REACH) * dy)];
    return Math.min(height - 1, Math.max(0, v)) * width + Math.min(width - 1, Math.max(0, u));
  });
  const change = Math.max(...planes.map((plane) => { const seen = line.map((i) => plane[i]); return Math.max(...seen) - Math.min(...seen); }));
  return { change, outside: line[0], inside: line[2 * REACH] };
}

/**
 * The most of his outline around one place, in percent, that has no edge of the picture under it. `picture`: RGBA, `solid`: a
 * mask of him, `far`: its depth, `from`: the first row that counts.
 */
export function throughHim(picture, parts, { width, height: rows }, from) {
  const above = Math.max(0, from - HALF - 3 * REACH); // higher rows say nothing about what counts
  const size = { width, height: rows - above };
  const { height } = size;
  const [solid, far] = [parts.solid, parts.far].map((plane) => plane.subarray(above * width));
  const planes = [0, 1, 2].map((p) => {
    const plane = new Float32Array(solid.length);
    for (let i = 0, at = 4 * above * width + p; i < plane.length; i += 1, at += 4) plane[i] = picture[at];
    return blur(plane, size, 2);
  });
  const hill = blur(new Float32Array(solid), size, 3); // rises from the outside into him
  const [line, bare] = [new Uint8Array(solid.length), new Uint8Array(solid.length)];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (far[i] >= 1.5) continue;
      const [dx, dy] = [hill[i + 1] - hill[i - 1], hill[i + width] - hill[i - width]];
      const steep = Math.hypot(dx, dy);
      if (steep < 1e-4) continue;
      const { change, outside, inside } = changeAt(planes, size, x, y, [dx / steep, dy / steep]);
      if (!solid[inside] || solid[outside]) continue; // a finger, or the side of the picture
      line[i] = 1;
      if (change <= NO_EDGE) bare[i] = 1;
    }
  }
  const [all, without] = [sums(line, size), sums(bare, size)];
  let most = 0;
  for (let y = from - above; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!line[y * width + x]) continue;
      const n = countIn(all, size, x, y, HALF);
      if (n > SHORT) most = Math.max(most, countIn(without, size, x, y, HALF) / n);
    }
  }
  return Math.round(100 * most);
}
