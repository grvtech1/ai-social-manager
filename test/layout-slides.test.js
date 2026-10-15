// Layout changes slide, as in a hand edit (15 Oct): a split point's clip half rises from the bottom
// while your frame moves up into the top window, and leaves the same way; a full-screen clip
// rises over your face and slides down to leave. Checked on the pixels of real encodes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { composeFace, splitLift, SLIDE } from '../src/media/split.js';

const PRES_H = 900;

async function rgbAt(file, t, x, y) {
  const raw = path.join(path.dirname(file), `px-${t}-${x}-${y}.rgb`);
  await ffmpeg(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x - 8}:${y - 8},format=rgb24`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return [0, 1, 2].map((c) => {
    let s = 0;
    for (let i = c; i < b.length; i += 3) s += b[i];
    return Math.round(s / (b.length / 3));
  });
}

const near = (rgb, want, tol = 40) => rgb.every((v, i) => Math.abs(v - want[i]) <= tol);
const RED = [255, 0, 0];
const YELLOW = [255, 255, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];
const WHITE = [255, 255, 255];

// Your full frame: red above the middle, yellow below. The split picture: green window, blue clip half.
async function inputs(dir) {
  const presenterFile = path.join(dir, 'presenter.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=1080x1920:r=30:d=5,drawbox=x=0:y=960:w=1080:h=960:color=yellow:t=fill', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', presenterFile]);
  const splitFile = path.join(dir, 'split.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0x00ff00:s=1080x1920:r=30:d=5,drawbox=x=0:y=${PRES_H}:w=1080:h=${1920 - PRES_H}:color=blue:t=fill`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', splitFile]);
  return { presenterFile, splitFile };
}

test('splitLift: how far your full frame moves up so your face lands in the top window', () => {
  // A phone clip, face 42 % down: full frame as recorded (face at 806 px), window face at 56 % of 900.
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.42, presH: PRES_H }), 302);
  // A face that sat high was pushed down 480 px in the full frame: it has further to rise.
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.3, presH: PRES_H, shift: 480 }), 552);
  // Never more than the clip half covers (the rows it uncovers stay under the rising half).
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.95, presH: PRES_H, shift: 480 }), 1920 - PRES_H);
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.1, presH: PRES_H }), 0);
});

test('a split point slides in and out: the clip half rises from the bottom, your frame moves up into the window', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-slide-'));
  try {
    const { presenterFile, splitFile } = await inputs(dir);
    const out = await composeFace({ dir, presenterFile, overlays: [], total: 5, splitFile, splitWindows: [[1, 3]], splitPresH: PRES_H, splitLift: 300 });
    assert.equal(SLIDE, 0.4);
    // Before: your frame only.
    assert.ok(near(await rgbAt(out, 0.5, 540, 1700), YELLOW));
    assert.ok(near(await rgbAt(out, 0.5, 540, 300), RED));
    // Half way in (eased 0.5): the clip half's top edge is at 900 + 1020 × 0.5 = 1410.
    const mid = 1 + SLIDE / 2;
    assert.ok(near(await rgbAt(out, mid, 540, 1700), BLUE), 'the clip half is coming up');
    assert.ok(near(await rgbAt(out, mid, 540, 1300), YELLOW), 'above it, your frame (moved up 150 px)');
    // The window fades in over your frame, which has moved up: yellow rows show through it, not red.
    const blend = await rgbAt(out, mid, 540, 860);
    assert.ok(blend[1] > 200 && blend[0] > 90 && blend[0] < 170, `half the window over your moved frame (${blend})`);
    // In place.
    assert.ok(near(await rgbAt(out, 2, 540, 300), GREEN));
    assert.ok(near(await rgbAt(out, 2, 540, PRES_H + 30), BLUE));
    // Half way out, then gone.
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 1700), BLUE));
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 1300), YELLOW));
    assert.ok(near(await rgbAt(out, 3.5, 540, 1700), YELLOW));
    assert.ok(near(await rgbAt(out, 3.5, 540, 300), RED));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('back-to-back split points are one window: nothing slides between them', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-slide2-'));
  try {
    const { presenterFile, splitFile } = await inputs(dir);
    const out = await composeFace({ dir, presenterFile, overlays: [], total: 5, splitFile, splitWindows: [[1, 2], [2, 3]], splitPresH: PRES_H, splitLift: 300 });
    assert.ok(near(await rgbAt(out, 2.05, 540, PRES_H + 30), BLUE), 'the clip half stays up');
    assert.ok(near(await rgbAt(out, 2.05, 540, 300), GREEN), 'and the window stays');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a full-screen clip rises over your face and slides down to leave', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-slide3-'));
  try {
    const { presenterFile } = await inputs(dir);
    const clip = path.join(dir, 'clip.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=1080x1920:r=30:d=3', '-pix_fmt', 'yuv420p', clip]);
    const out = await composeFace({ dir, presenterFile, overlays: [{ file: clip, video: true, x: 0, y: 0, start: 1, end: 3, slide: true }], total: 5 });
    const mid = 1 + SLIDE / 2;
    assert.ok(near(await rgbAt(out, mid, 540, 1500), WHITE), 'the clip is half way up');
    assert.ok(near(await rgbAt(out, mid, 540, 500), RED), 'your frame above it');
    assert.ok(near(await rgbAt(out, 2, 540, 300), WHITE));
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 500), RED), 'leaving: your frame comes back from the top');
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 1500), WHITE));
    assert.ok(near(await rgbAt(out, 3.5, 540, 1500), YELLOW));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
