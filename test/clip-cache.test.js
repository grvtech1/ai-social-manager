// Page and motion clips kept between renders: the same inputs copy the clip made before; any change
// to them makes it again; a broken entry is made again, never a failed render.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { cachedClip, clipKey } from '../src/media/clip-cache.js';

test('clipKey: the same inputs in any key order give the same key; a change gives another', () => {
  assert.equal(clipKey({ a: 1, b: { c: [1, 2] } }), clipKey({ b: { c: [1, 2] }, a: 1 }));
  assert.notEqual(clipKey({ a: 1 }), clipKey({ a: 2 }));
});

test('cachedClip: made once, then copied; other inputs are made again; a broken entry is remade', async () => {
  const dir = fs.mkdtempSync(path.join(paths.data, 'clips-'));
  let made = 0;
  const make = (file, body) => async () => {
    made += 1;
    fs.writeFileSync(file, body);
    return { file, sounds: [{ t: 1, kind: 'pop' }], notes: [] };
  };
  const inputs = { v: 'test', spec: { value: `x-${Date.now()}` } };
  const a = path.join(dir, 'motion_1.mp4');
  const first = await cachedClip({ inputs, file: a, make: make(a, 'clip one') });
  assert.equal(first.cached, undefined);
  const b = path.join(dir, 'motion_2.mp4');
  const second = await cachedClip({ inputs, file: b, make: make(b, 'never') });
  assert.equal(second.cached, true);
  assert.equal(fs.readFileSync(b, 'utf8'), 'clip one', 'copied from the cache');
  assert.deepEqual(second.sounds, [{ t: 1, kind: 'pop' }], 'its sounds come back with it');
  assert.equal(made, 1);
  await cachedClip({ inputs: { ...inputs, spec: { value: 'other' } }, file: b, make: make(b, 'clip two') });
  assert.equal(made, 2);
  fs.rmSync(path.join(paths.media, 'clip-cache', `${clipKey(inputs)}.mp4.json`));
  await cachedClip({ inputs, file: b, make: make(b, 'clip three') });
  assert.equal(made, 3, 'no notes beside it: made again');
  fs.rmSync(dir, { recursive: true, force: true });
});
