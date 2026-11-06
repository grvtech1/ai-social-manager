// img.mjs - decode PNG/JPEG through ffmpeg (no image library needed) and compare two frames.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from './paths.mjs';

/** Buffer | file path -> { w, h, rgb } (rgb24) */
export function decodeRgb(src, w = 1080, h = 1920) {
  const input = Buffer.isBuffer(src) || src instanceof Uint8Array ? Buffer.from(src) : fs.readFileSync(src);
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input, maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('ffmpeg decode failed: ' + r.stderr.toString().slice(0, 200));
  if (r.stdout.length !== w * h * 3) throw new Error(`decoded ${r.stdout.length} bytes, expected ${w * h * 3} (${w}x${h})`);
  return { w, h, rgb: r.stdout };
}

/** mean abs diff (0-255, all channels), max channel diff, and % of pixels whose largest channel diff exceeds `thr` */
export function diffStats(a, b, thr = 8, rows = null) {
  const n = a.w * a.h, [y0, y1] = rows || [0, a.h];
  let sum = 0, mx = 0, over = 0, cnt = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < a.w; x++) {
      const o = (y * a.w + x) * 3;
      const d0 = Math.abs(a.rgb[o] - b.rgb[o]), d1 = Math.abs(a.rgb[o + 1] - b.rgb[o + 1]), d2 = Math.abs(a.rgb[o + 2] - b.rgb[o + 2]);
      sum += d0 + d1 + d2; const m = Math.max(d0, d1, d2); if (m > mx) mx = m; if (m > thr) over++; cnt++;
    }
  }
  return { meanAbs: +(sum / (cnt * 3)).toFixed(3), maxDiff: mx, pctOver8: +(100 * over / cnt).toFixed(3), pixels: n };
}
