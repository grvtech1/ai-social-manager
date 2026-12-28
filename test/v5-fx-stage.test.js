// The live picture over the player with a stand-in browser and compositor: the app's zoom on the plain video, a slow or a
// missing graphics chip, and leaving while a still is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStage } from '../public/v5/features/edit/fx.stage.js';
import { near, remembering, rowOn } from './canvas-memory.js';

const settle = () => new Promise((done) => setImmediate(done));

function browser() {
  let clock = 0;
  let frames = [];
  let waits = [];
  const canvases = [];
  const element = () => {
    const listeners = {};
    const classes = new Set();
    return {
      dataset: {}, hidden: false, listeners,
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
      addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
      emit: (type) => { for (const fn of listeners[type] ?? []) fn({}); },
      setAttribute() {}, removeAttribute() {}, load() {},
      remove() { this.parentNode = null; },
    };
  };
  const video = Object.assign(element(), {
    videoWidth: 1080, videoHeight: 1920, readyState: 4, seeking: false, currentTime: 0, paused: true, ended: false, currentSrc: 'take.mp4', pauses: 0,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; this.pauses += 1; this.emit('pause'); },
  });
  const box = {
    querySelector: (sel) => (sel === 'video' ? { after: (canvas) => { canvas.parentNode = box; canvases.push(canvas); } } : null),
  };
  const win = {
    document: { createElement: (tag) => (tag === 'video' ? Object.assign(element(), { readyState: 4, videoWidth: 1080, videoHeight: 1920, currentTime: 0, seeking: true }) : remembering(element())) },
    performance: { now: () => clock },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
    setTimeout: (fn) => { waits.push(fn); return waits.length; },
  };
  return {
    win, video, box, canvases,
    pass: (ms) => { clock += ms; },
    /** One animation frame. */
    frame() { const now = frames; frames = []; now.forEach((fn) => fn()); },
    /** The timers that are waiting, run once. */
    tick() { const now = waits; waits = []; now.forEach((fn) => fn()); },
  };
}

function compositors({ cost = 1, broken = false } = {}, page) {
  const made = [];
  return {
    made,
    createCompositor() {
      if (broken) throw new Error('no chip');
      const one = { closed: false, draws: 0, load: async () => {}, draw(_frame, sources) { one.draws += 1; one.sources = sources; page.pass(cost); }, close() { one.closed = true; } };
      made.push(one);
      return one;
    },
  };
}

const PART = { id: 'fx1', hook: 'under', startFrame: 30, frames: 90, inputs: {}, scene: {}, moments: 4 };
const planOf = (parts, zooms = []) => ({ parts, clip: { zooms }, map: { outputAt: (t) => t, takeAt: (t) => t }, words: [{ end: 10 }] });

function setup(opts = {}, parts = [PART], zooms = []) {
  const page = browser();
  const engine = compositors(opts, page);
  const troubles = [];
  const stage = createStage({ host: () => page.box, video: () => (page.gone ? null : page.video), engine, win: page.win, onTrouble: (kind) => troubles.push(kind) });
  return { page, engine, troubles, stage, plan: planOf(parts, zooms) };
}

/** His video plays for `seconds`, one frame every 100 ms. */
async function play(page, seconds) {
  page.video.paused = false;
  page.video.emit('play');
  for (let i = 0; i < seconds * 10; i += 1) { page.video.currentTime += 0.1; page.pass(100); page.frame(); await settle(); }
}

test('on a slow computer his normal playing is never stopped: the picture over it goes away until he pauses', async () => {
  const { page, engine, troubles, stage, plan } = setup({ cost: 80 });
  page.video.currentTime = 1;
  stage.show(plan);
  await settle();
  await play(page, 2);
  assert.equal(page.video.pauses, 0, 'still playing');
  assert.equal(page.canvases.at(-1).hidden, true, 'the plain video is seen');
  assert.deepEqual(troubles, []);
  const drawn = engine.made[0].draws;
  await play(page, 0.3);
  assert.equal(engine.made[0].draws, drawn, 'nothing more is drawn while it plays');
  page.video.pause();
  await settle();
  assert.equal(page.canvases.at(-1).hidden, false, 'where he stops, the frame is drawn');
});

test('on a slow computer an effect playing round and round gives way to one still, with a word about it', async () => {
  const { page, troubles, stage, plan } = setup({ cost: 80 });
  stage.show(plan);
  await settle();
  stage.loop('fx1');
  await play(page, 3);
  assert.ok(page.video.pauses > 0);
  assert.equal(stage.looping(), null);
  assert.deepEqual(troubles, ['slow']);
});

test('no graphics at all: the reason stays for as long as that is so', async () => {
  const { page, troubles, stage, plan } = setup({ broken: true });
  page.video.currentTime = 1.5;
  stage.show(plan);
  await settle();
  assert.equal(stage.trouble(), 'graphics');
  stage.show(plan);
  assert.equal(stage.trouble(), 'graphics');
  assert.deepEqual(troubles, ['graphics'], 'said once');
});

test('a lost graphics context: the canvas and compositor are dropped and the next change makes new ones', async () => {
  const { page, engine, troubles, stage, plan } = setup();
  page.video.currentTime = 1.5;
  stage.show(plan);
  await settle();
  const first = page.canvases.at(-1);
  stage.loop('fx1');
  first.emit('webglcontextlost');
  assert.equal(stage.looping(), null, 'his plain video is not played round for nothing');
  assert.equal(page.video.paused, true);
  assert.equal(stage.trouble(), 'graphics');
  assert.equal(engine.made[0].closed, true);
  assert.equal(first.parentNode, null);
  assert.deepEqual(troubles, ['graphics']);
  stage.show(plan);
  await settle();
  assert.equal(engine.made.length, 2);
  assert.notEqual(page.canvases.at(-1), first);
  assert.equal(stage.trouble(), '');
});

test('leaving while a still is being made does not throw', async () => {
  const join = { ...PART, hook: 'over', inputs: { b: { first: 60 } } };
  const { page, stage, plan } = setup({}, [join]);
  stage.show(plan);
  await settle();
  const still = stage.still(join, 'fx1');
  await settle();
  stage.close();
  page.gone = true; // the screen is another one now
  for (let n = 0; n < 45; n += 1) { page.tick(); await settle(); }
  await still;
});

test('a shot the video zooms is zoomed on the plain player too, so the picture does not jump at a part', async () => {
  const zooms = [{ startFrame: 0, frames: 60, scale: 1.12 }];
  const { page, stage } = setup({}, [{ ...PART, startFrame: 30, frames: 15 }], zooms);
  const at = (seconds) => { page.video.currentTime = seconds; page.video.emit('seeked'); page.frame(); return page.video.classList.contains('fx-zoom'); };
  stage.show(planOf([{ ...PART, startFrame: 30, frames: 15 }], zooms));
  await settle();
  assert.equal(at(0.5), true, 'before the part, in the zoomed shot');
  assert.equal(at(1.6), true, 'after the part');
  assert.equal(at(2.5), false, 'the next shot is not zoomed');
  stage.show(planOf([], zooms));
  assert.equal(at(0.5), false, 'no effect, no change to his video');
  stage.show(planOf([{ ...PART, startFrame: 30, frames: 15 }], zooms));
  at(0.5);
  stage.close();
  assert.equal(page.video.classList.contains('fx-zoom'), false);
});

test('the lettering of a stamp and of a number tag is fetched and handed to the compositor', async () => {
  for (const scene of [{ stamps: [{}] }, { tags: [{}] }]) {
    const { stage, page, engine } = setup({}, [{ ...PART, scene }]);
    const asked = [];
    page.win.fetch = async (url) => { asked.push(url); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
    let given;
    const make = engine.createCompositor;
    engine.createCompositor = () => ({ ...make(), load: async (_part, extras) => { given = extras; } });
    page.video.currentTime = 1.5;
    stage.show(planOf([{ ...PART, scene }]));
    page.video.currentTime = 1.5;
    page.video.paused = false;
    page.video.emit('play');
    page.frame();
    await settle();
    await settle();
    assert.deepEqual(asked, ['/fonts/Inter_800ExtraBold.ttf'], Object.keys(scene)[0]);
    assert.equal(given?.font?.byteLength, 8, Object.keys(scene)[0]);
  }
});

test('the picture under an effect stands where the finished video has him, his wall above him, and the punch-in grows it round his face', async () => {
  const { page, engine, stage, plan } = setup({}, [PART], [{ startFrame: 60, frames: 60, scale: 1.12 }]);
  page.video.currentTime = 1.2;
  stage.show({ ...plan, place: { shift: 200, faceAt: 0.5, hairAt: 700 } });
  await settle();
  const { a } = engine.made[0].sources;
  near(rowOn(a, page.video, 1000), 1200);
  assert.ok(a.drawn.some((d) => d.from !== page.video && Math.round(d.to[1]) === 100), 'the wall over the first 200 rows');
  a.drawn = [];
  page.video.currentTime = 2.5;
  page.video.emit('seeked');
  page.frame();
  near(rowOn(a, page.video, 1000), 960 + 1.12 * (1200 - 960));
});

test('a still that is still being made does not appear after Stop or Close', async () => {
  const { page, engine, stage, plan } = setup();
  const videos = [];
  const create = page.win.document.createElement;
  page.win.document.createElement = (tag) => { const made = create(tag); if (tag === 'video') videos.push(made); return made; };
  stage.show(plan);
  await settle();
  const made = stage.still(PART);
  await settle();
  stage.stopLoop();
  const drawn = engine.made[0].draws;
  for (const v of videos) Object.assign(v, { seeking: false });
  for (let i = 0; i < 45; i += 1) { page.tick(); await settle(); }
  await made;
  assert.equal(engine.made[0].draws, drawn, 'nothing more is drawn');
});

test('when the player is given its light copy while an effect plays round, the effect goes on playing', async () => {
  const { page, stage, plan } = setup();
  stage.show(plan);
  await settle();
  assert.equal(stage.loop('fx1'), true);
  const from = page.video.currentTime;
  // the file is swapped: the browser stops the video and starts it again at its beginning
  Object.assign(page.video, { paused: true, currentTime: 0 });
  page.video.emit('loadedmetadata');
  assert.equal(page.video.paused, false);
  assert.equal(page.video.currentTime, from);
});
