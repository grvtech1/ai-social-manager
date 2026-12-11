// P1B B1: what each scene already shows -> one of the looks, with a plain reason. Pure.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-from-storyboard.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { lookOfPoint, REASONS } from '../src/looks/from-storyboard.js';
import { AI_LOOKS } from '../src/looks/catalog.js';

const motion = (type) => ({ kind: 'motion', motion: { type } });
// Every kind pointKind (src/analytics/edit-learning.js) can answer, with the broll that makes it.
const SCENES = Object.freeze([
  ['face', { id: 's1', narration: 'Hello there.' }, 'face'],
  ['visual', { id: 's1', narration: 'x', broll: { kind: 'visual' } }, 'face'],
  ['stock', { id: 's1', narration: 'x', broll: { kind: 'stock', assetId: 'a1' } }, 'face'],
  ['page', { id: 's1', narration: 'x', broll: { kind: 'page', assetId: 'a1' } }, 'screen'],
  ['recording', { id: 's1', narration: 'x', broll: { kind: 'recording', assetId: 'a1' } }, 'screen'],
  ['ai', { id: 's1', narration: 'x', broll: { kind: 'ai', assetId: 'a1' } }, 'clip'],
  ['big', { id: 's1', narration: 'x', broll: motion('big') }, 'text'],
  ['rules', { id: 's1', narration: 'x', broll: motion('rules') }, 'text'],
  ['timeline', { id: 's1', narration: 'x', broll: motion('timeline') }, 'text'],
  ['access', { id: 's1', narration: 'x', broll: motion('access') }, 'text'],
  ['end', { id: 's1', narration: 'x', broll: motion('end') }, 'text'],
  ['quote', { id: 's1', narration: 'x', broll: motion('quote') }, 'text'],
]);

for (const [kind, scene, look] of SCENES) {
  test(`${kind} -> ${look}`, () => {
    const out = lookOfPoint(scene, null);
    assert.equal(out.look, look);
    assert.ok(out.reason.length > 0 && out.reason.length <= 200);
  });
}

test('the AI never plans riso or 3d, over every kind (and over broken scenes)', () => {
  const broken = [null, undefined, {}, { broll: null }, { broll: { kind: 'unknown' } }, { broll: { kind: 'motion' } }, { broll: { kind: 'motion', motion: { type: 'weird' } } }];
  for (const scene of [...SCENES.map((s) => s[1]), ...broken]) {
    const { look } = lookOfPoint(scene, null);
    assert.ok(AI_LOOKS.includes(look), `${JSON.stringify(scene)} gave ${look}`);
    assert.notEqual(look, 'riso');
    assert.notEqual(look, '3d');
  }
});

test('the fixed reason is plain, one sentence per kind, and stock says so', () => {
  assert.equal(lookOfPoint(SCENES[3][1], null).reason, 'A real page backs this line.');
  assert.equal(lookOfPoint(SCENES[6][1], null).reason, 'One big fact, shown as a card.');
  assert.equal(lookOfPoint(SCENES[0][1], null).reason, 'You say this to the camera.');
  assert.equal(lookOfPoint(SCENES[2][1], null).reason, 'A stock clip plays here.');
  assert.equal(lookOfPoint(SCENES[5][1], null).reason, 'An AI clip plays here.');
  assert.equal(lookOfPoint(SCENES[4][1], null).reason, 'Your screen recording plays here.');
  for (const text of Object.values(REASONS)) assert.doesNotMatch(text, /[^\x20-\x7e]/, 'plain ASCII, no emoji');
});

test("the storyboard's own reason wins when it is there", () => {
  const entry = { sceneId: 's1', kind: 'page', by: 'ai', why: 'The page shows the price he names.', notes: [] };
  assert.equal(lookOfPoint(SCENES[3][1], entry).reason, 'The page shows the price he names.');
  assert.equal(lookOfPoint(SCENES[3][1], entry).look, 'screen');
});

test('an empty or missing why falls back to the fixed sentence', () => {
  for (const why of ['', '   ', undefined, null, 7]) {
    assert.equal(lookOfPoint(SCENES[3][1], { kind: 'page', by: 'ai', why }).reason, 'A real page backs this line.', String(why));
  }
});

test("a point he changed keeps an old reason in the storyboard: that stale reason is not used", () => {
  const entry = { sceneId: 's1', kind: 'face', by: 'owner', why: 'You say this to the camera.', notes: [] };
  assert.equal(lookOfPoint(SCENES[3][1], entry).reason, 'A real page backs this line.');
});

test('the input scene and entry are never changed (frozen in, unchanged out)', () => {
  const scene = Object.freeze({ id: 's9', narration: 'x', broll: Object.freeze({ kind: 'motion', motion: Object.freeze({ type: 'big' }) }) });
  const entry = Object.freeze({ sceneId: 's9', kind: 'big', by: 'ai', why: 'One number.', notes: Object.freeze([]) });
  const before = JSON.stringify([scene, entry]);
  const out = lookOfPoint(scene, entry);
  assert.equal(JSON.stringify([scene, entry]), before);
  assert.ok(Object.isFrozen(out));
  assert.deepEqual({ ...out }, { look: 'text', reason: 'One number.' });
});
