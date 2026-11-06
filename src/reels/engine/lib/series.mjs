// series.mjs - the 10 fps / 90x160 luma series every motion metric reads (same chain as tools/qc/muse-eval.py: fps=10, scale 90x160, Y plane).
//   m[i]  = mean |Y(i+1) - Y(i)|                      (0-255 scale; what muse-eval calls motion)
//   mz[i] = mean |Z(i+1) - Z(i)|, Z = (Y - mean) / std  (units of std; a brightness / contrast change of the WHOLE frame gives ~0, new content gives > 0.1)
//   means[k] = mean luma of sample k (0-255): review.mjs flags one-sample jumps (hard light/dark flips)
//   first / last = the Y plane of the first / last sample, so the step ACROSS a segment boundary is not lost (it used to be: a cut on a window
//   boundary vanished from both neighbours' series, which is how the engine read 38/min on 64-80 s while muse-eval read 41).
import { decodeRaw } from './ff.mjs';

export const MW = 90, MH = 160;

function stats(buf, off, n) {
  let s = 0, s2 = 0;
  for (let i = 0; i < n; i++) { const v = buf[off + i]; s += v; s2 += v * v; }
  const mean = s / n;
  return { mean, std: Math.max(1, Math.sqrt(Math.max(0, s2 / n - mean * mean))) };
}

/** step between two Y planes (arrays or views of equal length) */
export function step(a, b) {
  const n = a.length, sa = stats(a, 0, n), sb = stats(b, 0, n);
  let d = 0, dz = 0;
  for (let i = 0; i < n; i++) { d += Math.abs(b[i] - a[i]); dz += Math.abs((b[i] - sb.mean) / sb.std - (a[i] - sa.mean) / sa.std); }
  return { m: d / n, mz: dz / n };
}

export function lumaSeries(file, { ss = 0, t = null, crop = null } = {}) {
  const win = crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},` : '';
  const [w, h] = crop ? [crop.w / 10, crop.h / 10] : [MW, MH];
  const buf = decodeRaw(file, `${win}fps=10,scale=${w}:${h}`, 'yuv420p', ['-ss', String(ss), ...(t ? ['-t', String(t)] : [])]);
  const px = w * h, fsz = px + 2 * Math.ceil(w / 2) * Math.ceil(h / 2), n = Math.floor(buf.length / fsz);   // odd crop sizes (a 540x960 preview crop is 34x31) have rounded-up chroma planes
  const m = new Float32Array(Math.max(0, n - 1)), mz = new Float32Array(Math.max(0, n - 1)), means = new Float32Array(n);
  let prev = n > 0 ? stats(buf, 0, px) : null;
  if (prev) means[0] = prev.mean;
  for (let k = 1; k < n; k++) {
    const cur = stats(buf, k * fsz, px), a = (k - 1) * fsz, b = k * fsz;
    let d = 0, dz = 0;
    for (let i = 0; i < px; i++) { d += Math.abs(buf[b + i] - buf[a + i]); dz += Math.abs((buf[b + i] - cur.mean) / cur.std - (buf[a + i] - prev.mean) / prev.std); }
    m[k - 1] = d / px; mz[k - 1] = dz / px; means[k] = cur.mean; prev = cur;
  }
  const plane = (k) => Uint8Array.from(buf.subarray(k * fsz, k * fsz + px));
  return { m, mz, means, n, first: n ? plane(0) : null, last: n ? plane(n - 1) : null };
}

export const toB64 = (u8) => Buffer.from(u8).toString('base64');
export const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
