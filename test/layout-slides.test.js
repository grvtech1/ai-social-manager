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
  const stand = { cropY: 0, shift: 0 };
  const down = { cropY: 0, shift: 480 };
  // A phone clip, face 42 % down: full frame as recorded (face at 806 px), window face at 56 % of 900.
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.42, presH: PRES_H, stand }), 302);
  // A face that sat high was pushed down 480 px in the full frame: it has further to rise.
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.3, presH: PRES_H, stand: down }), 552);
  // Never more than the clip half covers (the rows it uncovers stay under the rising half).
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.95, presH: PRES_H, stand: down }), 1920 - PRES_H);
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.1, presH: PRES_H, stand }), 0);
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
    // No window fading in over your moving frame (17 Oct: two faces at once, a ghost): while it slides,
    // the top shows your frame alone, moved up 150 px (the yellow rows from 960 now start at 810).
    assert.ok(near(await rgbAt(out, mid, 540, 860), YELLOW, 20), 'your moved frame, no blend');
    assert.ok(near(await rgbAt(out, mid, 540, 300), RED, 20), 'and above it, your frame, no blend');
    // The window takes over in one cut once the slide is done.
    assert.ok(near(await rgbAt(out, 1 + SLIDE + 0.07, 540, 300), GREEN, 20), 'the window, whole');
    assert.ok(near(await rgbAt(out, 2, 540, 300), GREEN));
    assert.ok(near(await rgbAt(out, 2, 540, PRES_H + 30), BLUE));
    // Half way out (your frame again, no blend), then gone.
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 1700), BLUE));
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 1300), YELLOW));
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 860), YELLOW, 20), 'leaving: your moved frame, no blend');
    assert.ok(near(await rgbAt(out, 3.5, 540, 1700), YELLOW));
    assert.ok(near(await rgbAt(out, 3.5, 540, 300), RED));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a window from the first frame (the cold open) is open at once and only slides out', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-slide-co-'));
  try {
    const { presenterFile, splitFile } = await inputs(dir);
    const out = await composeFace({ dir, presenterFile, overlays: [], total: 5, splitFile, splitWindows: [[0, 2]], splitPresH: PRES_H, splitLift: 300 });
    // The real clip is what the viewer sees first (a slide-in showed his full frame for the first frames).
    assert.ok(near(await rgbAt(out, 0, 540, PRES_H + 30), BLUE), 'the clip half is up on the first frame');
    assert.ok(near(await rgbAt(out, 0, 540, 300), GREEN), 'and your window with it');
    assert.ok(near(await rgbAt(out, 2 - SLIDE / 2, 540, 1700), BLUE), 'half way out at its end');
    assert.ok(near(await rgbAt(out, 2 - SLIDE / 2, 540, 1300), YELLOW), 'your frame coming back');
    assert.ok(near(await rgbAt(out, 2.5, 540, 300), RED), 'then your full frame');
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

test('back-to-back full-screen clips are one window: the first rises, the last falls, your face never shows between', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  // 17 Oct (review 102): each card slid down and the next slid up, so your face flashed between two cards.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-slide4-'));
  try {
    const { presenterFile } = await inputs(dir);
    const white = path.join(dir, 'white.mp4');
    const magenta = path.join(dir, 'magenta.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=1080x1920:r=30:d=3', '-pix_fmt', 'yuv420p', white]);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xff00ff:s=1080x1920:r=30:d=3', '-pix_fmt', 'yuv420p', magenta]);
    const overlays = [
      { file: white, video: true, x: 0, y: 0, start: 1, end: 2, slide: true },
      { file: magenta, video: true, x: 0, y: 0, start: 2, end: 3, slide: true },
    ];
    const out = await composeFace({ dir, presenterFile, overlays, total: 5 });
    const MAGENTA = [255, 0, 255];
    assert.ok(near(await rgbAt(out, 1 + SLIDE / 2, 540, 1500), WHITE), 'the first rises');
    assert.ok(near(await rgbAt(out, 1 + SLIDE / 2, 540, 500), RED), 'over your frame');
    for (const t of [1.9, 1.967, 2.0, 2.034, 2.1]) {
      for (const y of [300, 960, 1600]) {
        const px = await rgbAt(out, t, 540, y);
        assert.ok(near(px, WHITE, 30) || near(px, MAGENTA, 30), `a card fills the frame at ${t} s, row ${y} (${px})`);
      }
    }
    assert.ok(near(await rgbAt(out, 2.1, 540, 300), MAGENTA, 30), 'the second is in, whole');
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 500), RED), 'the last falls');
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 1500), MAGENTA, 30));
    assert.ok(near(await rgbAt(out, 3.5, 540, 1500), YELLOW));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// P07 S10: a saved 3D shot on a full-screen point plays exactly. A master one frame short of its point holds its last frame;
// every other AI clip is looped when it is short, as before (composeFace adds -stream_loop to every video overlay).
// The master: 59 frames, frames 0-29 white and 30-58 cyan, on a point of 60 frames (1 s to 3 s). Its last frame is shown at t = 2.967 s.
const CYAN = [0, 255, 255];

async function shortMaster(dir) {
  const file = path.join(dir, 'master.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=1080x1920:r=30', '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=cyan:t=fill:enable='gte(n,30)'", '-frames:v', '59', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', file]);
  return file;
}

async function composeShort(dir, extra) {
  const { presenterFile } = await inputs(dir);
  const master = await shortMaster(dir);
  const magenta = path.join(dir, 'magenta.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xff00ff:s=1080x1920:r=30:d=3', '-pix_fmt', 'yuv420p', magenta]);
  const overlays = [
    { file: master, video: true, fit: true, ...extra, x: 0, y: 0, start: 1, end: 3, slide: true },
    { file: magenta, video: true, x: 0, y: 0, start: 3, end: 4, slide: true }, // back to back: the master does not slide out
  ];
  return composeFace({ dir, presenterFile, overlays, total: 5 });
}

test('a saved 3D shot one frame short holds its last frame on a full-screen point: it does not jump back to its first frame', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-exact-face-'));
  try {
    const out = await composeShort(dir, { exact: true });
    assert.ok(near(await rgbAt(out, 1.5, 540, 960), WHITE), 'its first half, on time');
    assert.ok(near(await rgbAt(out, 2.5, 540, 960), CYAN), 'its second half, on time (not slowed)');
    assert.ok(near(await rgbAt(out, 2.95, 540, 960), CYAN), 'the point\'s last frame (2.967 s) is the held last frame of the master (today it wraps to white)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('guard (green before and after): an AI clip with no saved shot that is a frame short is looped on a full-screen point, as before', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-notexact-face-'));
  try {
    const out = await composeShort(dir, {});
    assert.ok(near(await rgbAt(out, 2.5, 540, 960), CYAN), 'its second half, on time');
    assert.ok(near(await rgbAt(out, 2.95, 540, 960), WHITE), 'the loop starts again from its first frame');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a split point shorter than two slides still arrives: the slide shortens to a third of it and his window shows', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  // Code review, 18 Oct: a 0.6 s split point never showed his window (its slides of 0.4 s never finished).
  const { slideFor } = await import('../src/media/split.js');
  assert.equal(slideFor(1, 3), SLIDE);
  assert.ok(Math.abs(slideFor(1, 1.6) - 0.2) < 1e-9);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-slide5-'));
  try {
    const { presenterFile, splitFile } = await inputs(dir);
    const out = await composeFace({ dir, presenterFile, overlays: [], total: 3, splitFile, splitWindows: [[1, 1.6]], splitPresH: PRES_H, splitLift: 300 });
    assert.ok(near(await rgbAt(out, 1.3, 540, 300), GREEN, 20), 'his window, in the middle of the short split point');
    assert.ok(near(await rgbAt(out, 1.3, 540, PRES_H + 60), BLUE, 20), 'the clip half fully up');
    assert.ok(near(await rgbAt(out, 2.2, 540, 300), RED), 'then his frame again');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
