// object-cutout.test.mjs - the PURE half of a see-through object: how many frames, which rectangle is kept, how big the pictures are, the v 2 record
// a desk engine reads, and the command line's refusals. No browser, no render; the pixels are browser.cutout.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CUTOUT_FPS, CUTOUT_MAX_FRAMES, CUTOUT_MAX_PX, DESK_W, cutoutFrames, sampleFrames, keptBox, isInside, outSize, cutoutRecord } from '../../src/reels/engine/lib/object-cutout.mjs';
import { objectShotSpec } from '../../src/reels/engine/lib/object-shot.mjs';
import { OBJECT_IDS } from '../../src/reels/engine/lib/object-pick.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const LINE = 'Google ne Chrome update kiya';

test('15 pictures a second and at most 60: 4 s is the longest cut-out, and it says so', () => {
  assert.equal(CUTOUT_FPS, 15); assert.equal(CUTOUT_MAX_FRAMES, 60); assert.equal(CUTOUT_MAX_PX, 820);
  assert.equal(cutoutFrames(4), 60);
  assert.equal(cutoutFrames(2), 30);
  assert.equal(cutoutFrames(1), 15);
  assert.throws(() => cutoutFrames(4.5), /at most 4 s/);
  assert.throws(() => cutoutFrames(0.5), /duration/);
  assert.throws(() => cutoutFrames(NaN), /duration/);
});

test('the sampled frames that decide the rectangle: the first, the last, the frames round each event, and never one outside the beat', () => {
  const s = sampleFrames(60, [2]);
  for (const i of [0, 59, 30, 32, 33]) assert.ok(s.includes(i), `frame ${i} in ${s}`);
  assert.ok(s.every((i, n) => Number.isInteger(i) && i >= 0 && i < 60 && (n === 0 || i > s[n - 1])), `sorted, inside, no doubles: ${s}`);
  assert.ok(s.length <= 24, `${s.length} samples`);
  assert.deepEqual(sampleFrames(1, []), [0]);
  assert.ok(sampleFrames(60, [99]).every((i) => i < 60));
});

test('the kept rectangle: the union of the drawn boxes with a margin, inside the frame; nothing drawn is an error', () => {
  const k = keptBox([{ x: 200, y: 600, w: 500, h: 400 }, { x: 180, y: 640, w: 560, h: 420 }], 1080, 1920);
  assert.ok(k.x < 180 && k.y < 600 && k.x + k.w > 740 && k.y + k.h > 1060, JSON.stringify(k));
  assert.ok(k.x >= 180 - 24 && k.x + k.w <= 740 + 24, 'a small margin, not the frame');
  assert.deepEqual(keptBox([{ x: 0, y: 0, w: 1080, h: 1920 }], 1080, 1920), { x: 0, y: 0, w: 1080, h: 1920 });
  assert.throws(() => keptBox([null, null], 1080, 1920), /nothing is drawn/);
  assert.ok(isInside({ x: 200, y: 600, w: 500, h: 400 }, k));
  assert.ok(!isInside({ x: k.x - 1, y: 600, w: 500, h: 400 }, k));
});

test('the picture size: sharp enough for the desk (1.4 times its width there), never over 820 px on a side, never enlarged', () => {
  assert.deepEqual(outSize({ w: 900, h: 720 }, 460), { w: 644, h: 515 });
  const tall = outSize({ w: 400, h: 1200 }, 300);
  assert.ok(tall.h === 820 && tall.w === 273, JSON.stringify(tall));
  assert.deepEqual(outSize({ w: 300, h: 200 }, 460), { w: 300, h: 200 });
});

test('the desk width is a hand table with one entry for each of the 16 objects', () => {
  assert.equal(OBJECT_IDS.length, 16);
  assert.deepEqual(Object.keys(DESK_W).sort(), [...OBJECT_IDS].sort());
  for (const [id, w] of Object.entries(DESK_W)) assert.ok(Number.isInteger(w) && w >= 160 && w <= 520, `${id}: ${w}`);
  assert.ok(DESK_W.lightbulb_led < DESK_W.alarm_clock_01 && DESK_W.alarm_clock_01 < DESK_W.classic_laptop, 'small things are smaller');
});

test('the see-through shot: no background, nothing of the page moves it, and the other shots lose the light stripe and the glow', () => {
  const none = objectShotSpec({ line: LINE, duration: 4, bg: 'none' }).spec;
  assert.deepEqual(none.beats[0].params, { object: 'classic_laptop', bg: 'none' });
  assert.deepEqual(none.motion, { glint: 0, bloom: 0, drift: 0, parallax: 0, float: 0, grain: 0 });
  assert.deepEqual(objectShotSpec({ line: LINE }).spec.motion, { glint: 0, bloom: 0 });
});

test('the record, version 2: what a desk engine needs to lay it down, and the licence of the model', () => {
  const r = objectShotSpec({ line: LINE, duration: 4, bg: 'none', events: [1.2] });
  const rec = cutoutRecord({ ...r, frames: 60, size: { w: 644, h: 515 }, duration: 4 });
  assert.deepEqual([rec.v, rec.kind, rec.type, rec.first, rec.frames, rec.ext, rec.w, rec.h, rec.fps, rec.duration, rec.still, rec.deskW],
    [2, 'aipop.insert', 'cutout', 1, 60, 'webp', 644, 515, 15, 4, 'still.png', DESK_W.classic_laptop]);
  assert.deepEqual(rec.events, [{ t: 1.2, cue: 'soft-hit' }]);
  assert.equal(rec.line, LINE); assert.equal(rec.object, 'classic_laptop'); assert.deepEqual(rec.colours, []);
  assert.equal(rec.licences.length, 1);
  const [l] = rec.licences;
  assert.equal(l.what, '3D model classic_laptop'); assert.equal(l.licence, 'CC0 1.0'); assert.match(l.page, /polyhaven\.com/); assert.match(l.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(cutoutRecord({ ...objectShotSpec({ line: LINE, bg: 'none' }), frames: 30, size: { w: 10, h: 10 }, duration: 2 }).events, []);
});

test('the command line refuses bad input with exit 2, and a line that names no object with exit 1, without starting a browser', (t) => {
  const dir = makeTmp(t, 'object-cutout-cli-'), tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine', 'object-cutout.mjs');
  const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' });
  assert.equal(run().status, 2);
  assert.equal(run('--line', LINE).status, 2);
  const long = run('--line', LINE, '--out', dir, '--dur', '6');
  assert.equal(long.status, 2); assert.match(long.stderr, /at most 4 s/);
  const bad = run('--line', LINE, '--out', dir, '--event', 'x');
  assert.equal(bad.status, 2); assert.match(bad.stderr, /--event/);
  const none = run('--line', 'Aaj ka din bahut accha hai', '--out', path.join(dir, 'none'));
  assert.equal(none.status, 1, none.stderr);
  assert.ok(!fs.existsSync(path.join(dir, 'none', 'insert.json')));
});
