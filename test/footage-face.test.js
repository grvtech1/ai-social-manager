// A video shown as recorded has no cut-out, so the render never measured his face and the effects aimed at a guess. For
// effects that aim at him it is measured from a small cut-out made for that alone (the model and FFmpeg stand in here).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { measureHim } from '../src/media/footage-face.js';
import { SAMPLE_FPS } from '../src/media/silhouette.js';

const SHAPE = { headTop: 0.3, neck: 0.55, faceY: 0.445 };

function run(effects, { made = { r: {}, engine: 'modnet' }, shape = SHAPE, fails = null, behind } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'footage-face-'));
  const calls = { cut: [], read: [], warn: [] };
  const cut = async (options) => {
    calls.cut.push(options);
    if (made) fs.writeFileSync(options.out, 'matte');
    return made;
  };
  const read = async (file, options) => {
    calls.read.push({ file, ...options });
    if (fails) throw new Error(fails);
    return shape;
  };
  const log = (message, _detail, level) => { if (level === 'warn') calls.warn.push(message); };
  const result = measureHim('presenter.mp4', effects.map((effect) => ({ effect })), { dir, seconds: 42, log, cut, read, behind });
  return result.then((value) => ({ value, calls, dir, left: fs.readdirSync(dir) }));
}

test('an effect that aims at him gets his outline measured, from a cut-out at the rate the outline is read', async () => {
  // a number tag hangs beside him, and a tear runs where his eyes are not
  for (const effect of ['zoom', 'snap', 'push', 'stamp', 'tag', 'tear']) {
    const { value, calls, dir, left } = await run([effect]);
    assert.deepEqual(value, SHAPE, effect);
    assert.equal(calls.cut[0].video, 'presenter.mp4');
    assert.equal(calls.cut[0].rate, SAMPLE_FPS);
    assert.equal(path.dirname(calls.cut[0].out), dir);
    assert.deepEqual(calls.read[0], { file: calls.cut[0].out, dir, seconds: 42 });
    assert.deepEqual(left, [], 'the cut-out is not kept');
  }
});

test('effects that do not aim at him cost nothing', async () => {
  const { value, calls } = await run(['whip', 'page', 'marker', 'circle', 'roll', 'tilt']);
  assert.equal(value, null);
  assert.equal(calls.cut.length, 0);
});

test('without the cut-out model, or when measuring fails, the render goes on and says so', async () => {
  const none = await run(['zoom'], { made: null });
  assert.equal(none.value, null);
  assert.equal(none.calls.read.length, 0);
  assert.match(none.calls.warn[0], /face could not be measured/);
  const broken = await run(['zoom'], { fails: 'no frames' });
  assert.equal(broken.value, null);
  assert.match(broken.calls.warn[0], /face could not be measured.*no frames/);
  assert.deepEqual(broken.left, []);
  const nobody = await run(['zoom'], { shape: null });
  assert.equal(nobody.value, null);
  assert.match(nobody.calls.warn[0], /face could not be measured/);
});

test('a word or a page on his wall and the photo print get him measured, only while the app puts things behind him', async () => {
  for (const effect of ['wallword', 'wallpage', 'freeze']) {
    const on = await run([effect], { behind: true });
    assert.deepEqual(on.value, SHAPE, effect);
    assert.equal(on.calls.cut.length, 1, effect);
    const off = await run([effect]);
    assert.equal(off.value, null, effect);
    assert.equal(off.calls.cut.length, 0, 'switched off: no cut-out of him for it');
  }
  assert.equal((await run(['whip'], { behind: true })).calls.cut.length, 0);
});
