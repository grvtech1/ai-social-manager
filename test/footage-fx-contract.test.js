// What every effect in the registry must have; a new effect is checked here without a new test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFECTS, EFFECT_IDS } from '../src/footage-fx/registry.js';
import { WORDS, clip, whip, zoom } from './footage-fx-helpers.js';
import { wordFrames } from '../src/footage-fx/frames.js';

// the zoom stands on word 10, the whip on word 33 beside the change of picture
const SAMPLE = { zoom: { ...zoom('fx1', 10), word: 10 }, whip: { ...whip('fx1', 33), word: 33 } };

test('the registry: zoom and whip, each file under its own id', () => {
  assert.deepEqual(EFFECT_IDS, ['zoom', 'whip']);
  for (const id of EFFECT_IDS) assert.equal(EFFECTS[id].id, id);
});

test('every effect has a version, a hook, a name, strict settings with good defaults, needs and preview numbers', () => {
  for (const effect of Object.values(EFFECTS)) {
    assert.ok(Number.isInteger(effect.version) && effect.version >= 1, effect.id);
    assert.ok(['under', 'over'].includes(effect.hook), effect.id);
    assert.ok(effect.name.length > 0 && Array.isArray(effect.needs), effect.id);
    assert.deepEqual(effect.params.parse(effect.defaults), effect.defaults);
    assert.equal(effect.params.safeParse({ ...effect.defaults, extra: 1 }).success, false, `${effect.id}: a stray setting is refused`);
    assert.ok(effect.preview(effect.defaults), effect.id);
    assert.equal(typeof effect.big(effect.defaults), 'boolean');
  }
});

test('every effect plans whole frames, moves only with blur, and draws no dark background', () => {
  for (const effect of Object.values(EFFECTS)) {
    const plan = effect.plan({ params: SAMPLE[effect.id].params, span: wordFrames(WORDS[SAMPLE[effect.id].word]), clip: { ...clip(), zooms: [], pages: [], splits: [] }, face: { x: 0.5, y: 0.4 } });
    assert.equal(plan.refuse, undefined, effect.id);
    assert.ok(Number.isInteger(plan.startFrame) && Number.isInteger(plan.frames) && plan.frames > 0, effect.id);
    const graph = plan.graph;
    assert.match(graph, /tmix=frames=\d+/, `${effect.id}: a fast move has motion blur`);
    assert.doesNotMatch(graph, /\bcolor=|\bpad=|fillborders|drawbox/, `${effect.id}: only real pixels, no painted background`);
    assert.doesNotMatch(graph, /hflip|vflip|mirror|reflect/, `${effect.id}: nothing is mirrored`);
  }
});

test('only small zooms are not big', () => {
  assert.equal(EFFECTS.zoom.big({ size: 'small' }), false);
  assert.equal(EFFECTS.zoom.big({ size: 'medium' }), true);
  assert.equal(EFFECTS.zoom.big({ size: 'big' }), true);
  assert.equal(EFFECTS.whip.big({}), true);
});
