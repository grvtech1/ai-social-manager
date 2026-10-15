// Your own studio photo, brought to the light of the room you really sat in (15 Oct, the bookshelf
// video): where it meets you it is as bright as your wall was and most of the way to its colour, so
// the edge of your cut-out sits in it like one picture. Your own pixels never change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { studioCacheInput, studioCacheKey, studioClip } from '../src/media/matte.js';
import { PHOTO_GRADE_VERSION, applyGrade, roomGrade, ycc } from '../src/media/backdrop-grade.js';

const FAKE = path.join(import.meta.dirname, 'fixtures', 'fake-rvm-worker.mjs');

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}

async function yccAt(file, t, x, y) {
  const raw = path.join(path.dirname(file), `px-${process.pid}-${Date.now()}.rgb`);
  await ffmpeg(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x - 8}:${y - 8},format=rgb24`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  const rgb = [0, 1, 2].map((c) => {
    let s = 0;
    for (let i = c; i < b.length; i += 3) s += b[i];
    return s / (b.length / 3);
  });
  return ycc(rgb);
}

test('roomGrade: the photo near you takes your wall\'s brightness and most of its colour, a little less saturated', () => {
  const wall = ycc([128, 144, 160]);
  const photo = ycc([96, 80, 64]);
  const g = roomGrade({ wall, photo });
  assert.ok(Math.abs(g.gain - wall[0] / photo[0]) < 1e-9);
  // After the grade the photo's own colour is 0.9 of its distance from grey, then 70 % of the way to the wall's.
  const cbAfter = 128 + (photo[1] - 128) * 0.9 + g.cb;
  assert.ok(Math.abs(cbAfter - (128 + (photo[1] - 128) * 0.9 + 0.7 * (wall[1] - (128 + (photo[1] - 128) * 0.9)))) < 1e-9);
  // A photo far darker or brighter than the room is moved at most so far (no blown-out or muddy room).
  assert.equal(roomGrade({ wall: [240, 128, 128], photo: [40, 128, 128] }).gain, 1.8);
  assert.equal(roomGrade({ wall: [20, 128, 128], photo: [200, 128, 128] }).gain, 0.5);
});

test('applyGrade: a new picture, the given one untouched; grey stays grey when the room is grey', () => {
  const src = Buffer.from([100, 100, 100, 200, 50, 50]);
  const copy = Buffer.from(src);
  const out = applyGrade(src, { gain: 1.2, cb: 0, cr: 0 });
  assert.deepEqual(src, copy, 'the photo is not changed in place');
  assert.notEqual(out, src);
  assert.deepEqual([...out.subarray(0, 3)], [120, 120, 120]);
  const [y] = ycc([...out.subarray(3, 6)]);
  assert.ok(Math.abs(y - ycc([200, 50, 50])[0] * 1.2) < 1.5);
});

test('studio photo: graded to your wall where it meets you, given a moving grain; you stay as recorded; cached under the new look', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 180_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'room-'));
  // A blue-grey wall (the whole clip; the fake cut-out keeps the middle box as "you").
  const clip = path.join(dir, 'me.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x8090A0:s=360x640:r=30:d=1.5', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1.5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  // A dark, warm photo of a studio.
  const photo = path.join(dir, 'shelf.png');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x605040:s=720x1280', '-frames:v', '1', photo]);
  const settings = defaultSettings();
  const lines = [];
  const out = await withEnv({ ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: process.execPath, ASM_MATTE_RVM_SCRIPT: FAKE }, () => studioClip({ dir, video: clip, settings, grade: 'neutral', backdropFile: photo, log: (m) => lines.push(m) }));
  assert.equal(out, path.join(paths.data, 'cache', 'studio', `${studioCacheKey(await sha256File(clip), settings, 'neutral', 'rvm', 0, await sha256File(photo))}.mp4`));
  assert.ok(lines.some((l) => /brought to the light of the room you recorded in/.test(l)), lines.join('\n'));
  const wall = ycc([0x80, 0x90, 0xa0]);
  const before = ycc([0x60, 0x50, 0x40]);
  // Just left of you (the box runs from x 90): the photo, now as bright as your wall was.
  const near = await yccAt(out, 0.5, 70, 320);
  assert.ok(Math.abs(near[0] - wall[0]) < 12, `photo next to you at your wall's brightness (${near[0].toFixed(0)} vs ${wall[0].toFixed(0)}; it was ${before[0].toFixed(0)})`);
  assert.ok(near[1] > before[1] + 8, `and moved towards its colour (Cb ${near[1].toFixed(0)}, was ${before[1].toFixed(0)}, wall ${wall[1].toFixed(0)})`);
  // You: exactly as recorded.
  const you = await yccAt(out, 0.5, 180, 320);
  assert.ok(Math.abs(you[0] - wall[0]) < 6, `you stay as recorded (${you[0].toFixed(0)})`);
  // The cache key carries the grade's version (photo clips made before it are not reused).
  assert.equal(studioCacheInput('abc', settings, 'neutral', 'rvm', 0, 'f00d').backdrop, `photo:f00d:${PHOTO_GRADE_VERSION}`);
});
