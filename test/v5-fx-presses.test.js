// The effects controller with a stand-in screen: what a press does when the page, the server or the graphics are not
// plain sailing. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editSkeleton } from '../public/v5/features/edit/edit.view.js';
import { loadEngine } from '../public/v5/features/edit/fx.engine.js';
import { FX } from '../public/v5/strings/en.effects.js';
import { at, screen } from './v5-fx-screen-helpers.js';

test('a saved look with no name of his gets a number, so an older one is not lost', async () => {
  const p = screen({ looks: [{ id: 'lk1', name: 'Zoom in', effect: 'zoom', params: {} }] });
  await p.open();
  await p.press({ fxDo: 'name' });
  await p.press({ fxDo: 'save' });
  assert.deepEqual(p.posted.map((x) => x.data.name), ['Zoom in 2']);
});

test('a name he already has is replaced only on the second Save', async () => {
  const p = screen({ looks: [{ id: 'lk1', name: 'Hard', effect: 'zoom', params: {} }] });
  await p.open();
  await p.press({ fxDo: 'name' });
  await p.type({ fxLookname: '' }, 'Hard');
  await p.press({ fxDo: 'save' });
  assert.equal(p.posted.length, 0);
  assert.equal(p.say.textContent, 'You have a look named Hard. Press Save again to replace it.');
  await p.press({ fxDo: 'save' });
  assert.deepEqual(p.posted.map((x) => x.data.name), ['Hard']);
});

test('a refused look says what the server said', async () => {
  const p = screen({ refuse: Object.assign(new Error('You have 24 saved looks. Remove one first.'), { status: 422 }) });
  await p.open();
  await p.press({ fxDo: 'name' });
  await p.press({ fxDo: 'save' });
  assert.equal(p.say.textContent, 'You have 24 saved looks. Remove one first.');
});

test('when the pressed control is gone after the redraw, the focus goes to the panel heading', async () => {
  const p = screen();
  await p.open();
  p.focused.length = 0;
  await p.press({ fxDo: 'name' });
  p.focused.length = 0;
  await p.press({ fxDo: 'nosave' });
  assert.deepEqual(p.focused, ['h2']);
});

test('copy takes words across two sentences of one point', async () => {
  const p = screen();
  await p.open();
  await p.press({ fxDo: 'copy' });
  await p.press({ fxWord: String(at('slowly.')) });
  await p.press({ fxWord: String(at('root')) });
  await p.press({ fxDo: 'copyhere' });
  const add = p.sent.at(-1);
  assert.deepEqual([add.effect, add.firstWord, add.lastWord], ['zoom', at('slowly.'), at('root')]);
});

test('a second press while an effect is being added adds nothing; after the answer it can', async () => {
  const p = screen();
  await p.open();
  await p.press({ fxDo: 'copy' });
  await p.press({ fxWord: String(at('Water')) });
  await p.press({ fxDo: 'copyhere' });
  await p.press({ fxDo: 'copyhere' });
  assert.equal(p.sent.length, 1);
  await p.answer();
  await p.press({ fxDo: 'copyhere' });
  assert.equal(p.sent.length, 2);
});

test('the message is written to one live line outside the panel, which a redraw does not replace', async () => {
  const p = screen();
  await p.open();
  await p.press({ fxDo: 'name' });
  await p.press({ fxDo: 'save' });
  assert.equal(p.say.textContent, FX.lookSaved);
  assert.match(p.html(), /<p class="fxp-say">Saved in My looks\.<\/p>/, 'and it is seen in the panel');
  assert.doesNotMatch(p.html(), /role="status"/);
  assert.match(editSkeleton(), /<p class="sr" id="e-fxsay" role="status"><\/p>/);
});

test('effects off in Settings is said in the panel', async () => {
  const p = screen({ production: { footageEffects: false } });
  await p.open();
  assert.match(p.html(), /Effects are off in Settings/);
});

test('loading the engine again after a failure asks under a new address', async () => {
  const asked = [];
  const module = { planFootage: () => {}, effectsFrom: () => ({}), RECIPES: {}, createCompositor: () => {} };
  await assert.rejects(loadEngine((path) => { asked.push(path); return Promise.reject(new Error('offline')); }));
  await loadEngine((path) => { asked.push(path); return Promise.resolve(module); });
  assert.equal(asked[0], '/fx/core/plan.js');
  assert.equal(asked[asked.length / 2], '/fx/core/plan.js?r=1');
  assert.ok(asked.slice(asked.length / 2).every((path) => path.endsWith('?r=1')));
});
