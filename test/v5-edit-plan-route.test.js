// The Edit screen asks for the join's own plan of the edit after every change (public/v5/features/edit/clock.route.js): until it is there the length and the
// times are an estimate and say "about", then they are the plan's. The real route on a stand-in page (v5-edit-route-kit.js), made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { ID, TAKE_ID, WORDS, open, settle } from './v5-edit-route-kit.js';

const ABOUT = 'Times are after cuts (about)';
/** A plan with numbers no estimate gives: word i begins at 1.6 i seconds. */
const planOf = (rev, seconds) => ({
  rev, seconds, pace: 1, lines: [], pieces: [{ takeId: TAKE_ID, in: 0, out: 24, at: 0, rate: 1 }],
  takes: [{ id: TAKE_ID, starts: WORDS.map((w, i) => i * 1.6), ends: WORDS.map((w, i) => i * 1.6 + 0.4) }],
});
const asks = (page) => page.gets.filter((path) => path === `/api/content/${ID}/editor/plan`).length;
/** plan: each question waits for its answer; give(answer) answers the oldest one that waits. */
function heldPlans() {
  let waiting = [];
  return {
    plan: (state) => new Promise((done) => { waiting = [...waiting, { done, rev: state.rev }]; }),
    give: async (answer) => { const [first, ...rest] = waiting; waiting = rest; first.done(answer(first.rev)); await settle(); },
  };
}

test('the length and the times are the plan\'s; until it is there they are an estimate, and say so', async (t) => {
  const { plan, give } = heldPlans();
  const page = await open(t, { plan });
  assert.match(page.shown('#e-side'), /0:24 → about 0:2\d/);
  assert.ok(page.shown('#e-doc').includes(ABOUT));
  await give((rev) => planOf(rev, 77.4));
  assert.match(page.shown('#e-pmeta'), /0:24 → 1:17/);
  assert.ok(!page.shown('#e-doc').includes('(about)'));
  assert.match(page.shown('#e-doc'), />0:12</, 'the second sentence stands where the plan has it');
  assert.equal(asks(page), 1);
});

test('after a cut the screen shows its own estimate at once; the answer to an older draft is dropped', async (t) => {
  const { plan, give } = heldPlans();
  const page = await open(t, { plan });
  await give((rev) => planOf(rev, 77.4));
  page.hold();
  await page.click({ w: '3' });
  assert.match(page.shown('#e-pmeta'), /→ about 1:1\d/, 'before the server has it; from the last plan, so near');
  assert.equal(asks(page), 1, 'the draft on the server is still the one before the cut');
  await page.release();
  assert.equal(asks(page), 2);
  await page.click({ w: '4' });
  assert.equal(asks(page), 2, 'one question at a time');
  await give((rev) => planOf(rev, 50));
  assert.match(page.shown('#e-pmeta'), /→ about 1:1\d/, 'that was the plan of the edit before');
  assert.equal(asks(page), 3);
  await give((rev) => planOf(rev, 49));
  assert.match(page.shown('#e-pmeta'), /→ 0:49/);
  assert.equal(asks(page), 3);
});

test('quick cuts ask once, when the last of them is saved', async (t) => {
  const page = await open(t, { plan: (state) => planOf(state.rev, 60 + state.rev) });
  assert.match(page.shown('#e-pmeta'), /→ 1:02/);
  page.hold();
  for (const w of ['3', '5', '11']) await page.click({ w });
  await page.release();
  assert.match(page.shown('#e-pmeta'), /→ 1:05/);
  assert.equal(asks(page), 2);
});

test('a change that cuts nothing asks for no plan, and the length stays as it is; the next cut asks', async (t) => {
  const page = await open(t, { plan: (state) => planOf(state.rev, 77.4) });
  assert.equal(asks(page), 1);
  for (const press of [{ place: 'top' }, { place: 'bottom' }, { travel: 'undo' }]) {
    await page.click(press);
    assert.match(page.shown('#e-pmeta'), /→ 1:17/, JSON.stringify(press));
    assert.ok(!page.shown('#e-doc').includes('(about)'));
  }
  assert.equal(page.writes.length, 3, 'each of them was saved');
  assert.equal(asks(page), 1);
  await page.click({ w: '3' });
  assert.equal(asks(page), 2);
});

test('a plan that comes after a change that cuts nothing still counts, the one of a cut he took back does not', async (t) => {
  const { plan, give } = heldPlans();
  const page = await open(t, { plan });
  await page.click({ place: 'top' });
  await give((rev) => planOf(rev, 77.4));
  assert.match(page.shown('#e-pmeta'), /→ 1:17/);
  assert.equal(asks(page), 1);
  await page.click({ w: '3' });
  const cut = page.state.rev;
  await page.click({ w: '5' });
  await page.click({ travel: 'undo' });
  assert.equal(asks(page), 2);
  await give(() => planOf(cut + 1, 50));
  assert.match(page.shown('#e-pmeta'), /→ about/, 'the server answered while the second cut was in');
  assert.equal(asks(page), 3);
  await give(() => planOf(page.state.rev, 49));
  assert.match(page.shown('#e-pmeta'), /→ 0:49/);
});

for (const [what, plan] of [
  ['the join would refuse this edit', (state) => ({ rev: state.rev, why: 'A line waits for your answer' })],
  ['the answer is no plan', () => []],
  ['there is no answer', () => { throw new Error('gone'); }],
]) {
  test(`the estimate stays when ${what}; the next change asks again`, async (t) => {
    const page = await open(t, { plan });
    assert.match(page.shown('#e-side') + page.shown('#e-pmeta'), /→ about 0:2\d/);
    assert.equal(asks(page), 1);
    await page.click({ w: '3' });
    assert.match(page.shown('#e-pmeta'), /→ about 0:2\d/);
    assert.equal(asks(page), 2);
    assert.equal(page.text('#e-status') + page.shown('#e-bands'), STRINGS.edit.statusDraft, 'nothing is wrong with his edit');
  });
}

test('the answer waits while he presses a button', async (t) => {
  const { plan, give } = heldPlans();
  const page = await open(t, { plan });
  await page.press('pointerdown');
  await give((rev) => planOf(rev, 77.4));
  assert.doesNotMatch(page.shown('#e-pmeta'), /1:17/);
  await page.press('click');
  await new Promise((done) => { setTimeout(done, 20); });
  assert.match(page.shown('#e-pmeta'), /→ 1:17/);
});

test('a draft made on an older version is not asked about: its words are not the ones on the screen', async (t) => {
  const page = await open(t, { stale: true, plan: (state) => planOf(state.rev, 77.4) });
  assert.equal(asks(page), 0);
  assert.match(page.shown('#e-side'), /about/);
});
