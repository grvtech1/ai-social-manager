// The shirt against the wall, from a test take (15 Oct: a grey shirt on a grey wall left the
// background change nothing to separate). Lab colours, the advice, and a measured clip.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { labOf, shirtAndWall, shirtWallAdvice } from '../src/media/shirt-wall.js';
import { measureTake, takeVerdict } from '../src/media/take-check.js';

const near = (a, b, tol) => Math.abs(a - b) <= tol;

test('labOf: white, mid grey and a pure blue land where CIELAB puts them', () => {
  const white = labOf([255, 255, 255]);
  assert.ok(near(white.L, 100, 0.1) && near(white.a, 0, 0.1) && near(white.b, 0, 0.1), JSON.stringify(white));
  assert.ok(near(labOf([128, 128, 128]).L, 53.6, 0.2));
  const blue = labOf([0, 0, 255]);
  assert.ok(near(blue.L, 32.3, 0.3) && blue.b < -100, JSON.stringify(blue));
});

test('the advice: grey on grey and look-alike colours warn; a shirt that stands out does not', () => {
  const lab = (rgb) => labOf(rgb);
  const m = (shirt, wall) => {
    const s = lab(shirt);
    const w = lab(wall);
    return { shirt: s, wall: w, de: Math.hypot(s.L - w.L, s.a - w.a, s.b - w.b) };
  };
  assert.match(shirtWallAdvice(m([128, 128, 130], [160, 160, 158])).issue, /grey alike/, 'grey 15 Oct style');
  assert.equal(shirtWallAdvice(m([128, 128, 130], [160, 160, 158])).id, 'shirt_wall');
  assert.match(shirtWallAdvice(m([180, 150, 120], [190, 160, 130])).issue, /close in colour/);
  assert.equal(shirtWallAdvice(m([25, 35, 80], [225, 225, 220])), null, 'navy on a light wall');
  assert.equal(shirtWallAdvice(m([200, 40, 40], [140, 140, 140])), null, 'red on grey');
  assert.equal(shirtWallAdvice(null), null);
});

test('shirtAndWall reads the lower middle as the shirt and the band round the head as the wall', () => {
  const W = 36;
  const H = 64;
  const frame = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const shirt = x >= W * 0.3 && x < W * 0.7 && y >= H * 0.3;
      const c = shirt ? [30, 40, 90] : [200, 200, 195];
      frame.set(c, (y * W + x) * 3);
    }
  }
  const r = shirtAndWall(Buffer.concat([frame, frame]));
  assert.ok(near(r.shirt.L, labOf([30, 40, 90]).L, 0.5) && near(r.wall.L, labOf([200, 200, 195]).L, 0.5));
  assert.ok(r.de > 50);
  assert.equal(shirtAndWall(Buffer.alloc(10)), null, 'too small to hold a frame');
});

test('takeVerdict names the shirt after the sound problems, with the measured difference', () => {
  const clean = { width: 1080, height: 1920, fps: 30, seconds: 5, hasAudio: true, dark: 18, youLuma: 120, roomLuma: 90, rawLufs: -20, truePeakDbfs: -8, speechDb: -18, floorDb: -60 };
  const grey = { shirt: labOf([128, 128, 130]), wall: labOf([150, 150, 150]), de: 9 };
  const v = takeVerdict({ ...clean, shirtWall: grey, speechDb: -40, floorDb: -50 });
  assert.deepEqual(v.advice.map((a) => a.id), ['noise', 'shirt_wall']);
  assert.equal(v.measured.shirtWallDe, 9);
  assert.equal(takeVerdict({ ...clean, shirtWall: null }).ok, true, 'not measured is not a problem');
});

async function take(file, shirt) {
  // A grey room, a "person" from the shoulders down to the bottom edge, as a phone frames him.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x9a9a9a:s=720x1280:r=30:d=3', '-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*220*t):s=48000:d=3',
    '-vf', `drawbox=x=220:y=380:w=280:h=900:color=${shirt}:t=fill`, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
}

test('measured from a clip: a grey shirt on a grey wall is named; a navy one is not', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'shirt-test-'));
  try {
    const greyFile = path.join(dir, 'grey.mp4');
    const navyFile = path.join(dir, 'navy.mp4');
    await take(greyFile, '0x8c8c8c');
    await take(navyFile, '0x1c2a5c');
    const grey = takeVerdict(await measureTake(greyFile), { setup: false });
    assert.ok(grey.advice.some((a) => a.id === 'shirt_wall'), JSON.stringify(grey));
    const navy = takeVerdict(await measureTake(navyFile), { setup: false });
    assert.ok(!navy.advice.some((a) => a.id === 'shirt_wall'), JSON.stringify(navy));
    assert.ok(navy.measured.shirtWallDe > 30);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
