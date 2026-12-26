// The effects that put something behind him, on the Edit screen: offered only while the app puts things behind him, and
// shown as an honest still until the video is made. Made-up words and a stand-in browser only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { addCommand, targetOf } from '../public/v5/features/edit/fx.model.js';
import { libraryItems } from '../public/v5/features/edit/fx.library.model.js';
import { createCards } from '../public/v5/features/edit/fx.cards.js';
import { controlsView } from '../public/v5/features/edit/fx.controls.view.js';
import { libraryView } from '../public/v5/features/edit/fx.panel.view.js';
import { createStage } from '../public/v5/features/edit/fx.stage.js';
import { FX } from '../public/v5/strings/en.effects.js';

const HIM = ['wallword', 'wallpage', 'freeze'];
const engine = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES };
const SCENES = [{ id: 's1', role: 'context', narration: 'Seeds sleep inside tiny brown shells all winter long.' }];
const WORDS = SCENES[0].narration.split(' ').map((text, i) => ({ text, start: Math.round((0.6 + i * 0.4) * 1000) / 1000, end: Math.round((0.9 + i * 0.4) * 1000) / 1000 }));
const pkg = {
  takePlan: { engine: 'lines', lines: [{ id: 'l1', sceneId: 's1', takeId: 'take1', status: 'kept', text: SCENES[0].narration, start: WORDS[0].start, end: WORDS.at(-1).end }] },
  scenes: SCENES, presenter: { layout: 'face' }, editSettings: {},
};
const doc = buildDoc({ pkg, take: { id: 'take1', words: WORDS }, rules: pauseRules() });
const clock = outputClock(doc, { rules: pauseRules() });
const input = (footageHim) => ({ doc, clock, pkg, settings: { presenter: {}, production: { footageHim } }, pageData: {}, pageFailed: new Set() });
const target = targetOf(doc, pkg, { from: 3, to: 4 });
const idsOf = (items) => items.map((item) => item.id);

test('the library offers the effects that need him only while the app puts things behind him', () => {
  for (const on of [false, undefined]) {
    const ids = idsOf(libraryItems(engine, input(on), [], target));
    assert.deepEqual(ids.filter((id) => HIM.includes(id)), [], `switch ${on}`);
    assert.ok(ids.includes('zoom') && ids.includes('stamp'), 'the others stay');
  }
  assert.deepEqual(idsOf(libraryItems(engine, input(true), [], target)).filter((id) => HIM.includes(id)), HIM);
});

test('before the first video his outline is not measured yet: a usual one stands in', () => {
  const reasons = Object.fromEntries(libraryItems(engine, input(true), [], target).map((item) => [item.id, item.reason]));
  assert.equal(reasons.wallword, '');
  assert.equal(reasons.freeze, '');
});

test('the kept cards follow the switch, and the cards worked out ahead do too', () => {
  const waits = [];
  const cards = createCards({ win: { setTimeout: (fn) => waits.push(fn) } });
  assert.equal(idsOf(cards.items(engine, input(false), [], target)).some((id) => HIM.includes(id)), false);
  assert.equal(idsOf(cards.items(engine, input(true), [], target)).filter((id) => HIM.includes(id)).length, 3);
  let done = 0;
  let asked = 0;
  cards.warm(() => { asked += 1; return { engine, input: input(false), effects: [], target }; }, () => { done += 1; });
  while (waits.length) waits.shift()();
  assert.equal(done, 1);
  assert.equal(asked, Object.keys(RECIPES).length - HIM.length + 1, 'one task for each card it offers');
});

test('the three cards stand under their own heading', () => {
  const view = String(libraryView(libraryItems(engine, input(true), [], target)));
  assert.match(view, new RegExp(`<h3 class="fxp-pack">${FX.packs.him}</h3>`));
  for (const id of HIM) assert.match(view, new RegExp(`data-fx-lib="${id}"`));
});

test('a new word on the wall starts with a word he said', () => {
  assert.equal(addCommand(doc, 'wallword', target).params.word, 'BROWN');
  assert.equal(addCommand(doc, 'wallword', target, { word: 'ROOTS' }).params.word, 'ROOTS');
});

test('a length with its own start shows its seconds, one that follows the words says so', () => {
  const freeze = String(controlsView(RECIPES.freeze, {}, { wordsSeconds: 0.7 }));
  assert.match(freeze, /data-fx-range="hold"[^>]*value="1"/);
  assert.doesNotMatch(freeze, new RegExp(FX.asWords));
  assert.match(String(controlsView(RECIPES.zoom, {}, { wordsSeconds: 0.7, fine: true })), new RegExp(FX.asWords));
});

// ---- the live picture ----

const settle = () => new Promise((done) => setImmediate(done));

function browser() {
  let frames = [];
  const added = [];
  const element = () => {
    const listeners = {};
    return {
      dataset: {}, hidden: false, listeners,
      classList: { toggle() {}, remove() {} },
      addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
      emit: (type) => { for (const fn of listeners[type] ?? []) fn({}); },
      setAttribute() {}, removeAttribute() {}, load() {},
      remove() { this.parentNode = null; },
    };
  };
  const video = Object.assign(element(), {
    videoWidth: 1080, videoHeight: 1920, readyState: 4, seeking: false, currentTime: 1.2, paused: true, ended: false, currentSrc: 'take.mp4',
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; this.emit('pause'); },
  });
  const box = { querySelector: (sel) => (sel === 'video' ? { after: (...nodes) => { for (const node of nodes) { node.parentNode = box; added.push(node); } } } : null) };
  const loaded = [];
  const win = {
    document: { createElement: () => Object.assign(element(), { getContext: () => ({ drawImage() {} }) }) },
    performance: { now: () => 0 },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    setTimeout: (fn) => fn(),
    fetch: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
  };
  const stageEngine = { createCompositor: () => ({ load: async (part, given) => loaded.push({ part, given }), draw() {}, close() {} }) };
  return {
    video, loaded,
    stage: createStage({ host: () => box, video: () => video, engine: stageEngine, win }),
    canvas: () => added.find((node) => node.className === 'fx-canvas'),
    label: () => added.find((node) => node.className === 'fx-rough'),
    frame() { const now = frames; frames = []; now.forEach((fn) => fn()); },
  };
}

const planOf = (part) => ({ parts: [part], clip: { zooms: [] }, map: { outputAt: (t) => t, takeAt: (t) => t }, words: [{ end: 10 }] });
const WORD_PART = { id: 'fx1', hook: 'under', startFrame: 30, frames: 60, moments: 4, inputs: { a: {}, him: {} }, scene: { behind: { kind: 'word', letters: [] } } };

test('a part with him: the plain video while he plays, a still with the sentence when he stops', async () => {
  const page = browser();
  page.stage.show(planOf(WORD_PART));
  await settle();
  assert.ok(page.loaded[0].given.font, 'the letters of the word have their font');
  assert.equal(page.canvas().hidden, false);
  assert.equal(page.label().textContent, FX.roughEdges);
  assert.equal(page.label().hidden, false);
  page.video.paused = false;
  page.video.emit('play');
  page.frame();
  assert.equal(page.canvas().hidden, true, 'nothing rough moves with him');
  page.video.pause();
  assert.equal(page.canvas().hidden, false);
});

test('a part without him carries no sentence', async () => {
  const page = browser();
  page.stage.show(planOf({ ...WORD_PART, inputs: { a: {} }, scene: {} }));
  await settle();
  assert.equal(page.canvas().hidden, false);
  assert.equal(page.label().hidden, true);
});
