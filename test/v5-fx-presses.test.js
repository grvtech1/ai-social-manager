// The effects controller with a stand-in screen: what a press does when the page, the server or the graphics are not
// plain sailing. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { editSkeleton } from '../public/v5/features/edit/edit.view.js';
import { createEffects } from '../public/v5/features/edit/fx.route.js';
import { loadEngine } from '../public/v5/features/edit/fx.engine.js';
import { FX } from '../public/v5/strings/en.effects.js';

const settle = () => new Promise((done) => setImmediate(done));
const POINTS = [
  { id: 's1', role: 'context', narration: 'Seeds sleep inside tiny brown shells all winter long.' },
  { id: 's2', role: 'context', narration: 'Water reaches them slowly. Every root wakes up under the dark soil.' },
];
// three sentences, the last two of one point
const LINES = [['s1', 0, 9], ['s2', 9, 13], ['s2', 13, 21]];
const WORDS = (() => {
  let t = 0.6;
  return POINTS.flatMap((s) => s.narration.split(' ')).map((text) => {
    const word = { text, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 };
    t += 0.3 + (/\.$/.test(text) ? 1.6 : 0.08);
    return word;
  });
})();
const at = (text) => WORDS.findIndex((w) => w.text === text);
const packageWith = (effects) => ({
  takePlan: { engine: 'lines', lines: LINES.map(([sceneId, a, b], k) => ({ id: `l${k + 1}`, sceneId, takeId: 'take1', status: 'kept', text: WORDS.slice(a, b).map((w) => w.text).join(' '), start: WORDS[a].start, end: WORDS[b - 1].end })) },
  scenes: POINTS, presenter: { layout: 'face' }, editSettings: { effects },
});
const zoomOn = (word, extra = {}) => ({ id: 'fx1', effect: 'zoom', v: 1, params: { ...RECIPES.zoom.defaults }, anchor: { takeId: 'take1', sceneId: 's1', firstWord: at(word), lastWord: at(word), lead: 0, lag: 0 }, ...extra });

const node = (extra = {}) => ({ innerHTML: '', textContent: '', scrollTop: 0, classList: { toggle() {} }, contains: () => false, querySelector: () => null, focus() {}, ...extra });

function screen({ effects = [zoomOn('shells')], looks = [], refuse = null, engine = {}, production = { footageEffects: true } } = {}) {
  const focused = [];
  const heading = node({ focus: () => focused.push('h2') });
  const body = node();
  const slot = node({ contains: (el) => el?.inPanel === true, querySelector: (sel) => ({ '.fxp': body, h2: heading })[sel] ?? null });
  const say = node();
  const listeners = {};
  const root = {
    ownerDocument: { activeElement: null },
    querySelector: (sel) => ({ '#e-fx': slot, '#e-fxsay': say })[sel] ?? null,
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  };
  const posted = [];
  const api = async (method, path, data) => {
    if (method === 'GET') return { looks };
    if (refuse) throw refuse;
    posted.push({ path, data });
    return { looks: [...looks, { id: 'lk_new', ...data }] };
  };
  const pkg = packageWith(effects);
  const doc = buildDoc({ pkg, take: { id: 'take1', words: WORDS }, rules: pauseRules() });
  const clock = outputClock(doc, { rules: pauseRules() });
  const sent = [];
  const waiting = [];
  const send = (command, after) => {
    sent.push(command);
    return new Promise((done) => waiting.push(() => { after?.(); done(); }));
  };
  const win = { setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {}, matchMedia: () => ({ matches: false }), addEventListener() {}, scrollBy() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  const full = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES, createCompositor: () => ({ load: async () => {}, draw() {}, close() {} }), ...engine };
  const fx = createEffects({ root, api, send, signal: new AbortController().signal, win, load: async () => full, state: () => ({ s: { pkg, raw: { settings: { presenter: {}, production } }, draft: { effectNotes: [] } }, doc, clock }) });
  const button = (dataset, inPanel) => ({ dataset, inPanel, tagName: 'BUTTON', attributes: Object.entries(dataset).map(([k, v]) => ({ name: `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value: v })), closest: (sel) => (sel === '#e-fx' && inPanel ? slot : null), getAttribute: () => null });
  return {
    fx, slot, say, sent, posted, focused,
    html: () => slot.innerHTML,
    async answer() { waiting.splice(0).forEach((done) => done()); await settle(); },
    /** A press on an effect's tag in his words. */
    async open(id = 'fx1') { fx.click({ detail: 1 }, button({ fx: id }, false)); await settle(); },
    async press(dataset) { const t = button(dataset, true); root.ownerDocument.activeElement = t; fx.click({ detail: 1 }, t); await settle(); },
    async type(dataset, value) { for (const fn of listeners.input) fn({ target: { dataset, value } }); await settle(); },
  };
}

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
