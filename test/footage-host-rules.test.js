// Host rules of the effects: what a replaced card takes with it, what the engine is told is on screen, what happens when
// something fails. Pure: nothing is drawn or encoded.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawFootage, withoutCardSounds } from '../src/media/footage-effects.js';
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
