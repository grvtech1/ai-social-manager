// Just enough PNG reading to check a rendered frame: the header (size, depth, colour type) and, for tests and the
// acceptance script, the pixels of an 8-bit RGBA picture (what the browser writes). Node only (zlib).
import { inflateSync } from 'node:zlib';
import { AppError } from '../core/errors.js';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const notPng = (why) => new AppError('html_bad_frame', `The picture is not a PNG (${why})`, { status: 502 });

/** Size and format from the PNG header. Throws when the bytes are not a PNG. */
export function pngInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) throw notPng('too short');
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw notPng('bad signature');
  if (buf.toString('ascii', 12, 16) !== 'IHDR') throw notPng('no header');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), depth: buf[24], colorType: buf[25] };
}

/** Decode an 8-bit RGBA, non-interlaced PNG to { w, h, rgba } (straight, not premultiplied, alpha). */
export function decodePngRgba(buf) {
  const { w, h, depth, colorType } = pngInfo(buf);
  if (depth !== 8 || colorType !== 6 || buf[28] !== 0) throw notPng('not 8-bit RGBA without interlacing');
  const parts = [];
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off);
    if (buf.toString('ascii', off + 4, off + 8) === 'IDAT') parts.push(buf.subarray(off + 8, off + 8 + len));
    off += len + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const bpp = 4;
  const stride = w * bpp;
  const rgba = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? rgba[y * stride + x - bpp] : 0;
      const b = y ? rgba[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y ? rgba[(y - 1) * stride + x - bpp] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rgba[y * stride + x] = v & 255;
    }
  }
  return { w, h, rgba };
}

/** Alpha (0 to 255) of the pixel at x, y of a decoded picture. */
export function alphaAt(img, x, y) {
  return img.rgba[(y * img.w + x) * 4 + 3];
}
