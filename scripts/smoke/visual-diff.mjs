// Visual diff of two screens.mjs runs, with no new dependency (plan 6.2): per picture, the page height and a hash of every
// 32 x 32 tile (node:zlib: it inflates the PNG and crc32s each tile). It FLAGS a page for a human look; it is not a pixel-perfect gate
// and never fails a run: the exit code is 0 unless the folders cannot be read (2).
//   node scripts/smoke/visual-diff.mjs <baseline folder> <new folder> [--json] [--height-pct 5] [--tiles-pct 10]
// A picture is flagged when its height changed by more than --height-pct percent, or more than --tiles-pct percent of its tiles changed.
// Run it after screens.mjs; the pictures show his photo, scripts and posts, so keep both folders out of the repo.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const TILE = 32;

/** A PNG (8-bit RGB or RGBA, not interlaced: what Chrome's captureScreenshot writes) as { width, height, channels, data }. */
export function decodePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8;
  let head = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') head = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!head) throw new Error('PNG has no header');
  const channels = { 2: 3, 6: 4 }[head.color];
  if (!channels || head.depth !== 8 || head.interlace !== 0) throw new Error(`unsupported PNG (colour type ${head.color}, depth ${head.depth}, interlace ${head.interlace})`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = head.width * channels;
  if (raw.length !== (stride + 1) * head.height) throw new Error('PNG data has the wrong size');
  const data = Buffer.alloc(stride * head.height);
  for (let y = 0; y < head.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? data[dst + i - channels] : 0;
      const up = y > 0 ? data[dst - stride + i] : 0;
      const upLeft = y > 0 && i >= channels ? data[dst - stride + i - channels] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`);
      data[dst + i] = (raw[src + i] + add) & 255;
    }
  }
  return { width: head.width, height: head.height, channels, data };
}

/** One crc32 per 32 x 32 tile, row by row: { cols, rows, hashes } (the last tiles may be narrower or shorter). */
export function tileHashes(img, size = TILE) {
  const cols = Math.ceil(img.width / size);
  const rows = Math.ceil(img.height / size);
  const hashes = new Array(cols * rows);
  const stride = img.width * img.channels;
  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      let h = 0;
      const x0 = tx * size * img.channels;
      const x1 = Math.min(img.width, (tx + 1) * size) * img.channels;
      for (let y = ty * size; y < Math.min(img.height, (ty + 1) * size); y += 1) h = zlib.crc32(img.data.subarray(y * stride + x0, y * stride + x1), h);
      hashes[ty * cols + tx] = h;
    }
  }
  return { cols, rows, hashes };
}

/** Height change in percent and the share of tiles that differ (a tile outside the other picture counts as changed). */
export function compareImages(a, b) {
  const ta = tileHashes(a);
  const tb = tileHashes(b);
  const cols = Math.max(ta.cols, tb.cols);
  const rows = Math.max(ta.rows, tb.rows);
  let changed = 0;
  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      const inA = tx < ta.cols && ty < ta.rows;
      const inB = tx < tb.cols && ty < tb.rows;
      if (!inA || !inB || ta.hashes[ty * ta.cols + tx] !== tb.hashes[ty * tb.cols + tx]) changed += 1;
    }
  }
  const total = cols * rows;
  return { heightA: a.height, heightB: b.height, heightPct: (Math.abs(b.height - a.height) / a.height) * 100, tilesChanged: changed, tilesTotal: total, tilesPct: (changed / total) * 100 };
}

const pngs = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
// R4-V2 F2: screens.mjs --ui 2 ends its names in -ui2 (so a v1 run and a v2 run can share a folder): both spellings are one picture.
const pictureKey = (file) => file.replace(/-ui2[.]png$/, '.png');

function main(argv) {
  const [dirA, dirB] = argv.filter((x, i) => !x.startsWith('--') && !['--height-pct', '--tiles-pct'].includes(argv[i - 1]));
  const num = (flag, dflt) => (argv.includes(flag) ? Number(argv[argv.indexOf(flag) + 1]) : dflt);
  const heightLimit = num('--height-pct', 5);
  const tilesLimit = num('--tiles-pct', 10);
  if (!dirA || !dirB || !Number.isFinite(heightLimit) || !Number.isFinite(tilesLimit)) {
    console.error('usage: node scripts/smoke/visual-diff.mjs <baseline folder> <new folder> [--json] [--height-pct 5] [--tiles-pct 10]');
    return 2;
  }
  let a;
  let b;
  try {
    a = pngs(dirA);
    b = pngs(dirB);
  } catch (err) {
    console.error(`cannot read the folders: ${err.message}`);
    return 2;
  }
  const rows = [];
  const inB = new Map(b.map((f) => [pictureKey(f), f]));
  const inA = new Map(a.map((f) => [pictureKey(f), f]));
  for (const [name, fileA] of inA) {
    if (!inB.has(name)) continue;
    try {
      const r = compareImages(decodePng(fs.readFileSync(path.join(dirA, fileA))), decodePng(fs.readFileSync(path.join(dirB, inB.get(name)))));
      rows.push({ name, ...r, flag: r.heightPct > heightLimit || r.tilesPct > tilesLimit });
    } catch (err) {
      rows.push({ name, error: err.message, flag: true });
    }
  }
  const result = { baseline: dirA, new: dirB, limits: { heightPct: heightLimit, tilesPct: tilesLimit }, onlyInBaseline: a.filter((f) => !inB.has(pictureKey(f))), onlyInNew: b.filter((f) => !inA.has(pictureKey(f))), compared: rows };
  if (argv.includes('--json')) console.log(JSON.stringify(result, null, 1));
  else {
    for (const r of rows) console.log(r.error ? `${r.name.padEnd(34)} ERROR ${r.error}` : `${r.name.padEnd(34)} height ${String(r.heightA).padStart(5)} -> ${String(r.heightB).padStart(5)} (${r.heightPct.toFixed(1)}%)  tiles ${r.tilesChanged}/${r.tilesTotal} (${r.tilesPct.toFixed(1)}%)${r.flag ? '  FLAG: look at this one' : ''}`);
    if (result.onlyInBaseline.length) console.log(`only in baseline: ${result.onlyInBaseline.join(', ')}`);
    if (result.onlyInNew.length) console.log(`only in new: ${result.onlyInNew.join(', ')}`);
    console.log(`${rows.length} compared, ${rows.filter((r) => r.flag).length} flagged (height > ${heightLimit}% or tiles > ${tilesLimit}%)`);
  }
  // R4-V2 F2: comparing nothing is not a pass (two folders with no picture in common, or two empty ones)
  if (!rows.length) {
    console.error(`WARNING: no pictures in common between ${dirA} and ${dirB}: nothing was compared. Check the folders and the file names (screens.mjs --ui 2 adds -ui2, which is matched).`);
    return 2;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
