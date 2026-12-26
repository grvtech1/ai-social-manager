// A long talk and the take plan's pieces: one piece holds 100 lines and 30 cut-outs, a plan 120 pieces
// (package-schema.js takePlan.pieces); edit/choose.js begins a new piece before a limit. Made-up words only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { storyPlan } from '../src/content/story-plan.js';

/** Made-up words that share no beginning, the same on every run. */
function wordsMaker(seed = 7) {
  let state = seed;
  const next = (n) => (state = (state * 48271) % 2147483647) % n;
  return () => Array.from({ length: 5 + next(4) }, () => String.fromCharCode(97 + next(26))).join('');
}

/** The story plan of one take that says `count` sentences in order, `pause` seconds apart, with `between` after each. */
function planned(count, { pause = 1, between = [] } = {}) {
  const word = wordsMaker();
  const said = Array.from({ length: count }, () => Array.from({ length: 4 }, word).join(' '));
  let t = 0.4;
  const words = said.flatMap((s) => [...`${s}.`.split(' '), ...between].map((text, k, all) => {
    const spokenAt = { text, start: t, end: t + 0.3 };
    t += 0.3 + (k === all.length - 1 ? pause : 0.1);
    return spokenAt;
  }));
  const scenes = [{ id: 'hook', narration: said.map((s) => `${s}.`).join(' ') }];
  return storyPlan({ scenes, takes: [{ id: 'a', words, exclude: [] }] });
}
const linesIn = (plan) => plan.pieces.flatMap((p) => p.lineIds).length;

test('a piece begins anew before it holds more than 100 lines', () => {
  const plan = planned(105);
  assert.equal(linesIn(plan), 105);
  assert.deepEqual(plan.pieces.map((p) => p.lineIds.length), [100, 5]);
});

test('a piece begins anew before it holds more than 30 cut-outs', () => {
  const plan = planned(40, { between: ['umm', 'haan'] });
  assert.equal(linesIn(plan), 40);
  assert.ok(plan.pieces.length >= 2, `${plan.pieces.length} pieces`);
  assert.ok(plan.pieces.every((p) => p.cutouts.length <= 30), plan.pieces.map((p) => p.cutouts.length).join(','));
});

test('a talk with more long pauses than a plan has pieces for is joined across them', () => {
  const plan = planned(125, { pause: 4 });
  assert.equal(linesIn(plan), 125);
  assert.ok(plan.pieces.length <= 120, `${plan.pieces.length} pieces`);
  assert.equal(planned(20, { pause: 4 }).pieces.length, 20);
});
