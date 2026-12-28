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
import { CANDIDATE, candidateOf, libraryItems, offeredLooks } from '../public/v5/features/edit/fx.library.model.js';
import { createLive } from '../public/v5/features/edit/fx.live.js';
import { createOutlines } from '../public/v5/features/edit/fx.data.js';
import { previewPlan } from '../public/v5/features/edit/fx.plan.model.js';
import { createCards } from '../public/v5/features/edit/fx.cards.js';
import { controlsView } from '../public/v5/features/edit/fx.controls.view.js';
import { libraryView } from '../public/v5/features/edit/fx.panel.view.js';
import { createStage } from '../public/v5/features/edit/fx.stage.js';
import { FX } from '../public/v5/strings/en.effects.js';
import { remembering } from './canvas-memory.js';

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

const OTHER_ROOM = 'This effect needs your own wall in the picture. Choose the plain background for this video and make it again.';

test('before the first video nothing is guessed: the effects behind him are offered and laid out with nobody there', () => {
  const reasons = Object.fromEntries(libraryItems(engine, input(true), [], target).map((item) => [item.id, item.reason]));
  assert.equal(reasons.wallword, '');
  assert.equal(reasons.freeze, '');
  const plan = previewPlan(engine, input(true), [{ ...candidateOf(engine, doc, 'wallword', target), id: 'fx1' }]);
  assert.equal(plan.clip.him, undefined, 'no usual outline stands in');
  assert.deepEqual(plan.clip.outlines, {});
});

test('the switch changes nothing for a stamp: it is laid the same with it on or off, measured or not', () => {
  const stamp = [{ ...candidateOf(engine, doc, 'stamp', target), id: 'fx1' }];
  for (const place of [{ faceAt: 0.4, measured: false }, { faceAt: 0.4, measured: true, hairAt: 520, neckAt: 1000 }]) {
    const [off, on] = [false, true].map((footageHim) => previewPlan(engine, { ...input(footageHim), place }, stamp));
    assert.deepEqual(on.parts, off.parts, JSON.stringify(place));
    assert.deepEqual(on.clip.him, off.clip.him);
    assert.deepEqual(on.clip.him?.boxes.map(({ y, h }) => [y, h]), place.measured ? [[520, 480], [1000, 920]] : undefined, 'what marks and stamps keep off');
  }
});

test('a studio or a depth video is refused on this screen, with the sentence the video gives', () => {
  for (const presenter of [{ layout: 'face', mode: 'camera', background: 'studio' }, { layout: 'face', mode: 'camera', look: 'depth' }]) {
    const items = libraryItems(engine, { ...input(true), pkg: { ...pkg, presenter } }, [], target);
    // a wall page on a point with no web page says that first
    for (const id of ['wallword', 'freeze']) assert.equal(items.find((i) => i.id === id).reason, OTHER_ROOM, `${id} ${JSON.stringify(presenter)}`);
    assert.equal(items.find((i) => i.id === 'zoom').reason, '');
  }
});

test('his saved looks of an effect behind him are hidden while such effects are switched off', () => {
  const looks = [{ id: 'l1', effect: 'zoom' }, { id: 'l2', effect: 'wallword' }, { id: 'l3', effect: 'freeze' }];
  assert.deepEqual(offeredLooks(looks, engine, input(false).settings).map((l) => l.id), ['l1']);
  assert.deepEqual(offeredLooks(looks, engine, input(true).settings).map((l) => l.id), ['l1', 'l2', 'l3']);
});

test('a word on the stamp keeps its label, the word on the wall has its own', () => {
  assert.match(String(controlsView(RECIPES.stamp, {})), />Word on the stamp</);
  assert.match(String(controlsView(RECIPES.wallword, {})), />Word on the wall</);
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
const until = async (ready) => { for (let n = 0; n < 200 && !ready(); n += 1) await settle(); };

/** A stand-in browser: a player, a stand-in second video, canvases that give a matte of one value. */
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
  const playable = () => Object.assign(element(), {
    videoWidth: 1080, videoHeight: 1920, readyState: 4, seeking: false, currentTime: 1.2, paused: true, ended: false, currentSrc: 'take.mp4',
    play() { this.paused = false; this.emit('play'); return Promise.resolve(); },
    pause() { this.paused = true; this.emit('pause'); },
  });
  const video = playable();
  const box = { querySelector: (sel) => (sel === 'video' ? { after: (...nodes) => { for (const node of nodes) { node.parentNode = box; added.push(node); } } } : null) };
  const loaded = [];
  const drawn = [];
  const win = {
    document: { createElement: (tag) => (tag === 'video' ? playable() : remembering(element())) },
    performance: { now: () => 0 },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    setTimeout: (fn) => fn(),
    fetch: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
  };
  const stageEngine = { createCompositor: () => ({ load: async (part, given) => loaded.push({ part, given }), draw: (frame, sources) => drawn.push({ frame, sources }), close() {} }) };
  return {
    video, loaded, drawn, win, stageEngine, host: () => box,
    stage: createStage({ host: () => box, video: () => video, engine: stageEngine, win }),
    canvas: () => added.find((node) => node.className === 'fx-canvas'),
    note: () => added.find((node) => node.className === 'fx-say'),
    frame() { const now = frames; frames = []; now.forEach((fn) => fn()); },
  };
}

const planOf = (part) => ({ parts: [part], clip: { zooms: [] }, map: { outputAt: (t) => t, takeAt: (t) => t }, words: [{ end: 10 }] });
const WORD_PART = { id: 'fx1', behindId: 'fx1', hook: 'under', startFrame: 30, frames: 60, moments: 4, inputs: { a: {}, him: {} }, scene: { behind: { kind: 'word', at: 0, frames: 60, letters: [] } } };

test('without his outline the live picture draws nothing behind him, and nothing is hidden while he plays', async () => {
  const page = browser();
  page.stage.show(planOf(WORD_PART));
  await settle();
  assert.equal(page.canvas().hidden, false, 'the zoom of the same part is still seen');
  assert.equal(page.drawn.at(-1).sources.him, undefined);
  page.video.play();
  page.frame();
  assert.equal(page.canvas().hidden, false);
});

test('the still: the sentence while he is being found, then the picture drawn with him', async () => {
  const page = browser();
  page.stage.show(planOf(WORD_PART));
  await settle();
  const asked = page.stage.say(FX.finding, 'fx1');
  assert.equal(page.note().textContent, FX.finding);
  assert.equal(page.note().hidden, false);
  assert.ok(page.stage.current(asked));
  assert.equal(await page.stage.still(WORD_PART, 'fx1', { image: { width: 540, height: 960 }, picture: 60, shown: 60 }), true);
  const last = page.drawn.at(-1);
  assert.equal(last.frame, 30);
  assert.equal(last.sources.him.data.length, 540 * 960);
  assert.equal(last.sources.him.data[0], 200);
  assert.equal(page.note().hidden, true);
  assert.equal(page.stage.current(asked), false, 'an answer that comes now is not for this wish');
});

test('the sentence goes away when he plays, and when the effect is gone', async () => {
  const page = browser();
  page.stage.show(planOf(WORD_PART));
  page.stage.say(FX.later, 'fx1');
  page.video.play();
  assert.equal(page.note().hidden, true);
  page.stage.say(FX.later, 'fx1');
  page.stage.show(planOf({ ...WORD_PART, id: 'fx9' }));
  assert.equal(page.note().hidden, true);
});

// ---- Play it ----

const EFFECT = { ...candidateOf(engine, doc, 'wallword', target), id: 'fx1' };
const BOXES = [{ x: 380, y: 480, w: 320, h: 430 }, { x: 0, y: 910, w: 1080, h: 1010 }];

/** createLive on the stand-in, with an outline lookup that answers as `outline` says. */
async function playing(outline) {
  const page = browser();
  let told = 0;
  const live = createLive({
    host: page.host, video: () => page.video, win: page.win, signal: new AbortController().signal,
    load: async () => ({ ...engine, ...page.stageEngine }), onReady() {}, onFail() {}, onTrouble() {}, outline, onFound: () => { told += 1; },
  });
  live.ensure();
  await settle();
  return { page, live, told: () => told };
}

test('Play it asks for his outline in one picture and draws the still with it, laid out from his head', async () => {
  const asked = [];
  let answer;
  const { page, live, told } = await playing((takeId, time) => { asked.push({ takeId, time }); return new Promise((done) => { answer = done; }); });
  live.show(input(true), [EFFECT], { loopId: 'fx1', pages: {} });
  await until(() => asked.length);
  assert.equal(asked[0].takeId, 'take1');
  assert.equal(page.note().textContent, FX.finding);
  assert.ok(!page.drawn.some((d) => d.sources.him), 'no guessed outline is drawn while waiting');
  answer({ boxes: BOXES, image: { width: 540, height: 960 } });
  await until(() => page.drawn.some((d) => d.sources.him));
  assert.ok(page.drawn.some((d) => d.sources.him));
  assert.deepEqual(page.loaded.at(-1).part.scene.behind.outline, BOXES, 'laid out round his real head');
  assert.equal(told(), 1);
  assert.equal(page.note().hidden, true);
});

test('his outline is taken from the take as he filmed it, and laid out where the finished video has him', async () => {
  const { page, live } = await playing(async () => ({ boxes: BOXES, image: { width: 540, height: 960 } }));
  live.show({ ...input(true), place: { shift: 200, faceAt: 0.46, hairAt: 680, neckAt: 1100, measured: true } }, [EFFECT], { loopId: 'fx1', pages: {} });
  await until(() => page.drawn.some((d) => d.sources.him));
  assert.deepEqual(page.loaded.at(-1).part.scene.behind.outline.map((b) => b.y), BOXES.map((b) => b.y + 200));
});

test('when he cannot be found it says the video will show it, and draws nobody', async () => {
  const { page, live } = await playing(async () => { throw new Error('no'); });
  live.show(input(true), [EFFECT], { loopId: 'fx1', pages: {} });
  await until(() => page.note()?.textContent === FX.later);
  assert.equal(page.note().textContent, FX.later);
  assert.ok(!page.drawn.some((d) => d.sources.him));
});

test('pointing at a card of an effect behind him asks for nothing and draws nobody', async () => {
  let asked = 0;
  const { page, live } = await playing(async () => { asked += 1; return {}; });
  live.show(input(true), [], { tried: { ...EFFECT, id: CANDIDATE }, pages: {} });
  await settle();
  assert.equal(asked, 0);
  assert.equal(page.note()?.hidden ?? true, true);
});

test('the outline of one picture is asked once, one at a time, and given up after 20 seconds', async () => {
  const calls = [];
  const timers = [];
  const win = {
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    Image: class { addEventListener(type, fn) { if (type === 'load') this.done = fn; } set src(_url) { this.done(); } },
  };
  const api = (method, url, body) => new Promise((done) => { calls.push({ method, url, body, done }); });
  const ask = createOutlines({ api, contentId: 'vid_1', win });
  const first = ask('take1', 1);
  const again = ask('take1', 1.001);
  const other = ask('take1', 2);
  await settle();
  assert.equal(calls.length, 1, 'the second picture waits for the first');
  assert.deepEqual([calls[0].method, calls[0].url, calls[0].body], ['POST', '/api/fx-outline', { contentId: 'vid_1', takeId: 'take1', time: 1 }]);
  calls[0].done({ boxes: BOXES, matte: 'data:image/png;base64,AA==' });
  assert.deepEqual((await first).boxes, BOXES);
  assert.equal(await again, await first);
  await until(() => calls.length === 2);
  assert.equal(timers.at(-1).ms, 20_000);
  timers.at(-1).fn();
  await assert.rejects(other, /too long/);
});
