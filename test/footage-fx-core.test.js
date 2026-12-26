// The pure parts of the engine: motions, settings checks, the table of places, source frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MOTIONS, progress, through } from '../src/footage-fx/core/motions.js';
import { checkControls } from '../src/footage-fx/core/controls.js';
import { PLACES, cannotShare } from '../src/footage-fx/core/places.js';
import { sourceFrame } from '../src/footage-fx/core/frames.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';

const near = (a, b, within = 1e-9) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);

test('motions: exactly at rest before they start and exactly there once they have settled', () => {
  assert.deepEqual(Object.keys(MOTIONS).sort(), ['glide', 'linear', 'snappy', 'springy', 'steps']);
  for (const [name, motion] of Object.entries(MOTIONS)) {
    assert.equal(progress(name, 3, 3, motion.frames), 0, name);
    assert.equal(progress(name, 2, 3, motion.frames), 0, name);
    assert.equal(progress(name, 3 + motion.frames * motion.tail, 3, motion.frames), 1, name);
    assert.equal(progress(name, 900, 3, motion.frames), 1, name);
  }
});

test('motions: they have arrived when their frames are over (springy crosses there), and are not there far before', () => {
  for (const [name, { frames }] of Object.entries(MOTIONS)) {
    assert.ok(progress(name, frames, 0, frames) >= 0.999, name);
    assert.ok(progress(name, frames - 1, 0, frames) >= 0.6, `${name} is close one frame before`);
    assert.ok(progress(name, 1, 0, frames) < 0.7, `${name} starts from rest`);
  }
});

test('motions: springy goes past and comes back by under a tenth; the others never pass 1', () => {
  const peak = (name) => Math.max(...Array.from({ length: 400 }, (_, i) => progress(name, i / 10, 0, 10)));
  assert.ok(peak('springy') > 1.03 && peak('springy') < 1.1, String(peak('springy')));
  for (const name of ['glide', 'snappy', 'linear', 'steps']) assert.equal(peak(name), 1, name);
});

test('motions: steps hold three poses and are the same for every moment of one frame', () => {
  const at = (t) => progress('steps', t, 0, 6);
  near(at(1), 1 / 3);
  assert.equal(at(1.4), at(0.6));
  near(at(3), 2 / 3);
  assert.equal(at(6), 1);
});

test('the whip curve: symmetric, exact at both ends, fastest in the middle', () => {
  for (const k of [2.4, 3.4]) {
    assert.equal(through(0, k), 0);
    assert.equal(through(1, k), 1);
    near(through(0.5, k), 0.5);
    near(through(0.3, k) + through(0.7, k), 1);
    assert.ok(through(0.55, k) - through(0.45, k) > 3 * (through(0.15, k) - through(0.05, k)), 'slow ends, fast middle');
  }
});

test('settings: every kind of control takes its own values and nothing else', () => {
  const controls = {
    size: { kind: 'choice', options: { small: 1, big: 2 }, start: 'small' },
    at: { kind: 'point', start: 'face' },
    hold: { kind: 'seconds', min: 0.2, max: 4, start: 'words' },
    blur: { kind: 'amount', min: 0, max: 1, start: 0.5 },
    sound: { kind: 'toggle', start: false },
  };
  const ok = (params) => checkControls(controls, params).success;
  assert.ok(ok({}));
  assert.ok(ok({ size: 'big', at: { x: 0, y: 1 }, hold: 4, blur: 0, sound: true }));
  for (const bad of [{ speed: 1 }, { size: 'huge' }, { size: 'toString' }, { at: { x: 2, y: 0 } }, { at: { x: 0.5, y: 0.5, z: 1 } }, { at: 'face' },
    { hold: 0.1 }, { hold: 5 }, { hold: 'words' }, { blur: -0.1 }, { blur: Number.NaN }, { sound: 1 }, null, [], 'x']) assert.equal(ok(bad), false, JSON.stringify(bad));
  assert.deepEqual(checkControls(controls, { size: 'big' }).data, { size: 'big' });
});

test('recipes are frozen data: no functions anywhere', () => {
  const walk = (value, path) => {
    assert.notEqual(typeof value, 'function', path);
    if (value && typeof value === 'object') {
      assert.ok(Object.isFrozen(value), `${path} is not frozen`);
      for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
    }
  };
  walk(RECIPES, 'RECIPES');
});

test('places: every pair of places either shares the scene or says why not', () => {
  const effect = (place) => ({ hook: 'under', startFrame: 0, frames: 10, tracks: [{ place }] });
  const one = ['ground', 'footage', 'stamp', 'join', 'page', 'print'];
  // a page fills the frame: nothing that changes the picture under it can be drawn with it, in either order
  const hidden = ['ground', 'footage', 'wall', 'him', 'camera', 'stamp', 'tag', 'print'];
  const covered = (a, b) => a === 'page' && hidden.includes(b);
  // one thing at a time behind him; a stopped picture takes nothing that moves or lies on it; his wall stays his wall
  const behind = (a, b) => (['wall', 'print'].includes(a) && ['wall', 'print'].includes(b))
    || (a === 'print' && ['camera', 'ground', 'footage', 'stamp', 'tag', 'front'].includes(b))
    || (a === 'wall' && ['ground', 'stamp', 'tag'].includes(b));
  assert.deepEqual(Object.keys(PLACES), ['ground', 'footage', 'wall', 'him', 'front', 'stamp', 'tag', 'camera', 'page', 'print', 'join', 'finish']);
  for (const first of Object.keys(PLACES)) {
    for (const second of Object.keys(PLACES)) {
      const why = cannotShare(effect(second), [effect(first)]);
      const refused = (first === second && one.includes(first)) || covered(first, second) || covered(second, first) || behind(first, second) || behind(second, first);
      assert.equal(why !== null, refused, `${first} + ${second}: ${why}`);
    }
  }
});

test('places: only effects of one hook that are on screen together can meet', () => {
  const join = (extra) => ({ hook: 'over', startFrame: 0, frames: 10, tracks: [{ place: 'join' }], ...extra });
  assert.equal(cannotShare(join(), [join({ startFrame: 10 })]), null);
  assert.equal(cannotShare(join(), [join({ hook: 'under' })]), null);
  assert.equal(typeof cannotShare(join(), [join({ startFrame: 9 })]), 'string');
});

test('the source frame of a part: the video\'s own frame, held at the first and last real one', () => {
  const part = { startFrame: 100, inputs: { a: { first: 100, count: 6 }, b: { first: 106, count: 6 } } };
  assert.deepEqual([0, 5, 6, 11].map((k) => sourceFrame(part, 'a', k)), [100, 105, 105, 105]);
  assert.deepEqual([0, 5, 6, 11].map((k) => sourceFrame(part, 'b', k)), [106, 106, 106, 111]);
});
