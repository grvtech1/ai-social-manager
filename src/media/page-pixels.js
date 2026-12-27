// Pixels of a page B-roll frame (page-motion.js draws with these): the captured still decoded once,
// private details pixelated and filled-in fields emptied in it, a half-size copy for zoomed-out
// frames, the page sampled through the camera into the card, premultiplied overlays and the
// highlighter. Plain loops over RGBA buffers: the same on the laptop and in the cloud render.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import { Resvg } from '@resvg/resvg-js';
import { fontPaths } from './fonts.js';
import { locateFfmpeg } from './ffmpeg.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';
import { AppError } from '../core/errors.js';

const MARKER = [255, 214, 10]; // highlighter yellow, multiplied into the page (text stays dark)
const MARKER_STRENGTH = 0.78;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

const RESVG = () => ({ fitTo: { mode: 'original' }, font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' } });

/** An SVG drawn to premultiplied RGBA. */
export function draw(svg) {
  const img = new Resvg(svg, RESVG()).render();
  return { rgba: img.pixels, w: img.width, h: img.height };
}

/** Width and height of a PNG from its header. */
export function pngSize(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(24);
    fs.readSync(fd, b, 0, 24, 0);
    if (b[0] !== 0x89 || b.toString('ascii', 1, 4) !== 'PNG') throw new AppError('invalid', 'The page still is not a PNG');
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  } finally {
    fs.closeSync(fd);
  }
}

/** Raw RGBA of a still, decoded by FFmpeg. */
export function decodeRgba(file, { w, h }) {
  assertJobActive();
  return new Promise((resolve, reject) => {
    const child = behind(spawn(locateFfmpeg().ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { windowsHide: true }));
    const chunks = [];
    let err = '';
    const signal = jobSignal();
    const abort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => reject(new AppError('media_spawn_failed', `Could not start ffmpeg: ${e.message}`)));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(signal.reason);
      const buf = Buffer.concat(chunks);
      // FFmpeg's own words name files on this PC: the message stays plain (it can reach the phone).
      if (code !== 0 || buf.length !== w * h * 4) return reject(new AppError('media_failed', `Could not read the page still (FFmpeg exit ${code}): capture the page again`, { hint: err ? 'The capture file looks damaged.' : null }));
      resolve(buf);
    });
  });
}

/** A mosaic over a box (pixels): private details stay unreadable, clearly on purpose. */
export function mosaic(rgba, W, H, [x, y, w, h], cell) {
  const x0 = clamp(Math.floor(x), 0, W);
  const y0 = clamp(Math.floor(y), 0, H);
  const x1 = clamp(Math.ceil(x + w), 0, W);
  const y1 = clamp(Math.ceil(y + h), 0, H);
  for (let by = y0; by < y1; by += cell) {
    for (let bx = x0; bx < x1; bx += cell) {
      const ex = Math.min(x1, bx + cell);
      const ey = Math.min(y1, by + cell);
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = by; yy < ey; yy += 1) {
        for (let xx = bx; xx < ex; xx += 1) {
          const o = (yy * W + xx) * 4;
          r += rgba[o];
          g += rgba[o + 1];
          b += rgba[o + 2];
          n += 1;
        }
      }
      r = Math.round(r / n);
      g = Math.round(g / n);
      b = Math.round(b / n);
      for (let yy = by; yy < ey; yy += 1) {
        for (let xx = bx; xx < ex; xx += 1) {
          const o = (yy * W + xx) * 4;
          rgba[o] = r;
          rgba[o + 1] = g;
          rgba[o + 2] = b;
        }
      }
    }
  }
}

// A box is flat (nothing to hide in it) when this share of its pixels is this close to its middle colour, judged
// outside the page's own words, and no small tile of it has more than TILE_OFF of other colours (one line of small
// print in a large plain picture). With less than PICTURE_SEEN of the box outside the words there is nothing to judge by.
const FLAT_SHARE = 0.995;
const FLAT_SPREAD = 12;
const TILE_OFF = 0.05;
const PICTURE_SEEN = 0.2;

const clip = (W, H, [x, y, w, h]) => ({ x0: clamp(Math.floor(x), 0, W), y0: clamp(Math.floor(y), 0, H), x1: clamp(Math.ceil(x + w), 0, W), y1: clamp(Math.ceil(y + h), 0, H) });

/**
 * False when the box (pixels) is nearly one colour everywhere outside `words` (boxes, pixels): a video or canvas
 * behind a headline with no picture in it. Anything else, and a box that is almost all words, counts as a picture.
 * `tile` = the side of the small tiles, pixels.
 */
export function hasPicture(rgba, W, H, box, words, tile) {
  const { x0, y0, x1, y1 } = clip(W, H, box);
  const size = (x1 - x0) * (y1 - y0);
  if (size <= 0) return false;
  const inWord = new Uint8Array(size);
  for (const word of words) {
    const c = clip(W, H, word);
    const from = Math.max(x0, c.x0) - x0;
    const to = Math.min(x1, c.x1) - x0;
    if (to <= from) continue;
    for (let y = Math.max(y0, c.y0); y < Math.min(y1, c.y1); y += 1) inWord.fill(1, (y - y0) * (x1 - x0) + from, (y - y0) * (x1 - x0) + to);
  }
  const counts = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const each = (fn) => {
    for (let y = y0, i = 0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1, i += 1) if (!inWord[i]) fn((y * W + x) * 4, x, y);
    }
  };
  let seen = 0;
  each((o) => { seen += 1; for (let c = 0; c < 3; c += 1) counts[c][rgba[o + c]] += 1; });
  if (seen < size * PICTURE_SEEN) return true;
  const middle = counts.map((hist) => { let v = 0; for (let n = hist[0]; n * 2 < seen; n += hist[v]) v += 1; return v; });
  const across = Math.ceil((x1 - x0) / tile);
  const tiles = across * Math.ceil((y1 - y0) / tile);
  const judged = new Uint32Array(tiles);
  const off = new Uint32Array(tiles);
  let others = 0;
  each((o, x, y) => {
    const t = Math.floor((y - y0) / tile) * across + Math.floor((x - x0) / tile);
    judged[t] += 1;
    if (middle.some((m, c) => Math.abs(rgba[o + c] - m) > FLAT_SPREAD)) { off[t] += 1; others += 1; }
  });
  // A tile mostly under words has too little left to say anything by itself.
  return others > seen * (1 - FLAT_SHARE) || off.some((n, t) => judged[t] >= (tile * tile) / 4 && n > judged[t] * TILE_OFF);
}

/**
 * After mosaic(rgba, ..., box, cell): every whole block that touches one of `keeps` (boxes, pixels) is put back from
 * `original`, so a line he marked stays readable with no crumbs of half letters beside it.
 */
export function unmosaic(rgba, original, W, H, box, cell, keeps) {
  const { x0, y0, x1, y1 } = clip(W, H, box);
  for (const keep of keeps) {
    const k = clip(W, H, keep);
    if (k.x1 <= k.x0 || k.y1 <= k.y0) continue;
    const first = (from, at) => from + Math.max(0, Math.floor((at - from) / cell)) * cell;
    for (let by = first(y0, k.y0); by < Math.min(y1, k.y1); by += cell) {
      for (let bx = first(x0, k.x0); bx < Math.min(x1, k.x1); bx += cell) {
        if (bx + cell <= k.x0 || by + cell <= k.y0) continue;
        for (let y = by; y < Math.min(y1, by + cell); y += 1) original.copy(rgba, (y * W + bx) * 4, (y * W + bx) * 4, (y * W + Math.min(x1, bx + cell)) * 4);
      }
    }
  }
}

/** A filled-in form field emptied again (white inside its border). */
export function cover(rgba, W, H, [x, y, w, h], inset) {
  const x0 = clamp(Math.ceil(x + inset), 0, W);
  const y0 = clamp(Math.ceil(y + inset), 0, H);
  const x1 = clamp(Math.floor(x + w - inset), 0, W);
  const y1 = clamp(Math.floor(y + h - inset), 0, H);
  for (let yy = y0; yy < y1; yy += 1) rgba.fill(255, (yy * W + x0) * 4, (yy * W + x1) * 4);
}

/** Half size (2×2 box filter): sampled when zoomed out, so small text does not shimmer. */
export function halfSize(rgba, W, H) {
  const w = Math.max(1, W >> 1);
  const h = Math.max(1, H >> 1);
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const r0 = (y * 2) * W;
    const r1 = Math.min(H - 1, y * 2 + 1) * W;
    for (let x = 0; x < w; x += 1) {
      const a = (r0 + x * 2) * 4;
      const b = (r0 + Math.min(W - 1, x * 2 + 1)) * 4;
      const c = (r1 + x * 2) * 4;
      const d = (r1 + Math.min(W - 1, x * 2 + 1)) * 4;
      const o = (y * w + x) * 4;
      out[o] = (rgba[a] + rgba[b] + rgba[c] + rgba[d] + 2) >> 2;
      out[o + 1] = (rgba[a + 1] + rgba[b + 1] + rgba[c + 1] + rgba[d + 1] + 2) >> 2;
      out[o + 2] = (rgba[a + 2] + rgba[b + 2] + rgba[c + 2] + rgba[d + 2] + 2) >> 2;
      out[o + 3] = 255;
    }
  }
  return { rgba: out, w, h };
}

/** Premultiplied `src` (sw×sh) over `dst` (W×H) at (ox, oy), times `alpha`, inside `clip` (x0, y0, x1, y1). */
export function over(dst, W, H, src, sw, sh, ox, oy, alpha = 1, clip = null) {
  const cx0 = Math.max(0, ox, clip ? clip[0] : 0);
  const cy0 = Math.max(0, oy, clip ? clip[1] : 0);
  const cx1 = Math.min(W, ox + sw, clip ? clip[2] : W);
  const cy1 = Math.min(H, oy + sh, clip ? clip[3] : H);
  const a = Math.round(clamp(alpha) * 256);
  for (let y = cy0; y < cy1; y += 1) {
    let s = ((y - oy) * sw + (cx0 - ox)) * 4;
    let d = (y * W + cx0) * 4;
    for (let x = cx0; x < cx1; x += 1, s += 4, d += 4) {
      const sa = a === 256 ? src[s + 3] : (src[s + 3] * a) >> 8;
      if (sa === 0) continue;
      const k = 255 - sa;
      if (a === 256) {
        dst[d] = src[s] + ((dst[d] * k + 127) / 255 | 0);
        dst[d + 1] = src[s + 1] + ((dst[d + 1] * k + 127) / 255 | 0);
        dst[d + 2] = src[s + 2] + ((dst[d + 2] * k + 127) / 255 | 0);
      } else {
        dst[d] = ((src[s] * a) >> 8) + ((dst[d] * k + 127) / 255 | 0);
        dst[d + 1] = ((src[s + 1] * a) >> 8) + ((dst[d + 1] * k + 127) / 255 | 0);
        dst[d + 2] = ((src[s + 2] * a) >> 8) + ((dst[d + 2] * k + 127) / 255 | 0);
      }
      dst[d + 3] = 255;
    }
  }
}

/** Half-widths of the rounded bottom corners of the view, per row from the bottom. */
export function cornerInsets(r) {
  return Array.from({ length: r }, (_, i) => {
    const dy = r - i - 0.5;
    return Math.ceil(r - Math.sqrt(Math.max(0, r * r - dy * dy)));
  });
}

/**
 * The page through the camera into the view of `dst` (bilinear; the half-size copy when the still
 * has more than ~1.4 pixels per screen pixel; on a still of more than 2 pixels per page pixel only from 2,
 * so that its half copy is never enlarged). Rows are shifted by `dy` (the card sliding in);
 * `alpha` blends with what is below (the card fading in).
 */
export function drawPage(dst, W, H, { full, half, scale }, cam, g, dy, alpha, insets) {
  const { view, focus } = g;
  const useHalf = half && scale / cam.z > (scale > 2 ? 2 : 1.4);
  const lvl = useHalf ? half : full;
  const sc = useHalf ? scale / 2 : scale;
  const src = lvl.rgba;
  const sw = lvl.w;
  const sh = lvl.h;
  const step = sc / cam.z;
  const bx = (cam.cx - (focus.x - 0.5) / cam.z) * sc - 0.5;
  const by = (cam.cy - (focus.y - 0.5) / cam.z) * sc - 0.5;
  const xs0 = new Int32Array(view.w);
  const xs1 = new Int32Array(view.w);
  const fxs = new Uint16Array(view.w);
  for (let i = 0; i < view.w; i += 1) {
    const X = clamp(bx + i * step, 0, sw - 1);
    const x0 = Math.floor(X);
    xs0[i] = x0 * 4;
    xs1[i] = Math.min(sw - 1, x0 + 1) * 4;
    fxs[i] = Math.round((X - x0) * 256);
  }
  const a = Math.round(clamp(alpha) * 256);
  const r = insets.length;
  for (let j = 0; j < view.h; j += 1) {
    const y = view.y + j + dy;
    if (y < 0 || y >= H) continue;
    const Y = clamp(by + j * step, 0, sh - 1);
    const y0 = Math.floor(Y);
    const fy = Math.round((Y - y0) * 256);
    const row0 = y0 * sw * 4;
    const row1 = Math.min(sh - 1, y0 + 1) * sw * 4;
    const fromBottom = view.h - 1 - j;
    const inset = fromBottom < r ? insets[fromBottom] : 0;
    let d = (y * W + view.x + inset) * 4;
    const gy = 256 - fy;
    // The hottest loop of the render (a million pixels a frame): channels written out, integer weights.
    for (let i = inset; i < view.w - inset; i += 1, d += 4) {
      const p00 = row0 + xs0[i];
      const p01 = row0 + xs1[i];
      const p10 = row1 + xs0[i];
      const p11 = row1 + xs1[i];
      const fx = fxs[i];
      const gx = 256 - fx;
      const w00 = gx * gy;
      const w01 = fx * gy;
      const w10 = gx * fy;
      const w11 = fx * fy;
      const r = (src[p00] * w00 + src[p01] * w01 + src[p10] * w10 + src[p11] * w11) >> 16;
      const g = (src[p00 + 1] * w00 + src[p01 + 1] * w01 + src[p10 + 1] * w10 + src[p11 + 1] * w11) >> 16;
      const b = (src[p00 + 2] * w00 + src[p01 + 2] * w01 + src[p10 + 2] * w10 + src[p11 + 2] * w11) >> 16;
      if (a === 256) {
        dst[d] = r;
        dst[d + 1] = g;
        dst[d + 2] = b;
      } else {
        dst[d] = (r * a + dst[d] * (256 - a)) >> 8;
        dst[d + 1] = (g * a + dst[d + 1] * (256 - a)) >> 8;
        dst[d + 2] = (b * a + dst[d + 2] * (256 - a)) >> 8;
      }
      dst[d + 3] = 255;
    }
  }
}

/** The highlighter over a screen box of the view: multiplied in, so the words stay dark on yellow. */
export function marker(dst, W, H, x0, y0, x1, y1, clip) {
  const ax = Math.max(Math.round(x0), clip[0]);
  const ay = Math.max(Math.round(y0), clip[1]);
  const bx = Math.min(Math.round(x1), clip[2]);
  const by = Math.min(Math.round(y1), clip[3]);
  const m = MARKER.map((v) => Math.round(256 * (1 - MARKER_STRENGTH + (MARKER_STRENGTH * v) / 255)));
  for (let y = Math.max(0, ay); y < Math.min(H, by); y += 1) {
    let d = (y * W + Math.max(0, ax)) * 4;
    for (let x = Math.max(0, ax); x < Math.min(W, bx); x += 1, d += 4) {
      dst[d] = (dst[d] * m[0]) >> 8;
      dst[d + 1] = (dst[d + 1] * m[1]) >> 8;
      dst[d + 2] = (dst[d + 2] * m[2]) >> 8;
    }
  }
}
