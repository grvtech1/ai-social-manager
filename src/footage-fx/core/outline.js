// His outline as a simple shape, from the app's two boxes of him: [his head, everything under his chin]. Used to lay
// words and pages out behind him, and as the rough stand-in where there is no cut-out yet. Pure, px of 1080 x 1920.

/** How far to the side of his middle he reaches at height y, or 0 above him. */
function reach([head, below], y) {
  const [middle, chin] = [head.y + head.h / 2, head.y + head.h];
  const half = head.w / 2;
  if (y < head.y) return 0;
  const round = y <= chin ? half * Math.sqrt(Math.max(0, 1 - ((y - middle) / (head.h / 2)) ** 2)) : 0;
  if (y < middle) return round;
  // his neck fills in under the widest part of the head, then the shoulders open out below the chin
  const neck = head.w * 0.36;
  if (y <= chin) return Math.max(round, neck);
  const most = Math.min(below.w / 2, head.w * 1.15);
  const open = Math.min(1, (y - chin) / (head.h * 0.45));
  return neck + (most - neck) * Math.sqrt(open);
}

/** How far the point (x, y) is inside him, in px sideways; negative outside. */
export const depth = (outline, x, y) => {
  const [head] = outline;
  const wide = reach(outline, y);
  return wide > 0 ? wide - Math.abs(x - (head.x + head.w / 2)) : -1e4;
};

const COLUMNS = 5;
const ROWS = 7;

/** The share of a box that he stands in front of, 0 to 1. */
export function hidden(outline, { x, y, w, h }) {
  let inside = 0;
  for (let i = 0; i < COLUMNS; i += 1) {
    for (let j = 0; j < ROWS; j += 1) {
      if (depth(outline, x + (w * (i + 0.5)) / COLUMNS, y + (h * (j + 0.5)) / ROWS) > 0) inside += 1;
    }
  }
  return inside / (COLUMNS * ROWS);
}

const SOFT = 24; // px of the rough shape's soft edge

/**
 * The rough cut-out of the live picture while there is no real one: one byte a pixel at width x height, 255 inside the
 * shape, soft at its edge.
 */
export function roughCutOut(outline, width, height) {
  const scale = 1080 / width;
  const made = new Uint8Array(width * height);
  const centre = outline[0].x + outline[0].w / 2;
  for (let row = 0; row < height; row += 1) {
    const wide = reach(outline, (row + 0.5) * scale);
    if (wide <= 0) continue;
    for (let column = 0; column < width; column += 1) {
      const inside = wide - Math.abs((column + 0.5) * scale - centre);
      if (inside > -SOFT / 2) made[row * width + column] = Math.round(255 * Math.min(1, inside / SOFT + 0.5));
    }
  }
  return made;
}
