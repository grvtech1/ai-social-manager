// The two FFmpeg graphs on made-up pictures (grids and marks, no person), measured pixel by pixel.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { whipGraph, zoomGraph } from '../src/footage-fx/graphs/camera.js';
import { skipUnlessFfmpeg } from './insert-trace-fixture.js';

const W = 180;
const H = 320;
const SIZE = (W * H * 3) / 2; // yuv420p
const skip = skipUnlessFfmpeg();

/** One yuv420p frame: luma(x, y), and one colour over the whole picture. */
function frame(luma, u = 128, v = 128) {
  const out = Buffer.alloc(SIZE);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out[y * W + x] = luma(x, y);
  out.fill(u, W * H, (W * H * 5) / 4);
  out.fill(v, (W * H * 5) / 4);
  return out;
}

async function run(graph, frames) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-graph-'));
  const [input, output] = [path.join(dir, 'in.yuv'), path.join(dir, 'out.yuv')];
  fs.writeFileSync(input, Buffer.concat(frames));
  await ffmpeg(['-threads', '4', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${W}x${H}`, '-r', '30', '-i', input, '-filter_complex', graph, '-map', '[v]', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', output]);
  const bytes = fs.readFileSync(output);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(bytes.length % SIZE, 0);
  return Array.from({ length: bytes.length / SIZE }, (_, i) => bytes.subarray(i * SIZE, (i + 1) * SIZE));
}

// ---- zoom: a grey card with four white marks around the face point ----
const FACE = { x: 0.5, y: 0.4 };
const [CX, CY] = [FACE.x * W, FACE.y * H];
const MARKS = [[-50, 0], [50, 0], [0, -80], [0, 80]].map(([dx, dy]) => [CX + dx, CY + dy]);
const card = frame((x, y) => (MARKS.some(([mx, my]) => Math.abs(x + 0.5 - mx) <= 4 && Math.abs(y + 0.5 - my) <= 4) ? 230 : 90));
const ZOOM = { frames: 40, scale: 1.25, peak: 8, holdEnd: 27, face: FACE };

/** The centre of the mark near (x, y), weighted by how bright it is over the card. */
function centreOf(picture, [x, y]) {
  let [sum, sx, sy] = [0, 0, 0];
  for (let j = Math.round(y) - 24; j < y + 24; j += 1) {
    for (let i = Math.round(x) - 24; i < x + 24; i += 1) {
      const weight = Math.max(0, picture[j * W + i] - 100);
      [sum, sx, sy] = [sum + weight, sx + weight * (i + 0.5), sy + weight * (j + 0.5)];
    }
  }
  return [sx / sum, sy / sum];
}
const scaleOf = (picture, [a, b]) => {
  const at = (m) => centreOf(picture, [CX + (m[0] - CX) * ZOOM.scale, CY + (m[1] - CY) * ZOOM.scale]);
  const [p, q] = [at(a), at(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1]) / Math.hypot(a[0] - b[0], a[1] - b[1]);
};
const between = (picture) => picture.subarray(0, W * H).reduce((n, v) => n + (v > 100 && v < 215 ? 1 : 0), 0);

test('zoom: exact frame count, full size on the target frames, the face point stays put, edges untouched', { skip }, async () => {
  const out = await run(zoomGraph(ZOOM), Array.from({ length: ZOOM.frames }, () => card));
  assert.equal(out.length, ZOOM.frames);
  for (const i of [ZOOM.peak, 18, ZOOM.holdEnd]) {
    assert.ok(Math.abs(scaleOf(out[i], [MARKS[0], MARKS[1]]) - 1.25) < 0.01, `frame ${i} across`);
    assert.ok(Math.abs(scaleOf(out[i], [MARKS[2], MARKS[3]]) - 1.25) < 0.01, `frame ${i} down`);
    const [left, right] = [0, 1].map((m) => centreOf(out[i], [CX + (MARKS[m][0] - CX) * 1.25, CY]));
    assert.ok(Math.abs((left[0] + right[0]) / 2 - CX) < 0.6 && Math.abs(left[1] - CY) < 0.6, `frame ${i} centre`);
  }
  assert.ok(out[0].equals(card), 'the first frame is the input frame');
  assert.ok(out[ZOOM.frames - 1].equals(card), 'the last frame is the input frame');
});

test('zoom: blur while it moves, sharp while it holds', { skip }, async () => {
  const cards = Array.from({ length: ZOOM.frames }, () => card);
  const [blurred, stepped] = [await run(zoomGraph(ZOOM), cards), await run(zoomGraph({ ...ZOOM, subSteps: 1 }), cards)];
  assert.ok(between(blurred[4]) > between(stepped[4]) * 1.2, `${between(blurred[4])} soft pixels against ${between(stepped[4])}`);
  assert.ok(blurred[18].equals(stepped[18]), 'a held frame has no blur');
});

test('zoom: each frame of the input is used in its own place (his picture keeps moving)', { skip }, async () => {
  const frames = Array.from({ length: ZOOM.frames }, (_, i) => frame(() => 40 + i * 4));
  const out = await run(zoomGraph(ZOOM), frames);
  assert.deepEqual(out.map((f) => f[0]), frames.map((f) => f[0]));
});

// ---- whip: shot A (reddish) before the change, shot B (bluish) after it; a band says which frame it is ----
const F = 12;
const A = { u: 90, v: 200 };
const B = { u: 200, v: 90 };
const shot = (i) => {
  const lines = i < F / 2 ? 30 : 22;
  return frame((x, y) => (y < 20 ? 40 + i * 10 : x % lines < 4 ? 220 : 80), ...(i < F / 2 ? [A.u, A.v] : [B.u, B.v]));
};
const SHOTS = Array.from({ length: F }, (_, i) => shot(i));
/** The column of the A|B strip that luma column `c` of output frame i shows, when the window stands at `x`. */
const stripColumn = (i, c, x) => (c + x < W ? [SHOTS[Math.min(i, F / 2 - 1)], c + x] : [SHOTS[Math.max(i, F / 2)], c + x - W]);
/** Where the window stands at moment t: still until half a frame in, eased across, still again. Even pixels (colour is half size). */
const windowAt = (t) => {
  const u = Math.min(1, Math.max(0, (t - 0.5) / (F - 2)));
  return 2 * Math.floor((W * u * u * (3 - 2 * u)) / 2);
};
const maxStep = (picture) => {
  let most = 0;
  for (let x = 1; x < W; x += 1) most = Math.max(most, Math.abs(picture[100 * W + x] - picture[100 * W + x - 1]));
  return most;
};

test('whip: exact frame count and the edge frames are the input frames', { skip }, async () => {
  const out = await run(whipGraph({ frames: F }), SHOTS);
  assert.equal(out.length, F);
  assert.ok(out[0].equals(SHOTS[0]), 'first frame = shot A as it is');
  assert.ok(out[F - 1].equals(SHOTS[F - 1]), 'last frame = shot B as it is');
});

test('whip: every column is a column of shot A or shot B (with one moment per frame)', { skip }, async () => {
  const out = await run(whipGraph({ frames: F, subSteps: 1 }), SHOTS);
  let last = 0;
  out.forEach((picture, i) => {
    const x = windowAt(i);
    assert.ok(x >= last && x <= W);
    last = x;
    for (let c = 0; c < W; c += 1) {
      const [source, sc] = stripColumn(i, c, x);
      for (const y of [5, 100, H - 1]) assert.ok(Math.abs(picture[y * W + c] - source[y * W + sc]) <= 1, `frame ${i} column ${c} row ${y}: ${picture[y * W + c]} is not ${source[y * W + sc]}`);
    }
  });
});

test('whip: blurred frames are only mixes of the two shots, with real blur in the middle', { skip }, async () => {
  const K = 24;
  const out = await run(whipGraph({ frames: F }), SHOTS);
  out.forEach((picture, i) => {
    for (let p = 0; p < (W * H) / 4; p += 1) {
      const [u, v] = [picture[W * H + p], picture[(W * H * 5) / 4 + p]];
      assert.ok(u >= A.u - 2 && u <= B.u + 2 && Math.abs(u + v - 290) <= 3, `frame ${i}: colour ${u},${v} is neither shot`);
    }
    // the mean of the strip over the moments of this frame
    for (const c of [0, 45, 90, 135, W - 1]) {
      let sum = 0;
      for (let j = 0; j < K; j += 1) {
        const [source, sc] = stripColumn(i, c, windowAt(i + 0.5 * ((j + 0.5) / K - 0.5)));
        sum += source[100 * W + sc];
      }
      assert.ok(Math.abs(picture[100 * W + c] - sum / K) <= 3, `frame ${i} column ${c}: ${picture[100 * W + c]} against ${sum / K}`);
    }
  });
  assert.ok(maxStep(out[F / 2]) < maxStep(out[0]) / 3, `blur: ${maxStep(out[F / 2])} against ${maxStep(out[0])}`);
});
