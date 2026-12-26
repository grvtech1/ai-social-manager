// The picture plan's look: each sketch shows its own scene's words (never one drawing for all), the scene card choice shows
// what it would draw, and on a wide screen one side column holds the check or the open scene, with Approve under it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf } from '../public/v5/features/plan/plan.model.js';
import { scenePictureView } from '../public/v5/features/plan/plan.scene.view.js';
import { planBodyView } from '../public/v5/features/plan/plan.view.js';
import { answer, point, page } from './v5-plan-fixture.mjs';

const CARDS = [
  { type: 'big', kicker: 'Deadline', value: '18 July', sub: 'The last day' },
  { type: 'rules', title: 'Three rules', items: [{ text: 'Keep it short' }, { text: 'Say the number', missing: true }] },
  { type: 'timeline', events: [{ date: 'May', what: 'First test' }, { date: 'June', what: 'Open to all' }] },
  { type: 'access', title: 'It can open', items: [{ label: 'Mail', icon: 'mail' }, { label: 'Wallet', icon: 'wallet' }] },
  { type: 'end', question: 'What would *you* hand over?', cta: 'Tell me below' },
  { type: 'quote', text: 'We were not told.', who: 'A made-up user', sourceId: 's1' },
];
const sketch = (o) => String(scenePictureView(planOf(answer({ points: [point(1, o)] })).scenes[0]));
const card = (motion, o = {}) => sketch({ kind: motion.type, show: 'full', motion, ...o });
const count = (text, part) => text.split(part).length - 1;
const words = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('a card sketch is set with the card\'s own words, so no two cards look alike', () => {
  const [big, rules, timeline, access, end, quote] = CARDS.map((c) => words(card(c)));
  assert.equal(big, 'Deadline 18 July The last day Sketch');
  assert.equal(rules, 'Three rules Keep it short Say the number Sketch');
  assert.equal(timeline, 'May First test June Open to all Sketch');
  assert.equal(access, 'It can open Mail Wallet Sketch');
  assert.equal(end, 'What would you hand over? Tell me below Sketch', 'the accent stars are not words');
  assert.equal(quote, 'We were not told. A made-up user Sketch');
  assert.match(card(CARDS[1]), /class="sk-line missing"/, 'the rule that was missing is drawn dashed');
});

test('the scene card sketch shows the words of the script\'s own card; a face, a clip and a recording say which they are', () => {
  const own = sketch({ kind: 'face', show: 'face', cardWords: ['Token', 'about four letters'] });
  assert.equal(words(own), 'Token about four letters Sketch');
  const face = String(scenePictureView(planOf(answer({ splitOrder: { presenter: 'camera' }, points: [point(1)] })).scenes[0]));
  assert.match(face, /<svg/);
  assert.equal(words(face), 'Sketch');
  assert.equal(words(sketch({ kind: 'recording', show: 'full' })), 'Screen recording Sketch');
  assert.equal(words(sketch({ kind: 'ai', show: 'full' })), 'AI clip Sketch');
});

test('half screen draws the picture and the presenter, in the order the video has them', () => {
  const half = (now) => String(scenePictureView(planOf(answer({ splitOrder: { now, presenter: 'camera' }, points: [point(1, { kind: 'big', show: 'half', motion: CARDS[0] })] })).scenes[0]));
  assert.match(half('clipTop'), /sk-half[^"]*"[\s\S]*class="sk-card"[\s\S]*class="sk-face"/);
  assert.match(half('faceTop'), /sk-half[^"]*"[\s\S]*class="sk-face"[\s\S]*class="sk-card"/);
  assert.doesNotMatch(card(CARDS[0]), /sk-face/, 'full screen has no presenter in it');
  const real = String(scenePictureView(planOf(answer({ splitOrder: { now: 'clipTop', presenter: 'camera' }, points: [point(1, { kind: 'page', show: 'half', page: page(true) })] })).scenes[0]));
  assert.match(real, /<img [\s\S]*class="sk-face"/);
});

const POINTS = [point(1), point(2, { kind: 'big', show: 'full', motion: CARDS[0], cardWords: ['Own card words'] }), point(3), point(4)];
const model = planOf(answer({ points: POINTS }));
const body = (ui) => String(planBodyView(model, { id: 'c1', open: null, ask: null, busy: false, said: null, drafts: {}, ...ui }));

test('the scene card choice shows its sketch, not an empty box', () => {
  const out = body({ open: 's2' });
  const tile = out.slice(out.indexOf('data-value="card"'), out.indexOf('</button>', out.indexOf('data-value="card"')));
  assert.match(tile, /pl-sketch/);
  assert.match(tile, /Own card words/);
});

test('wide: one side column holds the 3-second check or the open scene, and Approve stands under it', () => {
  const closed = body({ wide: true });
  const side = closed.slice(closed.indexOf('<aside class="pl-side"'));
  assert.ok(side.startsWith('<aside'), 'there is a side column');
  assert.ok(side.indexOf('pl-check') < side.indexOf('pl-dock'), 'check, then Approve');
  assert.equal(count(closed, 'pl-check"'), 1);
  const open = body({ wide: true, open: 's2' });
  const openSide = open.slice(open.indexOf('<aside class="pl-side"'));
  assert.ok(openSide.indexOf('pl-sheet') > 0 && openSide.indexOf('pl-sheet') < openSide.indexOf('pl-dock'));
  assert.equal(count(open, 'pl-sheet"'), 1);
  assert.doesNotMatch(openSide, /class="pl-check"/);
  assert.equal(count(open, 'data-scene='), 4, 'every print stays on the left');
});

test('narrow: no side column, the open sheet follows its own print', () => {
  const out = body({ open: 's2' });
  assert.doesNotMatch(out, /pl-side/);
  assert.ok(out.indexOf('data-scene="s2"') < out.indexOf('data-tools="s2"') && out.indexOf('data-tools="s2"') < out.indexOf('data-scene="s3"'));
});

test('a card of two lines is a title with a line under it; a longer one is a list', () => {
  const own = (cardWords) => sketch({ kind: 'visual', show: 'full', cardWords });
  assert.match(own(['Title', 'Under it']), /class="sk-sub">Under it</);
  assert.equal(count(own(['Title', 'one', 'two']), 'class="sk-line"'), 2);
});
