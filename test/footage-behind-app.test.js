// The switch of the effects that go behind him: off, nothing changes anywhere; on, they are planned from this video.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawFootage, footageState, planOn } from '../src/media/footage-effects.js';
import { withoutHim } from '../src/media/footage-render.js';
import { fileURLToPath } from 'node:url';
import { himFor } from '../src/media/cutout/him.js';
import { settingsSchema } from '../src/core/settings.js';
import { ON_PAGE, WORDS, anchor, clip } from './footage-fx-helpers.js';

const effect = (id, name, word, params = {}, more = {}) => ({ id, effect: name, v: 1, anchor: anchor(word), params, by: 'owner', ...more });
const pkg = (...effects) => ({ editSettings: { effects } });
const state = (footageHim, ...effects) => footageState({ production: { footageEffects: true, footageHim } }, pkg(...effects));
const SHAPE = { headTop: 0.27, neck: 0.56, faceX: 0.5, head: { left: 0.29, right: 0.71, top: 0.27, bottom: 0.56 } };
const CARD = { cardOf: 's1', x: 0, y: 0, start: 2, end: 9 };

test('the switch is off unless it is set', () => {
  assert.equal(settingsSchema.shape.production.shape.footageHim.parse(undefined), false);
});

test('switched off the fingerprint is what it was; switched on only a video with such an effect changes', () => {
  const zoom = effect('fx1', 'zoom', 10);
  const word = effect('fx2', 'wallword', 20, { word: 'GO' });
  assert.deepEqual(state(true, zoom), state(false, zoom));
  assert.equal(Object.hasOwn(state(false, zoom, word), 'him'), false);
  assert.equal(state(true, zoom, word).him, true);
});

test('switched off a page on the wall leaves the page card of its point as it was', () => {
  const sheet = effect('fx1', 'wallpage', 10, {}, ON_PAGE);
  const plan = (cutOut, effects) => planOn({ words: WORDS, effects, clip: clip({ presenter: true, zooms: [], splits: [], cuts: [] }), overlays: [CARD], shape: SHAPE, cutOut });
  const off = plan(false, [sheet, effect('fx2', 'zoom', 40)]);
  assert.deepEqual(off.parts, plan(false, [effect('fx2', 'zoom', 40)]).parts);
  assert.deepEqual(off.replaced, []);
  assert.match(off.notes.find((n) => n.id === 'fx1').message, /switched off/);
  const on = plan(true, [sheet]);
  assert.deepEqual(on.replaced, ['s1'], on.notes.map((n) => n.message).join(' '));
  assert.equal(on.parts[0].cardOf, 's1');
  assert.equal(on.parts[0].inputs.him.frames, 'part');
});

const STACK = () => planOn({ words: WORDS, effects: [effect('fx1', 'zoom', 10, { sound: true }), effect('fx2', 'wallword', 12, { word: 'GO' })], clip: clip({ presenter: true, zooms: [], splits: [], cuts: [] }), shape: SHAPE, cutOut: true }).parts[0];

test('the wall is that of the recording of the effect behind him, not of another one that shares its part', async () => {
  const on = (id, takeId) => ({ id, anchor: { takeId } });
  const here = fileURLToPath(import.meta.url); // any file that is there
  const db = { get: (_sql, id) => ({ id, path: here, sha256: id }) };
  const him = himFor({ db, contentId: 'vid', effects: [on('fx1', 'take_a'), on('fx2', 'take_b')], ownRoom: true, models: async () => ({}), find: async ({ hash }) => ({ failed: hash }) });
  assert.deepEqual(await him({ part: { id: 'fx1+fx2', behindId: 'fx2', inputs: { him: {} } }, first: 0, count: 1 }), { failed: 'take_b' });
});

test('he cannot be cut out: the part is drawn without what goes behind him, and only that effect says why', async () => {
  const part = STACK();
  assert.equal(part.id, 'fx1+fx2');
  assert.equal(part.behindId, 'fx2');
  const bare = withoutHim(part);
  assert.deepEqual(Object.keys(bare.inputs), ['a']);
  assert.equal(bare.scene.behind, undefined);
  assert.deepEqual(bare.scene.camera, part.scene.camera);
  assert.ok(part.sounds.some((s) => s.behind), 'the plan knows which sound is the word\'s');
  assert.ok(bare.sounds.length && bare.sounds.every((s) => !s.behind), 'the zoom keeps its sound');
  const state = { parts: [part], notes: [{ id: 'fx1', drawn: true, message: '' }], sounds: [], under: [], over: [], changes: [], failed: false };
  const made = await drawFootage(state, 'under', {}, { dir: '.', log: () => {}, draw: async () => [{ file: 'x.mp4', without: { id: 'fx2', message: 'no cut-out' }, sounds: bare.sounds }] });
  assert.deepEqual(made.under, [{ file: 'x.mp4', startFrame: part.startFrame, frames: part.frames }]);
  assert.deepEqual(made.notes.filter((n) => !n.drawn), [{ id: 'fx2', message: 'no cut-out', drawn: false }]);
  assert.deepEqual(made.sounds, bare.sounds);
  assert.equal(made.failed, true, 'the video is filed apart, so the next render tries again');
});
