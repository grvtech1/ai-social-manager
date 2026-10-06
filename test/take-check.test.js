// A test take, checked in seconds before the real one: the same advice as after a render
// (lens haze, light behind you, a quiet voice, a loud room), plus how the phone was set up.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { clipFps, measureTake, takeVerdict } from '../src/media/take-check.js';

const clean = { width: 1080, height: 1920, fps: 30, seconds: 5, hasAudio: true, dark: 18, youLuma: 120, roomLuma: 90, rawLufs: -20, truePeakDbfs: -8, speechDb: -18, floorDb: -60 };
const ids = (m) => takeVerdict(m).advice.map((a) => a.id);

test('a clean take is good to record; each problem is named with what to change', () => {
  const ok = takeVerdict(clean);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.advice, []);
  const bad = { ...clean, width: 3840, height: 2160, dark: 70, youLuma: 90, roomLuma: 190, rawLufs: -40, speechDb: -38, floorDb: -50 };
  const found = ids(bad);
  for (const id of ['upright', 'haze', 'backlight', 'quiet', 'noise', 'size']) assert.ok(found.includes(id), `${id} in ${found}`);
  assert.equal(found[0], 'upright', 'the most visible problem comes first');
  assert.ok(takeVerdict(bad).advice.every((a) => a.issue && a.fix));
  assert.deepEqual(ids({ ...clean, hasAudio: false, rawLufs: null, speechDb: null, floorDb: null }), ['no_sound']);
  assert.deepEqual(ids({ ...clean, width: 360, height: 640 }), ['low_res']);
  assert.deepEqual(ids({ ...clean, fps: 120 }), ['fps']);
  assert.deepEqual(ids({ ...clean, seconds: 1.5 }), ['short']);
  assert.deepEqual(ids({ ...clean, seconds: Number.NaN }), [], 'a browser recording may carry no duration');
});

async function take(file, { room, you, amplitude }) {
  // A 9:16 "room" with a "person" box in the middle; the voice is on for half of every second.
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=${room}:s=720x1280:r=30:d=4`, '-f', 'lavfi', '-i', `aevalsrc=${amplitude}*sin(2*PI*220*t)*gt(mod(t\\,1)\\,0.5):s=48000:d=4`,
    '-vf', `drawbox=x=200:y=320:w=320:h=780:color=${you}:t=fill`, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
}

test('measured from the clip itself: a hazy, backlit, quiet take and a clean one', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'take-test-'));
  try {
    const poor = path.join(dir, 'poor.mp4');
    await take(poor, { room: '0xd8d8d8', you: '0x707070', amplitude: 0.006 });
    const m = await measureTake(poor);
    assert.deepEqual([m.width, m.height, m.hasAudio], [720, 1280, true]);
    assert.ok(m.roomLuma - m.youLuma > 60, `room ${m.roomLuma} vs you ${m.youLuma}`);
    const found = takeVerdict(m).advice.map((a) => a.id);
    for (const id of ['haze', 'backlight', 'quiet']) assert.ok(found.includes(id), `${id} in ${found}`);

    const good = path.join(dir, 'good.mp4');
    await take(good, { room: 'black', you: '0xb0b0b0', amplitude: 0.3 });
    const g = await measureTake(good);
    assert.deepEqual(takeVerdict(g).advice, [], JSON.stringify(g));
    assert.deepEqual(fs.readdirSync(dir).sort(), ['good.mp4', 'poor.mp4'], 'no working files left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a browser recording: no camera-setup advice (the recorder sets the camera), no made-up frame rate', () => {
  // The recorder asks the camera for its own size and crops the middle; a webm carries no real fps.
  const browser = { ...clean, width: 2160, height: 2160, fps: null };
  assert.deepEqual(takeVerdict(browser, { setup: false }).advice, []);
  assert.deepEqual(takeVerdict({ ...clean, width: 1920, height: 1080 }, { setup: false }).advice, [], 'a landscape webcam is fine there');
  assert.deepEqual(takeVerdict({ ...browser, dark: 70 }, { setup: false }).advice.map((a) => a.id), ['haze'], 'the light and sound checks still run');
  assert.equal(clipFps({ avg_frame_rate: '0/0', r_frame_rate: '1000/1' }), null, 'a WebM time base is not a frame rate');
  assert.equal(clipFps({ avg_frame_rate: '30000/1001' }), 30000 / 1001);
  assert.match(takeVerdict({ ...clean, width: 2560, height: 1440 }).advice.find((a) => a.id === 'size').issue, /2560×1440/);
  assert.doesNotMatch(takeVerdict({ ...clean, width: 1440, height: 2560 }).advice.find((a) => a.id === 'size').issue, /4K/, 'only 4K is called 4K');
});

test('a take longer than two minutes is refused before anything is decoded', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'take-long-'));
  try {
    const long = path.join(dir, 'long.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=64x114:r=2:d=130', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '130', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', long]);
    await assert.rejects(measureTake(long), /2 minutes/);
    assert.deepEqual(fs.readdirSync(paths.tmp).filter((f) => f.startsWith('take-') && !f.startsWith('take-long-') && !f.startsWith('take-test-')), [], 'no working folder left');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing quality measurements never give a clean setup verdict', () => {
  const v = takeVerdict({ ...clean, dark: null, youLuma: null, roomLuma: null, rawLufs: null, truePeakDbfs: null, speechDb: null, floorDb: null });
  assert.equal(v.ok, false);
  assert.ok(v.advice.some(a => a.id === 'unmeasured'));
  assert.equal(v.measured.truePeakDbfs, null, 'no invented peak');
});

test('a hard-clipped real audio fixture is warned about; its clean lower-level control passes', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'overload-test-'));
  try {
    const clipped = path.join(dir, 'clipped.mp4'), good = path.join(dir, 'good.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=720x1280:r=30:d=4', '-f', 'lavfi', '-i', 'aevalsrc=min(1\\,max(-1\\,5*sin(2*PI*220*t)))*gt(mod(t\\,1)\\,0.5):s=48000:d=4',
      '-vf', 'drawbox=x=200:y=320:w=320:h=780:color=0xb0b0b0:t=fill', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clipped]);
    const measured = await measureTake(clipped);
    assert.ok(measured.truePeakDbfs >= -0.1, `measured peak: ${measured.truePeakDbfs}`);
    assert.equal(takeVerdict(measured).ok, false);
    assert.ok(takeVerdict(measured).advice.some(a => a.id === 'overload'));
    await take(good, { room: 'black', you: '0xb0b0b0', amplitude: 0.3 });
    assert.equal(takeVerdict(await measureTake(good)).ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('black bars: a phone picture inside a webcam frame is found; a lit person in a dark room is not', async () => {
  const { barsFrom } = await import('../src/media/active-area.js');
  assert.deepEqual(barsFrom({ w: 508, h: 720, x: 386, y: 0, iw: 1280, ih: 720 }), { x: 386, y: 0, w: 508, h: 720, iw: 1280, ih: 720 });
  assert.equal(barsFrom({ w: 320, h: 1280, x: 200, y: 0, iw: 720, ih: 1280 }), null, 'too narrow for a camera picture');
  assert.equal(barsFrom({ w: 1240, h: 720, x: 20, y: 0, iw: 1280, ih: 720 }), null, 'a dark room edge, not bars');
});
