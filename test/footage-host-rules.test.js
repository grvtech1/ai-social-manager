// Host rules of the effects: what a replaced card takes with it, what the engine is told is on screen, what happens when
// something fails. Pure: nothing is drawn or encoded.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { composeOrWithout, drawFootage, planOn, planRenderFootage, stampSpans, withoutCardSounds, zonesOf } from '../src/media/footage-effects.js';
import { WORDS, anchor } from './footage-fx-helpers.js';
import { renderFootageParts } from '../src/media/footage-render.js';
import { INTERMEDIATE } from '../src/media/render-files.js';

test('a card a close-up replaced takes its sounds with it', () => {
  const cards = [{ sceneId: 's1', times: [1.2, 1.5] }, { sceneId: 's2', times: [8] }];
  assert.deepEqual(withoutCardSounds([1.2, 1.5, 4, 8], cards, ['s1']), [4, 8]);
  assert.deepEqual(withoutCardSounds([1.2, 8], cards, []), [1.2, 8]);
  assert.deepEqual(withoutCardSounds([1.2], cards, undefined), [1.2], 'no effects in this render');
});

test('the hit sounds of every loudness are cleared with the other working files', () => {
  for (const name of ['hit.wav', 'hit_30.wav', 'hit_100.wav']) assert.match(name, INTERMEDIATE, name);
  assert.doesNotMatch('hit_me.wav', INTERMEDIATE);
});

const LOW = 'The laptop had too little free memory for the effects. Close other programs and make the video again.';
const part = (id, hook = 'under') => ({ id, hook, startFrame: 30, frames: 10, inputs: {}, scene: {}, sounds: [] });

test('low memory is waited for once: the parts after it fail at once', async () => {
  let asked = 0;
  const started = Date.now();
  const made = await renderFootageParts({ parts: [part('a'), part('b'), part('c')], files: {}, dir: '.', freeMb: async () => { asked += 1; return 100; }, memoryWaitMs: 60, memoryPollMs: 20 });
  const once = asked;
  assert.deepEqual(made.map((m) => [m.failed, m.lowMemory]), [[LOW, true], [LOW, true], [LOW, true]]);
  assert.ok(once >= 2 && once <= 6, `${once} looks at the memory`);
  assert.ok(Date.now() - started < 1000);
});

test('after low memory under his picture, the parts over the changes are not tried', async () => {
  let drawn = 0;
  const draw = async ({ parts }) => { drawn += 1; return parts.map(() => ({ failed: LOW, lowMemory: true })); };
  const state = { parts: [part('a'), { ...part('w', 'over'), inputs: { b: { first: 90 } } }], notes: [], changes: [90], sounds: [], cards: [], under: [], over: [], failed: false };
  const after = await drawFootage(state, 'under', {}, { dir: '.', log: () => {}, draw });
  const last = await drawFootage(after, 'over', {}, { dir: '.', log: () => {}, draw });
  assert.equal(drawn, 1);
  assert.deepEqual(last.notes.map((n) => [n.id, n.drawn, n.message]), [['a', false, LOW], ['w', false, LOW]]);
});

const effects = [{ id: 'fx1', effect: 'page', anchor: { takeId: 't', sceneId: 's1', firstWord: 1, lastWord: 2 } }, { id: 'fx2', effect: 'zoom', anchor: { takeId: 't', sceneId: 's1', firstWord: 9, lastWord: 9 } }];
const LOST = 'The effects could not be prepared for this video, so it was made without them.';

test('a fault while the effects are planned leaves the video without them, and says so on each', async () => {
  const pkg = { editSettings: { effects }, scenes: [{ id: 's1', broll: { kind: 'page', assetId: 'ast' } }] };
  const db = { get: () => { throw new Error('the database is busy'); } };
  const state = await planRenderFootage({ db, contentId: 'c', pkg, asset: null, video: { total: 5 } });
  assert.deepEqual([state.parts, state.under, state.over, state.cards, state.changes], [[], [], [], [], []]);
  assert.equal(state.failed, true);
  assert.deepEqual(state.notes, [{ id: 'fx1', drawn: false, message: LOST }, { id: 'fx2', drawn: false, message: LOST }]);
});

const drawnState = () => ({ parts: [{ id: 'fx1+fx2' }], notes: [{ id: 'fx9', drawn: false, message: 'x' }], under: [{ file: 'a.mp4' }], over: [], cards: ['s1'], changes: [40], sounds: [{ cue: 'whoosh', frame: 1 }], failed: false });

test('a picture that cannot be put together with the effects is put together without them', async () => {
  const tried = [];
  const state = await composeOrWithout(drawnState(), async (s) => {
    tried.push([s.under.length, s.cards.length, s.changes.length, s.sounds.length]);
    if (s.under.length) throw new Error('ffmpeg: invalid filter');
  }, () => {});
  assert.deepEqual(tried, [[1, 1, 1, 1], [0, 0, 0, 0]]);
  assert.equal(state.failed, true);
  assert.deepEqual(state.notes.map((n) => [n.id, n.drawn]), [['fx9', false], ['fx1', false], ['fx2', false]]);
});

test('a fault that is not the effects\' is not tried twice', async () => {
  let tried = 0;
  const broken = async () => { tried += 1; throw new Error('disk full'); };
  await assert.rejects(composeOrWithout(null, broken, () => {}), /disk full/);
  await assert.rejects(composeOrWithout({ ...drawnState(), under: [], changes: [], cards: [] }, broken, () => {}), /disk full/);
  assert.equal(tried, 2);
});

test('the engine is told what is on screen: pop-ups and cards with their frames, the captions and the button column', () => {
  const popup = { x: 40, y: 260, covers: { x: 40, y: 260, w: 1000, h: 200 }, start: 2, end: 4 };
  const behind = { ...popup, layer: 'behind' };
  const zones = zonesOf([popup, behind, { x: 0, y: 0, start: 0, end: 9, file: 'card.png' }]);
  assert.deepEqual(zones.filter((z) => z.name === 'popups'), [{ name: 'popups', x: 40, y: 260, w: 1000, h: 200, startFrame: 60, frames: 60 }]);
  assert.deepEqual(zones.map((z) => z.name), ['captions', 'buttons', 'popups']);
});

test('a stamp moves away from a pop-up over the place it would take', () => {
  const stamp = { id: 'fx1', effect: 'stamp', v: 1, anchor: anchor(10, 11), params: { word: 'NEVER' } };
  const slip = (overlays) => planOn({ words: WORDS, effects: [stamp], clip: { frames: 450, presenter: true, zooms: [], splits: [] }, overlays }).parts[0]?.scene.stamps[0].box;
  const alone = slip([]);
  const covers = { x: 0, y: alone.y - 20, w: alone.x + 40, h: alone.h + 40 };
  const moved = slip([{ x: covers.x, y: covers.y, covers, start: 0, end: 12 }]);
  assert.ok(moved.x >= covers.x + covers.w || moved.y >= covers.y + covers.h || moved.y + moved.h <= covers.y, JSON.stringify(moved));
});

test('the captions know where a stamp is up', () => {
  const state = { parts: [{ id: 'fx1', startFrame: 60, frames: 30, scene: { stamps: [{}] } }, { id: 'fx2', startFrame: 200, frames: 30, scene: { camera: [] } }, { id: 'fx3', startFrame: 300, frames: 30, scene: { stamps: [{}] } }], notes: [{ id: 'fx3', drawn: false, message: 'x' }] };
  assert.deepEqual(stampSpans(state), [{ start: 2, end: 3 }]);
  assert.deepEqual(stampSpans(null), []);
});
