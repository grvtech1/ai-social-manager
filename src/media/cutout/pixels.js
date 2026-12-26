// Arithmetic on pictures held as rows of numbers: a plane is width * height values, a mask is a plane of 0 and 1. Only
// what the cut-out of him and its check need. Each does what the OpenCV call named beside it does, because the limits in
// check.js were measured with those.

/** One axis of an averaging resize: which source cells each target cell covers, and how much of each. */
function cover(from, to) {
  const start = new Int32Array(to + 1);
  const cell = [];
  const share = [];
  for (let i = 0; i < to; i += 1) {
    const a = (i * from) / to;
    const b = ((i + 1) * from) / to;
    for (let c = Math.floor(a + 1e-9); c < b - 1e-9; c += 1) {
      cell.push(c);
      share.push((Math.min(b, c + 1) - Math.max(a, c)) / (b - a));
    }
    start[i + 1] = cell.length;
  }
  return { start, cell: Int32Array.from(cell), share: Float32Array.from(share) };
}

/**
 * A smaller picture, each pixel the average of what it covers (cv2.resize, INTER_AREA). `data` holds `step` values a
 * pixel, the first `planes` of them are read, through `table` when there is one. The answer: one plane after the other.
 */
export function shrink(data, { width, height, step = 1, planes = 1, table = null }, to) {
  const across = cover(width, to.width);
  const down = cover(height, to.height);
  const size = to.width * to.height;
  const out = new Float32Array(size * planes);
  for (let y = 0; y < to.height; y += 1) {
    for (let r = down.start[y]; r < down.start[y + 1]; r += 1) {
      const row = down.cell[r] * width * step;
      for (let p = 0; p < planes; p += 1) {
        const at = p * size + y * to.width;
        for (let x = 0; x < to.width; x += 1) {
          let sum = 0;
          for (let c = across.start[x]; c < across.start[x + 1]; c += 1) {
            const value = data[row + across.cell[c] * step + p];
            sum += (table ? table[value] : value) * across.share[c];
          }
          out[at + x] += sum * down.share[r];
        }
      }
    }
  }
  return out;
}

/** One axis of a smooth enlargement: the two source cells of each target cell and how far it lies towards the second. */
export function between(from, to) {
  const low = new Int32Array(to);
  const high = new Int32Array(to);
  const part = new Float32Array(to);
  for (let i = 0; i < to; i += 1) {
    const at = Math.min(from - 1, Math.max(0, ((i + 0.5) * from) / to - 0.5));
    low[i] = Math.floor(at);
    high[i] = Math.min(from - 1, low[i] + 1);
    part[i] = at - low[i];
  }
  return { low, high, part };
}

/** A plane at another size, smooth between its pixels (cv2.resize, INTER_LINEAR). */
export function enlarge(plane, from, to) {
  const across = between(from.width, to.width);
  const down = between(from.height, to.height);
  const out = new Float32Array(to.width * to.height);
  for (let y = 0; y < to.height; y += 1) {
    const top = down.low[y] * from.width;
    const low = down.high[y] * from.width;
    for (let x = 0; x < to.width; x += 1) {
      const a = across.low[x];
      const b = across.high[x];
      const upper = plane[top + a] + (plane[top + b] - plane[top + a]) * across.part[x];
      const lower = plane[low + a] + (plane[low + b] - plane[low + a]) * across.part[x];
      out[y * to.width + x] = upper + (lower - upper) * down.part[y];
    }
  }
  return out;
}

function bell(sigma) {
  const half = Math.round(sigma * 8 + 1) >> 1; // eight sigmas wide, as OpenCV takes for float pictures
  const weights = Float64Array.from({ length: 2 * half + 1 }, (_, i) => Math.exp(-((i - half) ** 2) / (2 * sigma * sigma)));
  const all = weights.reduce((a, w) => a + w, 0);
  return { half, weights: weights.map((w) => w / all) };
}

/** Index i of a row of n, mirrored at both ends as often as needed (BORDER_REFLECT_101). */
function mirrored(i, n) {
  if (n === 1) return 0;
  const period = 2 * (n - 1);
  const at = ((i % period) + period) % period;
  return at < n ? at : period - at;
}

/** A plane made soft (cv2.GaussianBlur). `down`: the sigma from row to row when it is not the same as along a row. */
export function blur(plane, { width, height }, sigma, down = sigma) {
  const across = bell(sigma);
  const long = new Float32Array(width + 2 * across.half);
  const middle = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < long.length; x += 1) long[x] = plane[row + mirrored(x - across.half, width)];
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = 0; k < across.weights.length; k += 1) sum += long[x + k] * across.weights[k];
      middle[row + x] = sum;
    }
  }
  const { half, weights } = bell(down);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let k = 0; k < weights.length; k += 1) {
      const from = mirrored(y + k - half, height) * width;
      const w = weights[k];
      for (let x = 0; x < width; x += 1) out[row + x] += middle[from + x] * w;
    }
  }
  return out;
}

/** Sums of a plane from its first corner, one row and column wider: any box of it is then four look-ups (countIn). */
export function sums(plane, { width, height }) {
  const wide = width + 1;
  const out = new Float64Array(wide * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += plane[y * width + x];
      out[(y + 1) * wide + x + 1] = out[y * wide + x + 1] + row;
    }
  }
  return out;
}

/** The sum of the box that reaches `half` pixels to each side of (x, y); outside the picture there is nothing. */
export function countIn(table, { width, height }, x, y, half) {
  const wide = width + 1;
  const left = Math.max(0, x - half);
  const right = Math.min(width, x + half + 1);
  const top = Math.max(0, y - half) * wide;
  const low = Math.min(height, y + half + 1) * wide;
  return table[low + right] - table[low + left] - table[top + right] + table[top + left];
}

/** The mask with every pixel under a round brush of radius r around a set one set too (cv2.dilate, MORPH_ELLIPSE). */
export function grown(mask, { width, height }, r) {
  const wide = width + 1;
  const before = new Int32Array(wide * height); // how many are set left of x in its row
  const used = new Uint8Array(height);
  for (let y = 0; y < height; y += 1) {
    let count = 0;
    for (let x = 0; x < width; x += 1) {
      count += mask[y * width + x];
      before[y * wide + x + 1] = count;
    }
    used[y] = count > 0 ? 1 : 0;
  }
  const out = new Uint8Array(width * height);
  for (let dy = -r; dy <= r; dy += 1) {
    const reach = Math.round(Math.sqrt(r * r - dy * dy));
    for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y += 1) {
      if (!used[y + dy]) continue;
      const row = (y + dy) * wide;
      for (let x = 0; x < width; x += 1) {
        if (before[row + Math.min(width, x + reach + 1)] > before[row + Math.max(0, x - reach)]) out[y * width + x] = 1;
      }
    }
  }
  return out;
}

const turned = (mask) => mask.map((v) => 1 - v);

/** What is left of the mask when the brush eats its edge (cv2.erode). The picture's own border eats nothing. */
export const shrunk = (mask, size, r) => turned(grown(turned(mask), size, r));

/** The mask without anything the brush does not fit into (cv2.morphologyEx, MORPH_OPEN). */
export function opened(mask, size, r) {
  const kept = shrunk(mask, size, r);
  return kept.includes(1) ? grown(kept, size, r) : kept;
}

const NEAR = [1, 1.4, 2.1969]; // straight, diagonal, a knight's move (cv2.DIST_L2 with a 5 x 5 mask)

/** How far each pixel is from the nearest set pixel of the mask, 0 on it (cv2.distanceTransform). */
export function distanceTo(mask, { width, height }) {
  const wide = width + 4;
  const far = new Float32Array(wide * (height + 4)).fill(1e6);
  const at = (x, y) => (y + 2) * wide + x + 2;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mask[y * width + x]) far[at(x, y)] = 0;
  const [a, b, c] = NEAR;
  const pass = (i, s) => { // s = 1: what lies before the pixel, s = -1: what lies after it
    const one = s * wide;
    const straight = Math.min(far[i - s], far[i - one]) + a;
    const diagonal = Math.min(far[i - one - s], far[i - one + s]) + b;
    const knight = Math.min(far[i - 2 * one - s], far[i - 2 * one + s], far[i - one - 2 * s], far[i - one + 2 * s]) + c;
    const best = Math.min(straight, diagonal, knight);
    if (best < far[i]) far[i] = best;
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) pass(at(x, y), 1);
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) pass(at(x, y), -1);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) out.set(far.subarray(at(0, y), at(width, y)), y * width);
  return out;
}

/** The set pixels that do not hang together with the mask's largest piece (cv2.connectedComponents, 8 neighbours). */
export function loose(mask, { width, height }) {
  const runs = []; // { from, to (last), parent, size }
  const root = (k) => { let r = k; while (runs[r].parent !== r) r = runs[r].parent; return r; };
  const join = (a, b) => {
    const [x, y] = [root(a), root(b)];
    if (x === y) return;
    runs[y].parent = x;
    runs[x].size += runs[y].size;
  };
  let above = [0, 0]; // the runs of the row before: [first, end)
  for (let y = 0; y < height; y += 1) {
    const first = runs.length;
    let up = above[0];
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      const from = x;
      while (x + 1 < width && mask[y * width + x + 1]) x += 1;
      const me = runs.push({ from: y * width + from, to: y * width + x, parent: runs.length, size: x - from + 1 }) - 1;
      const row = (y - 1) * width;
      while (up < above[1] && runs[up].to - row < from - 1) up += 1;
      for (let k = up; k < above[1] && runs[k].from - row <= x + 1; k += 1) join(k, me);
    }
    above = [first, runs.length];
  }
  const out = new Uint8Array(width * height);
  const roots = runs.map((_, k) => root(k));
  const main = roots.reduce((best, r) => (best < 0 || runs[r].size > runs[best].size ? r : best), -1);
  runs.forEach((run, k) => { if (roots[k] !== main) out.fill(1, run.from, run.to + 1); });
  return out;
}
