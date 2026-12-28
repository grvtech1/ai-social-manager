// Host rules of the effects: what a replaced card takes with it, what the engine is told is on screen, what happens when
// something fails. Pure: nothing is drawn or encoded.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { composeOrWithout, drawFootage, drawOver, muxOrWithout, placedSpans, planOn, planRenderFootage, stampSpans, withoutCardSounds, zonesOf } from '../src/media/footage-effects.js';
import { standingBeats } from '../src/media/beats.js';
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
  for (const name of ['hit.wav', 'hit_30.wav', 'hit_100.wav', 'footage_matte.mkv']) assert.match(name, INTERMEDIATE, name);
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

const SHAPE = { headTop: 0.25, neck: 0.55, faceX: 0.5, head: { left: 0.3, right: 0.7, top: 0.25, bottom: 0.55 } };

test('a face that could not be measured gets no stamp or number tag: their place would be a guess', () => {
  const effects = [{ id: 'fx1', effect: 'stamp', v: 1, anchor: anchor(10), params: { word: 'NO' } }, { id: 'fx2', effect: 'tag', v: 1, anchor: anchor(30), params: {} }, { id: 'fx3', effect: 'zoom', v: 1, anchor: anchor(20), params: {} }];
  const made = planOn({ words: WORDS, effects, clip: { frames: 450, presenter: true, zooms: [], splits: [] } });
  assert.deepEqual(made.parts.map((p) => p.id), ['fx3']);
  assert.deepEqual(made.notes.filter((n) => !n.drawn).map((n) => [n.id, n.effect]), [['fx1', 'stamp'], ['fx2', 'tag']]);
  for (const n of made.notes.filter((x) => !x.drawn)) assert.match(n.message, /face could not be measured/);
});

const CLIP = { frames: 450, presenter: true, zooms: [], splits: [] };
const his = (effect, firstWord, lastWord = firstWord, params = {}) => ({ id: 'fx1', effect, v: 1, anchor: anchor(firstWord, lastWord), params });

test('the seconds in which something he placed stands: longer than it is drawn, none for a move of the camera', () => {
  for (const [effect, params] of [['stamp', { word: 'NEVER' }], ['tag', {}]]) {
    const one = his(effect, 10, 11, params);
    const [[from, to]] = placedSpans(WORDS, [one]);
    const drawn = planOn({ shape: SHAPE, words: WORDS, effects: [one], clip: CLIP }).parts[0];
    assert.ok(from < drawn.startFrame / 30 && to >= (drawn.startFrame + drawn.frames) / 30, `${effect}: ${from} to ${to}`);
    assert.ok(to - from < drawn.frames / 30 + 1, `${effect}: no longer than it has to be`);
  }
  const page = placedSpans(WORDS, [his('page', 10, 11, { hold: 6 })]);
  assert.ok(page[0][1] >= 3 + 6, 'a page stays as long as he set');
  assert.equal(placedSpans(WORDS, ['marker', 'circle', 'wallpage', 'wallword'].map((e) => his(e, 10))).length, 4);
  assert.deepEqual(placedSpans(WORDS, ['zoom', 'snap', 'push', 'whip'].map((e) => his(e, 10))), []);
  assert.deepEqual(placedSpans(WORDS, [his('stamp', 90, 91, { word: 'CUT' })]), [], 'its words are not in the video');
});

test('his stamp is never left out for a pop-up of the app: the pop-up is', () => {
  const stamp = his('stamp', 10, 11, { word: 'NEVER' });
  const pops = [[2.9, 5.5], [8, 10]].map(([start, end]) => ({ beat: { word: '140', text: '140 bug', kind: 'number' }, start, end, scene: 1 }));
  const room = { x: 0, y: 200, w: 1080, h: 1000 };
  const plan = (list) => planOn({ shape: SHAPE, words: WORDS, effects: [stamp], clip: CLIP, overlays: list.map(({ start, end }) => ({ x: 0, y: 200, covers: room, start, end })) });
  assert.match(plan(pops).notes[0].message, /no free place/, 'standing there it takes the place of the stamp');
  const beside = standingBeats(pops, placedSpans(WORDS, [stamp]));
  assert.deepEqual(beside.map((p) => p.start), [8]);
  assert.deepEqual(plan(beside).notes.filter((n) => !n.drawn), []);
  assert.equal(plan(beside).parts.length, 1);
});

test('a stamp moves away from a pop-up over the place it would take', () => {
  const stamp = { id: 'fx1', effect: 'stamp', v: 1, anchor: anchor(10, 11), params: { word: 'NEVER' } };
  const slip = (overlays) => planOn({ shape: SHAPE, words: WORDS, effects: [stamp], clip: { frames: 450, presenter: true, zooms: [], splits: [] }, overlays }).parts[0]?.scene.stamps[0].box;
  const alone = slip([]);
  const covers = { x: 0, y: alone.y - 20, w: alone.x + 40, h: alone.h + 40 };
  const moved = slip([{ x: covers.x, y: covers.y, covers, start: 0, end: 12 }]);
  assert.ok(moved.x >= covers.x + covers.w || moved.y >= covers.y + covers.h || moved.y + moved.h <= covers.y, JSON.stringify(moved));
});

test('the captions know where a stamp or a number tag is up', () => {
  const state = { parts: [{ id: 'fx1', startFrame: 60, frames: 30, scene: { stamps: [{}] } }, { id: 'fx2', startFrame: 200, frames: 30, scene: { camera: [] } }, { id: 'fx3', startFrame: 300, frames: 30, scene: { stamps: [{}] } }, { id: 'fx4', startFrame: 390, frames: 30, scene: { tags: [{}] } }], notes: [{ id: 'fx3', drawn: false, message: 'x' }] };
  assert.deepEqual(stampSpans(state), [{ start: 2, end: 3 }, { start: 13, end: 14 }]);
  assert.deepEqual(stampSpans(null), []);
});

// ---- the parts over the changes of picture (whip, torn paper, print roll): a failed one leaves its cut soft ----

const over = (id, first) => ({ id, hook: 'over', startFrame: first - 5, frames: 10, inputs: { b: { first } }, scene: {}, sounds: [{ cue: 'whoosh', frame: first, level: 1 }] });
const planned = (parts) => ({ parts, notes: [], changes: parts.filter((p) => p.hook === 'over').map((p) => p.inputs.b.first), pageFiles: {}, cards: [], sounds: [], under: [], over: [], failed: false });

test('a change-of-picture part that cannot be drawn gives its cut back to the soft entrance: the picture is put together again', async () => {
  const state = planned([over('fx1', 100), over('fx2', 200)]);
  const draw = async ({ parts }) => parts.map((p) => (p.id === 'fx2' ? { failed: 'no' } : { file: `${p.id}.mp4` }));
  const composed = [];
  const compose = async (s) => { composed.push(s.changes); return s; };
  const made = await drawOver(state, (s) => drawFootage(s, 'over', {}, { dir: '.', log: () => {}, draw }), compose);
  assert.deepEqual([made.changes, composed, made.over.length], [[100], [[100]], 1]);
  composed.length = 0;
  await drawOver(state, (s) => drawFootage(s, 'over', {}, { dir: '.', log: () => {}, draw: async ({ parts }) => parts.map(() => ({ file: 'x.mp4' })) }), compose);
  assert.deepEqual(composed, [], 'all drawn: the picture stays as it is');
});

test('the last pass failing with a part over a change of picture is run once more without those parts, their cuts soft', async () => {
  const drawn = await drawFootage(planned([over('fx1', 100), part('fx3')]), 'over', {}, { dir: '.', log: () => {}, draw: async ({ parts }) => parts.map(() => ({ file: 'x.mp4' })) });
  const seen = [];
  const mux = async (s) => { seen.push([s.over.length, s.sounds.length]); if (s.over.length) throw new Error('filter graph'); return 'final.mp4'; };
  const composed = [];
  const lines = [];
  const made = await muxOrWithout(drawn, mux, async (s) => { composed.push(s.changes); return s; }, (m) => lines.push(m));
  assert.deepEqual([made.result, seen, composed], ['final.mp4', [[1, 1], [0, 0]], [[]]]);
  assert.deepEqual([made.state.failed, made.state.parts.map((p) => p.id), made.state.notes.map((n) => [n.id, n.drawn])], [true, ['fx3'], [['fx1', false]]]);
  assert.ok(lines.some((l) => /without/.test(l)));
  await assert.rejects(muxOrWithout(null, async () => { throw new Error('disk full'); }, async (s) => s, () => {}), /disk full/);
});
