// browser.cutout.test.mjs - the see-through object in a real page (takes the render lock, one chrome at a time, the lead runs it):
//  1. object-cutout.mjs on a spoken line: 30 pictures, the corners are see-through (alpha 0), the object is solid (alpha 255), nothing touches the edge.
//  2. what is drawn stays inside the crop rectangle the template reports (what a desk cuts a clip to): the camera's numbers and the picture agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { ensureMouth } from '../../src/reels/engine/lib/mouthfile.mjs';
import { writeObjectShot } from '../../src/reels/engine/lib/object-shot.mjs';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { SHOT_HIDE } from '../../src/reels/engine/lib/shot-profile.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const LINE = 'Google ne Chrome update kiya';
const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine', 'object-cutout.mjs');

/** {w, h, rgba} of a picture file that must be w x h */
function rgbaOf(file, w, h) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(r.stdout.length, w * h * 4, `${file} is ${w}x${h}`);
  return { w, h, rgba: r.stdout };
}

test('the cut-out: pictures with alpha, see-through at the corners, solid on the object, whole', (t) => {
  const dir = makeTmp(t, 'cutout-');
  const run = spawnSync(process.execPath, [tool, '--line', LINE, '--out', dir, '--dur', '2', '--gpu', 'swiftshader'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, 'insert.json'), 'utf8'));
  assert.equal(rec.frames, 30);
  assert.ok(Math.max(rec.w, rec.h) <= 820);
  assert.equal(fs.readdirSync(dir).filter((f) => /^f\d{4}\.webp$/.test(f)).length, 30);
  for (const name of ['f0001.webp', 'f0030.webp', 'still.png']) {
    const { w, h, rgba } = rgbaOf(path.join(dir, name), rec.w, rec.h), alpha = (x, y) => rgba[(y * w + x) * 4 + 3];
    for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) assert.equal(alpha(x, y), 0, `${name}: corner ${x},${y}`);
    let solid = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] === 255) solid++;
    assert.ok(solid > 0.3 * w * h, `${name}: ${solid} solid pixels of ${w * h}`);
    for (let x = 0; x < w; x++) assert.ok(alpha(x, 0) === 0 && alpha(x, h - 1) === 0, `${name}: the object touches the top or bottom at ${x}`);
    for (let y = 0; y < h; y++) assert.ok(alpha(0, y) === 0 && alpha(w - 1, y) === 0, `${name}: the object touches a side at ${y}`);
  }
});

test('what is drawn stays inside the crop rectangle the template reports', async (t) => {
  const dir = makeTmp(t, 'cutout-crop-');
  const S = loadSpec(writeObjectShot(dir, { line: LINE, duration: 2, bg: 'none' }).specFile);
  await withSession(S, { gpu: 'swiftshader', hide: SHOT_HIDE, mouthFile: ensureMouth(S), owner: 'reel engine runner (tests)' }, async (s) => {
    for (const at of [0, 1, 1.96]) {
      await s.seek(at);
      const ink = await s.ink(), { crop } = (await s.report()).extra;
      assert.ok(ink.x >= crop.x && ink.y >= crop.y && ink.x + ink.w <= crop.x + crop.w && ink.y + ink.h <= crop.y + crop.h, `t ${at}: drawn ${JSON.stringify(ink)}, crop ${JSON.stringify(crop)}`);
    }
  });
});
