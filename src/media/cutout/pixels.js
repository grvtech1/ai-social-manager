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

/** The weights of a bell from its middle outwards; it is the same to both sides. */
function bell(sigma) {
  const half = Math.round(sigma * 8 + 1) >> 1; // eight sigmas wide, as OpenCV takes for float pictures
  const side = Array.from({ length: half + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)));
  const all = 2 * side.reduce((sum, w) => sum + w, 0) - 1;
  return { half, weights: Float64Array.from(side, (w) => w / all) };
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
      const at = x + across.half;
      let sum = long[at] * across.weights[0];
      for (let k = 1; k <= across.half; k += 1) sum += (long[at - k] + long[at + k]) * across.weights[k];
      middle[row + x] = sum;
    }
  }
  const { half, weights } = bell(down);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) out[row + x] = middle[row + x] * weights[0];
    for (let k = 1; k <= half; k += 1) {
      const up = mirrored(y - k, height) * width;
      const low = mirrored(y + k, height) * width;
      const w = weights[k];
      for (let x = 0; x < width; x += 1) out[row + x] += (middle[up + x] + middle[low + x]) * w;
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

/** A mask of `count` pixels: 1 where test(i) holds. (Uint8Array.from does the same, ten times slower.) */
export function marked(count, test) {
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) if (test(i)) out[i] = 1;
  return out;
}

/** Every run of pixels that are `value` painted with a round brush of radius r (its rows as cv2.MORPH_ELLIPSE has them). */
function brushed(mask, { width, height }, r, value) {
  const reach = Array.from({ length: 2 * r + 1 }, (_, i) => Math.round(Math.sqrt(r * r - (i - r) ** 2)));
  const out = new Uint8Array(width * height).fill(1 - value);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x] !== value) continue;
      const from = x;
      while (x + 1 < width && mask[row + x + 1] === value) x += 1;
      for (let dy = Math.max(-r, -y); dy <= Math.min(r, height - 1 - y); dy += 1) {
        const at = row + dy * width;
        out.fill(value, at + Math.max(0, from - reach[dy + r]), at + Math.min(width, x + reach[dy + r] + 1));
      }
    }
  }
  return out;
}

/** The mask with everything the brush touches from a set pixel set too (cv2.dilate). */
export const grown = (mask, size, r) => brushed(mask, size, r, 1);

/** What is left of the mask when the brush eats its edge (cv2.erode). The picture's own border eats nothing. */
export const shrunk = (mask, size, r) => brushed(mask, size, r, 0);

/** The mask without anything the brush does not fit into (cv2.morphologyEx, MORPH_OPEN). */
export function opened(mask, size, r) {
  const kept = shrunk(mask, size, r);
  return kept.includes(1) ? grown(kept, size, r) : kept;
}

/**
 * How far each pixel is from the nearest one of the other kind: for a set pixel how deep it lies in the mask, for the
 * others how far from it (cv2.distanceTransform of both, DIST_L2 with a 5 x 5 mask: straight, diagonal, a knight's move).
 */
export function depth(mask, { width, height }) {
  const wide = width + 4;
  const kind = new Uint8Array(wide * (height + 4)).fill(2); // 2: outside the picture, never near
  const far = new Float32Array(wide * (height + 4)).fill(1e6);
  for (let y = 0; y < height; y += 1) kind.set(mask.subarray(y * width, (y + 1) * width), (y + 2) * wide + 2);
  for (const s of [1, -1]) { // first what lies before each pixel, then what lies after it
    const one = s * wide;
    const around = Int32Array.of(-s, -one, -one - s, -one + s, -2 * one - s, -2 * one + s, -one - 2 * s, -one + 2 * s);
    const cost = Float64Array.of(1, 1, 1.4, 1.4, 2.1969, 2.1969, 2.1969, 2.1969);
    for (let row = 0; row < height; row += 1) {
      let i = ((s > 0 ? row : height - 1 - row) + 2) * wide + (s > 0 ? 2 : width + 1);
      for (let n = 0; n < width; n += 1, i += s) {
        const other = 1 - kind[i];
        let best = far[i];
        for (let k = 0; k < 8 && best > 1; k += 1) {
          const j = i + around[k];
          const there = (kind[j] === other ? 0 : far[j]) + cost[k];
          if (there < best) best = there;
        }
        far[i] = best;
      }
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) out.set(far.subarray((y + 2) * wide + 2, (y + 2) * wide + 2 + width), y * width);
  return out;
}

/**
 * The set pixels that do not hang together with the mask's largest piece (cv2.connectedComponents, 8 neighbours). `cut`: the
 * picture goes on below the mask, so what reaches its last row may hang together there and is not loose.
 */
export function loose(mask, { width, height }, cut = false) {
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
  const held = new Set([main, ...(cut ? roots.slice(above[0], above[1]) : [])]);
  runs.forEach((run, k) => { if (!held.has(roots[k])) out.fill(1, run.from, run.to + 1); });
  return out;
}
