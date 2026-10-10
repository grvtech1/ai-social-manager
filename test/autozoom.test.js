// Screen recordings zoom in on each moment of action: where the screen changed, eased in and out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths } from '../src/config.js';
import { changedBox, changeBoxes, isFramedFor, viewExpr, zoomPlan } from '../src/media/autozoom.js';
import { ffmpeg } from '../src/media/ffmpeg.js';

test('the changed area of a difference frame, ignoring stray pixels', () => {
  const w = 20;
  const h = 20;
  const diff = new Uint8Array(w * h);
  for (let y = 2; y < 5; y += 1) for (let x = 10; x < 18; x += 1) diff[y * w + x] = 200;
  const box = changedBox(diff, w, h);
  assert.deepEqual(box, { x1: 0.5, x2: 0.9, y1: 0.1, y2: 0.25 });
  assert.equal(changedBox(new Uint8Array(w * h), w, h), null);
});

test('a small change zooms in on it; a whole new screen is shown whole; the end zooms back out', () => {
  const views = zoomPlan([
    { t: 2, x1: 0.1, x2: 0.4, y1: 0.05, y2: 0.12 }, // a button at the top
    { t: 2.25, x1: 0.12, x2: 0.42, y1: 0.05, y2: 0.12 }, // the same spot: no new move
    { t: 5, x1: 0, x2: 1, y1: 0, y2: 1 }, // a new screen
  ], { duration: 9 });
  assert.equal(views[0].z, 1);
  assert.ok(views[1].z > 1.5 && Math.abs(views[1].cy - 0.085) < 0.01, JSON.stringify(views[1]));
  assert.deepEqual(views.slice(2).map((v) => v.z), [1]);
  // A recording sped up 2×: its moments come twice as early in the video.
  assert.ok(Math.abs(zoomPlan([{ t: 4, x1: 0.1, x2: 0.3, y1: 0.4, y2: 0.5 }], { duration: 9, speed: 2 })[1].t - 1.85) < 1e-9);
});

test('typing on a phone: the text box that changes above the keyboard is the action, not the keys', () => {
  const w = 20;
  const h = 40;
  const diff = new Uint8Array(w * h);
  for (let y = 8; y < 10; y += 1) for (let x = 3; x < 12; x += 1) diff[y * w + x] = 200; // letters appear in the box
  for (let y = 26; y < 38; y += 1) for (let x = 1; x < 19; x += 1) diff[y * w + x] = 200; // the keyboard flickers
  assert.ok(changedBox(diff, w, h).y2 > 0.9, 'without a preference the box spans both');
  const box = changedBox(diff, w, h, { preferAbove: 0.6 });
  assert.ok(box.y1 >= 0.2 && box.y2 <= 0.25 && box.focus, JSON.stringify(box));
  // Only keys changed (nothing above): not an action to follow.
  const keys = new Uint8Array(w * h);
  for (let y = 33; y < 36; y += 1) for (let x = 5; x < 15; x += 1) keys[y * w + x] = 200;
  assert.equal(changedBox(keys, w, h, { preferAbove: 0.6 }), null);
  // A sheet sliding up over the bottom half is a real change.
  const sheet = new Uint8Array(w * h);
  for (let y = 22; y < 40; y += 1) for (let x = 0; x < w; x += 1) sheet[y * w + x] = 200;
  assert.ok(changedBox(sheet, w, h, { preferAbove: 0.6 }).y1 > 0.5);
});

test('a few new letters in a text box above the keyboard are followed, though smaller than a tap', () => {
  const fit = { x: 0.25, y: 1 };
  const letters = { t: 2, x1: 0.1, x2: 0.16, y1: 0.42, y2: 0.44, focus: true }; // 0.0012 of the screen
  const views = zoomPlan([letters], { duration: 6, fit });
  assert.ok(Math.abs(views[0].cy - 0.43) < 0.01, JSON.stringify(views));
  assert.equal(zoomPlan([{ ...letters, focus: false }], { duration: 6, fit })[0].cy, 0.5, 'the same speck without the focus mark is noise');
});

test('a tall phone recording in a wide frame fills its width and follows the action; it never shrinks back', () => {
  // The recording fills a quarter of the frame's width when shown whole: unreadable.
  const fit = { x: 0.25, y: 1 };
  const views = zoomPlan([
    { t: 1, x1: 0.1, x2: 0.9, y1: 0.40, y2: 0.46 }, // the text box
    { t: 3, x1: 0, x2: 1, y1: 0, y2: 1 }, // a scroll: the whole screen moves
    { t: 5.5, x1: 0.2, x2: 0.8, y1: 0.78, y2: 0.82 }, // a toggle further down
  ], { duration: 9, fit });
  assert.equal(views[0].z, 4, 'width filled from the start');
  assert.ok(Math.abs(views[0].cy - 0.43) < 0.01, `opens on the first action (${views[0].cy})`);
  assert.ok(views.every((v) => v.z >= 4 && v.z <= 6), JSON.stringify(views));
  assert.ok(Math.abs(views.at(-1).cy - 0.8) < 0.01, 'ends on the last action');
  assert.equal(zoomPlan([], { duration: 4, fit })[0].z, 4, 'no change: still width-filled');
});

test('views ease from one to the next', () => {
  const views = [{ t: 0, z: 1, cx: 0.5, cy: 0.5 }, { t: 2, z: 2, cx: 0.3, cy: 0.1 }];
  const at = (T) => Function('clip', 'lt', 'iff', `return ${viewExpr(views, 'z', String(T)).replace(/if\(/g, 'iff(')}`)(
    (v, lo, hi) => Math.min(hi, Math.max(lo, v)), (a, b) => (a < b ? 1 : 0), (c, a, b) => (c ? a : b),
  );
  assert.equal(at(1), 1);
  assert.ok(at(2.175) > 1.3 && at(2.175) < 1.7, 'halfway through the move');
  assert.equal(at(3), 2);
});

test('changes are found in a real recording', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, `rec-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xf2f2f2:s=270x600:r=30:d=4', '-vf', "drawbox=x=20:y=30:w=230:h=40:color=0x3366ff:t=fill:enable='gte(t,2)'", '-pix_fmt', 'yuv420p', file]);
  const boxes = await changeBoxes(file, { start: 0, seconds: 4 });
  assert.equal(boxes.length, 1);
  assert.ok(Math.abs(boxes[0].t - 2) < 0.3 && boxes[0].y2 < 0.15, JSON.stringify(boxes));
});

test('a clip already made to the shape of its frame is shown as it is; other recordings still zoom', () => {
  const rect = { w: 850, h: 371 };
  assert.equal(isFramedFor(1700, 742, rect), true, 'a page band made for this card');
  assert.equal(isFramedFor(1080, 960, rect), false);
  assert.equal(isFramedFor(1920, 1080, rect), false, 'a desktop recording');
  assert.equal(isFramedFor(1080, 2400, rect), false, 'a phone recording');
});
