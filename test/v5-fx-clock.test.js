// The effects panel and the clock of the screen (public/v5/features/edit/clock.model.js): the library's cards and "Suggest places" keep what they worked out, but
// only as long as the clock is the same: when the join's own plan comes after the estimate, they are worked out again. Made-up words.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { numbersIn } from '../src/edit/spoken-numbers.js';
import { effectsFrom } from '../src/footage-fx/core/effects.js';
import { planFootage } from '../src/footage-fx/core/plan.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { createCards } from '../public/v5/features/edit/fx.cards.js';
import { libraryItems } from '../public/v5/features/edit/fx.library.model.js';
import { lineTarget } from '../public/v5/features/edit/fx.model.js';
import { createSuggest } from '../public/v5/features/edit/fx.suggest.js';
import { suggestPlaces } from '../public/v5/features/edit/fx.suggest.model.js';

const engine = { planFootage, effects: effectsFrom(RECIPES), recipes: RECIPES, numbersIn };
const SAID = ['Seeds sleep inside tiny brown shells all winter long.', 'we walk slowly past the old wooden shed and look around.', 'a narrow path runs down to the quiet little river.',
  'soft rain has been falling on these hills since morning.', 'my neighbour keeps a small notebook of every single bed.', 'birds pick at the loose soil beside the garden wall.'];
const words = SAID.flatMap((s) => s.split(' ')).reduce((out, text) => { const start = (out.at(-1)?.end ?? 0.2) + (out.at(-1)?.text.endsWith('.') ? 0.6 : 0.08); return [...out, { text, start, end: start + 0.3 }]; }, []);
const firsts = words.flatMap((w, i) => (i === 0 || words[i - 1].text.endsWith('.') ? [i] : []));
const scenes = SAID.map((narration, i) => ({ id: `s${i + 1}`, role: i ? 'context' : 'hook', narration }));
const lines = scenes.map((s, i) => { const [a, b] = [firsts[i], (firsts[i + 1] ?? words.length) - 1]; return { id: `${s.id}:0`, sceneId: s.id, takeId: 'take1', status: 'kept', text: s.narration, start: words[a].start, end: words[b].end }; });
const pkg = { takePlan: { engine: 'lines', lines }, scenes, presenter: { layout: 'face' }, editSettings: {} };
const doc = buildDoc({ pkg, take: { id: 'take1', words }, rules: pauseRules() });
const estimate = outputClock(doc, { rules: pauseRules() });
/** The same edit as the join has it: a video of one piece, `by` times as long. */
const plan = (by) => { const times = (list) => list.map((t) => t * by); return { ...estimate, starts: times(estimate.starts), ends: times(estimate.ends), end: estimate.end * by, about: undefined, pieces: [{ from: words[0].start, to: words.at(-1).end, at: 0, rate: 1 }] }; };
const input = (clock) => ({ doc, clock, pkg, settings: { presenter: {}, production: {} }, pageData: {}, pageFailed: [] });

test('the cards of the library say what fits on the clock as it is now', () => {
  const cards = createCards({ win: globalThis });
  const target = lineTarget(doc, pkg, 1);
  const of = (clock) => cards.items(engine, input(clock), [], target);
  const [first, short] = [of(estimate), plan(0.12)];
  assert.notDeepEqual(libraryItems(engine, input(short), [], target), first, 'the made-up clock lets fewer of them fit');
  assert.deepEqual(of(short), libraryItems(engine, input(short), [], target));
});

test('"Suggest places" looks again when the clock of the screen is another one', async () => {
  let clock = estimate;
  const suggest = createSuggest({ api: async () => ({ popups: [], dismissed: [] }), state: () => ({ s: { id: 'cnt1' }, doc }), input: () => input(clock), stored: () => [], send: async () => {}, redraw: () => {} });
  suggest.open();
  await new Promise((done) => { setImmediate(done); });
  const offered = () => [...String(suggest.view(engine, false)).matchAll(/data-fx-slip="add" data-of="(\w+)"/g)].map((m) => m[1]);
  const places = () => suggestPlaces(engine, { ...input(clock), popups: [] }, [], { dismissed: new Set() }).map((s) => s.effect);
  const before = offered();
  assert.deepEqual(before, places());
  clock = plan(0.12);
  assert.notDeepEqual(places(), before, 'in a video that short there are other places');
  assert.deepEqual(offered(), places());
});
