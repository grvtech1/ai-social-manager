// The effects library of Edit: every recipe, the ones that cannot sit on the chosen words with the planner's reason and
// the place it names. And the pace of a moving control. Made-up words only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { targetOf } from '../public/v5/features/edit/fx.model.js';
import { CANDIDATE, candidateOf, libraryItems, withLocal } from '../public/v5/features/edit/fx.library.model.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { createThrottle } from '../public/v5/features/edit/fx.send.js';

const engine = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES };
const SCENES = [
  { id: 's1', role: 'hook', narration: 'Seeds sleep inside tiny brown shells all winter long.' },
  { id: 's2', role: 'context', narration: 'Water reaches them and every root wakes up slowly under the dark soil of your own garden.' },
];
const TAKE_WORDS = (() => {
  let t = 0.6;
  return SCENES.flatMap((s) => s.narration.split(' ')).map((text) => {
    const word = { text, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 };
    t += 0.3 + (/\.$/.test(text) ? 1.6 : 0.08);
    return word;
  });
})();
const FIRST = SCENES[0].narration.split(' ').length;
const pkg = {
  takePlan: { engine: 'lines', lines: SCENES.map((s, k) => ({ id: `l${k + 1}`, sceneId: s.id, takeId: 'take1', status: 'kept', text: s.narration, start: TAKE_WORDS[k ? FIRST : 0].start, end: TAKE_WORDS[k ? TAKE_WORDS.length - 1 : FIRST - 1].end })) },
  scenes: SCENES, presenter: { layout: 'face' }, editSettings: {},
};
const doc = buildDoc({ pkg, take: { id: 'take1', words: TAKE_WORDS }, rules: pauseRules() });
const clock = outputClock(doc, { rules: pauseRules() });
const input = { doc, clock, pkg, settings: { presenter: {} }, pageData: {} };
const at = (text) => TAKE_WORDS.findIndex((w) => w.text === text);
const target = (from, to = from) => targetOf(doc, pkg, { from: at(from), to: at(to) });
const byId = (items) => Object.fromEntries(items.map((i) => [i.id, i]));

test('every recipe is listed with its pack, and one that fits has no reason', () => {
  const all = { ...input, settings: { presenter: {}, production: { footageHim: true } } }; // every one is offered
  const items = libraryItems(engine, all, [], target('root'));
  assert.deepEqual(items.map((i) => i.id), Object.keys(RECIPES));
  assert.ok(items.every((i) => i.pack === RECIPES[i.id].pack));
  assert.equal(byId(items).zoom.reason, '');
  assert.equal(byId(items).stamp.reason, '');
});

test('a stamp is offered where he comes down for it, and is tried in that place; every other effect in the one he has', () => {
  const as = (shift) => ({ shift, faceAt: 0.3 + shift / 1920, hairAt: 330 + shift, neckAt: 850 + shift, measured: true });
  const stampAt = (place) => byId(libraryItems(engine, { ...input, place }, [], target('root'))).stamp.reason;
  assert.match(stampAt(as(0)), /There is no free place for a stamp here/);
  const his = { ...as(0), stamped: as(160) };
  assert.equal(stampAt(his), '');
  const plan = (effect) => previewPlan(engine, { ...input, place: his }, [candidateOf(engine, doc, effect, target('root'))]);
  assert.equal(plan('stamp').place.shift, 160);
  assert.equal(plan('zoom').place.shift, 0);
});

test('one that cannot be here says why, and the whip names the place where it can', () => {
  // no opening title here: the change of picture between the two points is free
  const plain = { ...input, pkg: { ...pkg, scenes: [{ ...SCENES[0], role: 'context' }, SCENES[1]] } };
  const items = byId(libraryItems(engine, plain, [], target('garden.')));
  assert.equal(items.whip.reason, 'No change of picture here');
  assert.ok(Number.isInteger(items.whip.place), 'a word at the nearest change of picture');
  assert.equal(items.marker.reason, 'This point has no web page. Add one on Make.');
  assert.equal(items.marker.place, null);
  const there = byId(libraryItems(engine, plain, [], targetOf(doc, pkg, { from: items.whip.place, to: items.whip.place })));
  assert.equal(there.whip.reason, '', 'and at that place it fits');
});

test('no place is offered where the effect would be refused too', () => {
  // the only change of picture has the opening title on it
  const items = byId(libraryItems(engine, input, [], target('garden.')));
  assert.equal(items.whip.reason, 'No change of picture here');
  assert.equal(items.whip.place, null);
});

test('words that already have the effect, and no words at all', () => {
  const held = { ...candidateOf(engine, doc, 'zoom', target('root')), id: 'fx1' };
  const items = byId(libraryItems(engine, { ...input, pkg: { ...pkg, editSettings: { effects: [held] } } }, [held], target('root')));
  assert.equal(items.zoom.reason, 'These words already have Zoom in.');
  assert.ok(libraryItems(engine, input, [], null).every((i) => i.reason === 'Choose words of one point that you kept.'));
});

test('the candidate is a whole stored effect, and a stamp takes the word he said', () => {
  const stamp = candidateOf(engine, doc, 'stamp', target('every', 'wakes'));
  assert.equal(stamp.id, CANDIDATE);
  assert.equal(stamp.v, RECIPES.stamp.v);
  assert.equal(stamp.params.word, 'EVERY');
  assert.deepEqual([stamp.anchor.firstWord, stamp.anchor.lastWord, stamp.anchor.sceneId], [at('every'), at('wakes'), 's2']);
});

test('values he is moving lie on top of the draft without changing it', () => {
  const stored = [{ id: 'fx1', params: { size: 'medium', blur: 0.7 } }];
  const shown = withLocal(stored, { fx1: { blur: 0.2 } });
  assert.deepEqual(shown[0].params, { size: 'medium', blur: 0.2 });
  assert.equal(stored[0].params.blur, 0.7);
});

test('a moving control sends at most one change in 170 ms, and always the last value', () => {
  const sent = [];
  let clockNow = 1000;
  const waiting = [];
  const timers = { setTimeout: (fn, ms) => { waiting.push({ fn, at: clockNow + ms }); return waiting.length; }, clearTimeout: () => { waiting.length = 0; } };
  const throttle = createThrottle((v) => sent.push(v), { timers, now: () => clockNow });
  for (let i = 1; i <= 10; i += 1) { throttle.push({ id: 'fx1', params: { blur: i / 10 } }); clockNow += 10; }
  assert.deepEqual(sent.map((v) => v.params.blur), [0.1], 'the first at once, the rest wait');
  assert.equal(throttle.pending(), 1);
  clockNow += 200;
  waiting.shift().fn();
  assert.deepEqual(sent.map((v) => v.params.blur), [0.1, 1]);
  throttle.push({ id: 'fx1', params: { blur: 0.4 } });
  throttle.push({ id: 'fx1', params: { fringe: 0.5 } });
  throttle.flush();
  assert.deepEqual(sent.at(-1).params, { blur: 0.4, fringe: 0.5 }, 'two controls in one breath both arrive');
  assert.equal(throttle.pending(), 0);
});
