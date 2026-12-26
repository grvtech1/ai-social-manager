// How far a hand-held or nudged camera moved between two pictures, to a fraction of a pixel, from what is behind him: phase
// correlation, as cv2.phaseCorrelate with a Hanning window. Only the top of the picture is compared, where the wall is.

/** The turns and the reading order of a Fourier transform of n values (n a power of two). */
function plan(n) {
  const order = new Uint32Array(n);
  for (let i = 1; i < n; i += 1) order[i] = (order[i >> 1] >> 1) | (i & 1 ? n >> 1 : 0);
  const cos = Float64Array.from({ length: n >> 1 }, (_, i) => Math.cos((2 * Math.PI * i) / n));
  const sin = Float64Array.from({ length: n >> 1 }, (_, i) => -Math.sin((2 * Math.PI * i) / n));
  return { n, order, cos, sin };
}

/** The transform of re + i im, in place. */
function transform(re, im, { n, order, cos, sin }) {
  for (let i = 0; i < n; i += 1) {
    const j = order[i];
    if (j <= i) continue;
    const [r, m] = [re[i], im[i]];
    re[i] = re[j];
    im[i] = im[j];
    re[j] = r;
    im[j] = m;
  }
  for (let half = 1; half < n; half *= 2) {
    const step = n / (2 * half);
    for (let from = 0; from < n; from += 2 * half) {
      for (let k = 0; k < half; k += 1) {
        const a = from + k;
        const b = a + half;
        const c = cos[k * step];
        const s = sin[k * step];
        const r = re[b] * c - im[b] * s;
        const m = re[b] * s + im[b] * c;
        re[b] = re[a] - r;
        im[b] = im[a] - m;
        re[a] += r;
        im[a] += m;
      }
    }
  }
}

/** The same down every column at once: whole rows are combined, which is several times faster than column by column. */
function transformDown(re, im, cols, { n, order, cos, sin }) {
  for (const plane of [re, im]) {
    for (let y = 0; y < n; y += 1) {
      if (order[y] <= y) continue;
      const row = plane.slice(y * cols, (y + 1) * cols);
      plane.copyWithin(y * cols, order[y] * cols, (order[y] + 1) * cols);
      plane.set(row, order[y] * cols);
    }
  }
  for (let half = 1; half < n; half *= 2) {
    const step = n / (2 * half);
    for (let from = 0; from < n; from += 2 * half) {
      for (let k = 0; k < half; k += 1) {
        const c = cos[k * step];
        const s = sin[k * step];
        const end = (from + k + 1) * cols;
        for (let a = end - cols, b = a + half * cols; a < end; a += 1, b += 1) {
          const r = re[b] * c - im[b] * s;
          const m = re[b] * s + im[b] * c;
          re[b] = re[a] - r;
          im[b] = im[a] - m;
          re[a] += r;
          im[a] += m;
        }
      }
    }
  }
}

/** The transform of a whole picture (cols x rows), rows first. */
function transform2d(re, im, cols, rows) {
  const across = plan(cols);
  for (let y = 0; y < rows; y += 1) transform(re.subarray(y * cols, (y + 1) * cols), im.subarray(y * cols, (y + 1) * cols), across);
  transformDown(re, im, cols, plan(rows));
}

const window = (n) => Float64Array.from({ length: n }, (_, i) => Math.sin((Math.PI * i) / (n - 1)));

/** A grey picture made ready to be compared: { cols, rows, re, im }. Its middle is used, up to a power of two wide. */
export function view(grey, { width, height }) {
  const cols = 2 ** Math.floor(Math.log2(width));
  const rows = 2 ** Math.ceil(Math.log2(height));
  const left = (width - cols) >> 1;
  const across = window(cols);
  const down = window(height);
  const re = new Float64Array(cols * rows);
  const im = new Float64Array(cols * rows);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < cols; x += 1) re[y * cols + x] = grey[y * width + left + x] * across[x] * down[y];
  transform2d(re, im, cols, rows);
  return { cols, rows, re, im };
}

/**
 * Where `after` lies against `before` (two views of the same size): what was at (x, y) is now at (x + dx, y + dy).
 * `response`: how sure it is, 1 = the same picture moved, near 0 = two pictures that have nothing in common.
 */
export function cameraShift(before, after) {
  const { cols, rows } = before;
  const re = new Float64Array(cols * rows);
  const im = new Float64Array(cols * rows);
  for (let i = 0; i < re.length; i += 1) {
    // before * conj(after), only its direction; the conjugate of it, so that one more forward transform goes back
    const r = before.re[i] * after.re[i] + before.im[i] * after.im[i];
    const m = before.im[i] * after.re[i] - before.re[i] * after.im[i];
    const size = Math.sqrt(r * r + m * m) + 1e-12;
    re[i] = r / size;
    im[i] = -m / size;
  }
  transform2d(re, im, cols, rows);
  let peak = 0;
  for (let i = 1; i < re.length; i += 1) if (re[i] > re[peak]) peak = i;
  const [px, py] = [peak % cols, Math.floor(peak / cols)];
  let sum = 0;
  let sx = 0;
  let sy = 0;
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const value = re[((py + dy + rows) % rows) * cols + ((px + dx + cols) % cols)];
      sum += value;
      sx += value * dx;
      sy += value * dy;
    }
  }
  const signed = (at, n) => (at >= n / 2 ? at - n : at);
  const fine = (part) => (Math.abs(sum) > 1e-9 ? part / sum : 0);
  return { dx: -(signed(px, cols) + fine(sx)), dy: -(signed(py, rows) + fine(sy)), response: sum / re.length };
}
