// UI3 step 11 (B2): the picture plan as markup. Scene 1 large with its check, the other scenes as a strip of prints whose width
// follows their length, a sketch where there is no real picture, the approval stamp, and one main button under the line that
// says what it starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOf } from '../public/v5/features/plan/plan.model.js';
import { planBodyView, lengthStep, scenePictureView } from '../public/v5/features/plan/plan.view.js';
import { MADE, answer, point, page } from './v5-plan-fixture.mjs';

const draw = (o = {}, ui = {}) => String(planBodyView(planOf(answer(o)), { id: 'c1', open: null, ...ui }));
const count = (markup, re) => (markup.match(re) ?? []).length;

test('scene 1 is the large print with its check; the other scenes are a strip in reading order', () => {
  const out = draw();
  assert.equal(count(out, /class="pl-shot first/g), 1);
  assert.equal(count(out, /class="pl-shot len-/g), 3);
  assert.ok(out.indexOf('data-scene="s2"') < out.indexOf('data-scene="s3"'));
  assert.match(out, /The first 3 seconds/);
  assert.match(out, /This is advice only/);
  assert.equal(count(out, /style=/g), 0);
});

test('a longer scene is a wider print', () => {
  assert.deepEqual([1.2, 3, 4.5, 6, 12].map(lengthStep), [1, 2, 3, 4, 5]);
  const out = draw({ points: [point(1), point(2, { seconds: 1.4 }), point(3, { seconds: 9 })] });
  assert.match(out, /class="pl-shot len-1"/);
  assert.match(out, /class="pl-shot len-5"/);
});

test('a real captured page is shown; every other kind is a pencil sketch that says so', () => {
  const real = String(scenePictureView(planOf(answer({ points: [point(1, { kind: 'page', page: page(true) })] })).scenes[0]));
  assert.match(real, /<img[^>]+src="\/media\/p.png"/);
  assert.doesNotMatch(real, /Sketch/);
  for (const [kind, sketch] of [['face', 'face'], ['quote', 'card'], ['page', 'page'], ['own', 'clip']]) {
    const out = String(scenePictureView(planOf(answer({ points: [point(1, { kind })], splitOrder: { presenter: 'camera' } })).scenes[0]));
    assert.match(out, new RegExp(`pl-sketch ${sketch}`), kind);
    assert.match(out, />Sketch</, kind);
    assert.doesNotMatch(out, /<img/, kind);
  }
});

test('a scene to look at carries its reason in words', () => {
  const out = draw({ points: [point(1), point(2, { flags: [{ id: 'scene.too-short' }] })] });
  assert.match(out, /Under 1.5 seconds. Too short to follow./);
});

test('the stamp is there only for the approved plan, with the day', () => {
  assert.doesNotMatch(draw(), /pl-stamp/);
  const out = draw({ storyboard: { madeAt: MADE, by: 'rules', approvedAt: '2026-12-25T12:00:00.000Z', outdated: false }, plan: { ...answer().plan, approved: true } });
  assert.match(out, /class="pl-stamp"[^>]*>.*Approved.*25 Dec/s);
  assert.match(out, /href="#\/make\/c1"/);
});

test('what approving starts stands directly above the one main button', () => {
  const out = draw();
  const line = out.indexOf('Approving makes the video on this PC. It is free.');
  const button = out.indexOf('data-plan="approve"');
  assert.ok(line > 0 && button > line);
  assert.equal(count(out, /class="btn y/g), 1);
});

test('the question before approving has the safe answer first and takes the button\'s place', () => {
  const out = draw({}, { ask: { kind: 'approve', busy: false } });
  assert.ok(out.indexOf('data-plan-ask="no"') < out.indexOf('data-plan-ask="go"'));
  assert.doesNotMatch(out, /data-plan="approve"/);
});

test('an off button keeps its reason beside it', () => {
  const out = draw({ points: [point(1, { kind: 'page', page: page(false) })] });
  assert.match(out, /data-plan="approve"[^>]*aria-disabled="true"[^>]*aria-describedby="pl-why"|aria-disabled="true"[^>]*data-plan="approve"/);
  assert.match(out, /I looked: no private details/);
});

test('the chosen scene opens its details right after its own print, one at a time', () => {
  const out = draw({}, { open: 's2' });
  assert.equal(count(out, /data-tools/g), 1);
  assert.ok(out.indexOf('data-scene="s2"') < out.indexOf('data-tools') && out.indexOf('data-tools') < out.indexOf('data-scene="s3"'));
  assert.match(out, /data-scene="s2" aria-expanded="true"/);
});
