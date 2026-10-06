// Screen recordings zoom in on each moment of action: where the screen changed, eased in and out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths } from '../src/config.js';
import { changedBox, changeBoxes, viewExpr, zoomPlan } from '../src/media/autozoom.js';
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
