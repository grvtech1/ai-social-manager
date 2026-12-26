// The effects controller with a stand-in screen: what a press does when the page, the server or the graphics are not
// plain sailing. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { editSkeleton } from '../public/v5/features/edit/edit.view.js';
import { loadEngine } from '../public/v5/features/edit/fx.engine.js';
import { FX } from '../public/v5/strings/en.effects.js';
import { at, screen, settle } from './v5-fx-screen-helpers.js';
import { planFootage } from '../src/footage-fx/core/plan.js';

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

test('effects switched off are said in the panel', async () => {
  const p = screen({ production: { footageEffects: false } });
  await p.open();
  assert.match(p.html(), /Effects are switched off in this copy of the app/);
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

/** A stand-in card: the panel has an effect to focus once one is enabled. */
const withCards = (p) => {
  const query = p.slot.querySelector;
  p.slot.querySelector = (sel) => (sel.startsWith('[data-fx-lib]') ? (/data-fx-lib="(?![^>]*aria-disabled)/.test(p.html()) ? { focus: () => p.focused.push('card') } : null) : query(sel));
  return p;
};

test('by keyboard on words that take no effect, the focus does not jump to a card once he picks other words', async () => {
  const p = withCards(screen({ effects: [] }));
  p.fx.openRange({ from: at('winter'), to: at('Water') }, true); // two points: no effect goes here
  await settle();
  await p.press({ fxWord: String(at('Water')) });
  assert.ok(!p.focused.includes('card'), p.focused.join());
});

test('a press in the panel takes back a focus that was still on its way to a card', async () => {
  const p = screen({ effects: [] });
  p.fx.openRange({ from: at('Water'), to: at('Water') }, true);
  await settle(); // the cards are not found in this stand-in yet, so the focus waits
  await p.press({ fxWord: String(at('them')) });
  withCards(p);
  p.fx.draw();
  assert.ok(!p.focused.includes('card'), p.focused.join());
});

const stampOn = (word) => ({ id: 'fx1', effect: 'stamp', v: 1, params: { word: 'SLOWLY', colour: 'red', size: 'medium', sound: true }, anchor: { takeId: 'take1', sceneId: 's2', firstWord: at(word), lastWord: at(word), lead: 0, lag: 0 } });
const LEAVES_OUT = 'This would leave out your Stamp on "slowly.".';

test('Copy here refuses, like the card, when the copy would leave his effect out of the video', async () => {
  const p = screen({ effects: [stampOn('slowly.')] });
  await p.open();
  await p.press({ fxDo: 'copy' });
  await p.press({ fxWord: String(at('them')) });
  await p.press({ fxDo: 'copyhere' });
  assert.deepEqual(p.sent, []);
  assert.equal(p.say.textContent, LEAVES_OUT);
});

test('a saved look refuses the same way', async () => {
  const p = screen({ effects: [stampOn('slowly.')], looks: [{ id: 'lk1', name: 'Red', effect: 'stamp', params: { word: 'ROOT' } }] });
  p.fx.openRange({ from: at('them'), to: at('them') }, false);
  await settle();
  await p.press({ fxLook: 'lk1' });
  assert.deepEqual(p.sent, []);
  assert.equal(p.say.textContent, LEAVES_OUT);
});

test('when the effect he is copying is undone, the panel closes; no dead "Copy here" stays', async () => {
  const p = screen();
  await p.open();
  await p.press({ fxDo: 'copy' });
  p.undo();
  assert.equal(p.html(), '');
});

test('closing Suggest places with no button to go back to leaves the focus on the words', async () => {
  const p = screen({ effects: [] });
  await p.outside({ fxSuggest: '' });
  p.focused.length = 0;
  await p.press({ fxDo: 'close' });
  assert.deepEqual(p.focused, ['words']);
});

test('removing an effect of another recording leaves the focus on the words', async () => {
  const p = screen();
  await p.outside({ fxremove: 'fx9' });
  p.focused.length = 0;
  await p.answer();
  assert.deepEqual(p.focused, ['words']);
});

test('a slider says its new value to a screen reader while it moves', async () => {
  const p = screen();
  await p.open();
  const said = {};
  await p.type({ fxRange: 'blur' }, '0.5', { setAttribute: (name, value) => { said[name] = value; } });
  assert.equal(said['aria-valuetext'], '50 percent');
});

test('opening the panel plans a few effects in each task, not all in one', async () => {
  let plans = 0;
  const p = screen({ effects: [], queued: true, engine: { planFootage: (...args) => { plans += 1; return planFootage(...args); } } });
  p.fx.openLine(0, false);
  await settle();
  let most = plans;
  let before = plans;
  for (let i = 0; i < 200 && p.tick(); i += 1) { await settle(); most = Math.max(most, plans - before); before = plans; }
  assert.match(p.html(), /data-fx-lib="push"/);
  assert.ok(most <= 6, `${most} plans in one task`);
});

test('another screen of the panel starts at its top, not where the last one was scrolled to', async () => {
  const p = screen();
  await p.open();
  const sheet = p.slot.querySelector('.fxp');
  sheet.scrollTop = 300;
  await p.press({ fxDo: 'name' });
  assert.equal(sheet.scrollTop, 300, 'the same screen keeps its place');
  await p.press({ fxDo: 'copy' });
  assert.equal(sheet.scrollTop, 0);
});
