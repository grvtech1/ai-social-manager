// The blur over private details (src/media/screen-privacy.js blurGraph): inside a box, during its time, the detail is
// gone; outside the box, and outside its time, the picture is untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blurGraph } from '../src/media/screen-privacy.js';
import { ffmpeg } from '../src/media/ffmpeg.js';

const W = 320;
const H = 240;
const BOX = { x: 100, y: 80, w: 80, h: 60 };

/** Grey pixels of one frame at `t` of `file`. */
async function greyAt(file, t, dir) {
  const raw = path.join(dir, `f-${t}.gray`);
  await ffmpeg(['-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', raw]);
  return fs.readFileSync(raw);
}

/**
 * Detail inside a region: the mean second difference along rows (|left − 2·centre + right|). Letters and edges are
 * high; a blur leaves only smooth colour ramps, whose second difference is about zero however colourful they are.
 */
function detail(px, { x, y, w, h }) {
  let sum = 0;
  let n = 0;
  for (let r = y; r < y + h; r += 1) for (let c = x + 1; c < x + w - 1; c += 1) { sum += Math.abs(px[r * W + c - 1] - 2 * px[r * W + c] + px[r * W + c + 1]); n += 1; }
  return sum / n;
}

test('blurGraph: nothing to blur gives no graph', () => {
  assert.equal(blurGraph([], { w: W, h: H }), '');
});

test('blurGraph hides the detail inside its box during its time, and leaves the rest alone', { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-blur-'));
  try {
    const src = path.join(dir, 'src.mp4');
    const out = path.join(dir, 'out.mp4');
    // A busy test pattern, losslessly encoded so "untouched" can be measured.
    await ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=30:d=2`, '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', src]);
    const graph = blurGraph([{ ...BOX, t0: 0.5, t1: 1.5 }], { w: W, h: H });
    await ffmpeg(['-i', src, '-filter_complex', graph, '-map', '[v]', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', out]);

    const during = await greyAt(out, 1.0, dir);
    const sourceDuring = await greyAt(src, 1.0, dir);
    const before = await greyAt(out, 0.2, dir);
    const sourceBefore = await greyAt(src, 0.2, dir);

    assert.ok(detail(during, BOX) < detail(sourceDuring, BOX) / 5, `no detail left inside: ${detail(during, BOX).toFixed(2)} vs ${detail(sourceDuring, BOX).toFixed(2)}`);
    assert.ok(detail(during, BOX) < 2, `only slow colour changes inside: ${detail(during, BOX).toFixed(2)}`);
    // Outside the box (well clear of its soft edge) the frame is the source's.
    const outside = { x: 0, y: 0, w: 60, h: 60 };
    let diff = 0;
    for (let r = 0; r < outside.h; r += 1) for (let c = 0; c < outside.w; c += 1) diff = Math.max(diff, Math.abs(during[r * W + c] - sourceDuring[r * W + c]));
    assert.ok(diff <= 2, `untouched outside the box (max diff ${diff})`);
    // Before its time the box shows the source.
    assert.ok(Math.abs(detail(before, BOX) - detail(sourceBefore, BOX)) < detail(sourceBefore, BOX) * 0.05, 'untouched before its time');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
