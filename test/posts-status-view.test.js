// P09 step 4 (v2): the shared status line, the Undo note and the Undo disabled reasons, built like posts-imported-view.
import './posts-design-helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './posts-design-helpers.js';

const A = await import('../public/v2/features/posts/posts.api.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');

const CHANGED = 'This changed after approval. Approve again.';
const SMALL = 'Approved with a small-text warning.';
const NOTE = 'You will need to approve again.';
const approval = (extra = {}) => ({ approval: { at: '2026-12-20T10:00:00Z', specHash: 'old', revs: {}, copy: {}, ...extra } });
const text = (d, ui = {}) => H.textOf(detailHtml(A.buildDetail(d, { options: H.OPTIONS }), ui));
const review = (generation, on = true) => H.detail('review', { generation }, { on, ids: true });

test('one shared line when an approval existed and the post is back in review (every path writes the same state)', () => {
  // updateSpec, updateCaption, undo and the assertStillApproved downgrade all leave: state review + the kept approval snapshot
  for (const [path, generation] of [['edit slide', approval()], ['edit caption', approval({ specHash: 'older' })], ['undo', approval()], ['downgrade', approval({ at: '2026-12-19T08:00:00Z' })]]) {
    assert.ok(text(review(generation)).includes(CHANGED), path);
    assert.equal(text(review(generation)).split(CHANGED).length - 1, 1, `${path}: once`);
  }
});

test('negative: a post in review with no approval shows no such line', () => {
  assert.ok(!text(review(null)).includes(CHANGED));
  assert.ok(!text(review({ method: 'ai' })).includes(CHANGED));
});

test('the line is not drawn on a post that is approved, or while the switch is off', () => {
  assert.ok(!text(H.detail('approved', { generation: approval() }, { on: true, ids: true })).includes(CHANGED));
  assert.ok(!text(review(approval(), false)).includes(CHANGED));
});

test('"Approved with a small-text warning." stays while that approval stands, and only then', () => {
  const warned = H.detail('approved', { generation: approval({ warning: 'small-text' }) }, { on: true, ids: true });
  assert.ok(text(warned).includes(SMALL));
  assert.ok(!text(H.detail('approved', { generation: approval() }, { on: true, ids: true })).includes(SMALL), 'approved again without the warning');
  assert.ok(!text(review(approval({ warning: 'small-text' }))).includes(SMALL), 'back in review: the shared line instead');
});

test('Undo note: only on an approved post that has something to undo', () => {
  const approved = (undoSteps, state = 'approved') => H.detail(state, { undoSteps }, { on: true, ids: true });
  assert.ok(text(approved(2)).includes(NOTE));
  assert.ok(!text(approved(2, 'review')).includes(NOTE), 'a post in review');
  assert.ok(!text(approved(0)).includes(NOTE), 'nothing to undo');
  assert.ok(!text(H.detail('review', { undoSteps: 2, generation: approval() }, { on: true, ids: true })).includes(NOTE), 'never approved or edited since');
});

test('Undo is off with a reason, never hidden: nothing to undo, already posted', () => {
  const out = (state, undoSteps) => String(detailHtml(A.buildDetail(H.detail(state, { undoSteps }, { on: true, ids: true }), { options: H.OPTIONS }), {}));
  assert.match(out('review', 0), /data-action="undo"[^>]*aria-disabled="true"/);
  assert.ok(H.textOf(out('review', 0)).includes('Nothing to undo yet.'));
  assert.doesNotMatch(out('review', 3), /data-action="undo"[^>]*aria-disabled/);
  const posted = out('published', 3);
  assert.match(posted, /data-action="undo"[^>]*aria-disabled="true"/);
  assert.ok(H.textOf(posted).includes('This post is already posted, so it cannot be undone.'));
});

test('Make one picture is off for a slide that cannot be a single picture, with the reason; on for the others', () => {
  const d = H.detail('review', {}, { on: true, ids: true });
  const on = String(detailHtml(A.buildDetail(d, { options: H.OPTIONS }), { selected: 1 }));
  assert.doesNotMatch(on, /data-action="slide-single"[^>]*aria-disabled/);
  const last = String(detailHtml(A.buildDetail(d, { options: H.OPTIONS }), { selected: 3 }));
  assert.match(last, /data-action="slide-single"[^>]*aria-disabled="true"/);
  assert.ok(H.textOf(last).includes('This kind of slide cannot be a single picture.'));
});

test('the single-picture slide types are the server\'s', async () => {
  const { SINGLE_TYPES } = await import('../src/imageposts/spec.js');
  const { SINGLE_SLIDE_TYPES } = await import('../public/v2/features/posts/posts.design.js');
  assert.deepEqual([...SINGLE_SLIDE_TYPES].sort(), [...SINGLE_TYPES].sort());
});

test('Make one picture sends the slide id (legacy-N for a slide saved before ids) and opens the new post', async () => {
  const p = await H.openPost(H.detail('review', {}, { on: true, ids: true }), { answers: { single: { post: { id: 'p9' }, job: { id: 'j' } } } });
  await p.click('slide-single');
  assert.deepEqual(p.log.sent[0], ['single', 'p1', { slideId: 's1' }]);
  assert.deepEqual(p.log.went, ['#/posts/p9']);
  const old = await H.openPost(H.detail('review', {}, { on: true }), { answers: { single: { post: { id: 'p8' } } } });
  await old.click('slide-single');
  assert.deepEqual(old.log.sent[0], ['single', 'p1', { slideId: 'legacy-1' }]);
});

test('Undo names the version he sees; a conflict says to look again and the page refreshes', async () => {
  const d = H.detail('approved', { undoSteps: 2 }, { on: true, ids: true });
  const p = await H.openPost(d, { answers: { undo: {} } });
  await p.click('undo');
  assert.deepEqual(p.log.sent[0], ['undo', 'p1', { specHash: 'hash-1' }]);
  assert.equal(p.log.toasts.at(-1)[0], 'Undone. The app is drawing the slides again.');
  const conflict = await H.openPost(d, { answers: { undo: () => { throw Object.assign(new Error('This post changed. Look again, then undo.'), { status: 409 }); } } });
  await conflict.click('undo');
  assert.ok(H.textOf(conflict.el.innerHTML).includes('This post changed. Look again, then undo.'));
  assert.equal(conflict.log.loads, 2, 'the page was read again once');
});

test('M4: any other 409 on Undo shows the server\'s own message once, and the page is not read again in a loop', async () => {
  const d = H.detail('approved', { undoSteps: 2 }, { on: true, ids: true });
  const other = await H.openPost(d, { answers: { undo: () => { throw Object.assign(new Error('Nothing to undo yet.'), { status: 409 }); } } });
  await other.click('undo');
  const words = H.textOf(other.el.innerHTML);
  assert.equal(words.split('Nothing to undo yet.').length - 1, 1, 'the server\'s message, once');
  assert.ok(!words.includes('This post changed'));
  assert.equal(other.log.loads, 1, 'no reload');
});

const idle = (state, extra = {}, opts = {}) => String(detailHtml(A.buildDetail(H.detail(state, extra, { on: true, ids: true, ...opts }), { options: H.OPTIONS }), { selected: 1 }));
const NOT_READY = 'This post is not ready. Wait for it to finish, or pick a ready post.';

test('M4: Make one picture is off with a reason when the look is not classic ("A single picture uses the classic look.")', () => {
  const out = idle('review', { template: 'top3', kind: 'daily' });
  assert.match(out, /data-action="slide-single"[^>]*aria-disabled="true"/);
  assert.ok(H.textOf(out).includes('A single picture uses the classic look.'));
  assert.doesNotMatch(idle('review'), /data-action="slide-single"[^>]*aria-disabled/, 'classic: on');
});

test('M4: Make one picture and Undo are off with a reason when the post cannot be changed now (rejected, failed, not drawn, posted)', () => {
  for (const [state, extra, reason] of [
    ['rejected', {}, NOT_READY], ['failed', {}, NOT_READY], ['generating', {}, NOT_READY],
    ['published', {}, 'This post is already posted. Make a new post instead.'], ['publishing', {}, 'This post is already posted. Make a new post instead.'],
  ]) {
    const out = idle(state, { undoSteps: 2, ...extra });
    assert.match(out, /data-action="slide-single"[^>]*aria-disabled="true"/, state);
    assert.match(out, /data-action="undo"[^>]*aria-disabled="true"/, state);
    assert.ok(H.textOf(out).includes(reason), `${state}: ${reason}`);
  }
  for (const state of ['review', 'approved']) assert.doesNotMatch(idle(state, { undoSteps: 2 }), /data-action="(slide-single|undo)"[^>]*aria-disabled/, state);
});

test('M4: while the app is drawing the post both buttons keep the existing "Wait for the app" reason', () => {
  const out = idle('generating', { undoSteps: 2, job: { id: 'j1' } });
  assert.ok(H.textOf(out).includes('Wait for the app to finish this post.'));
  assert.ok(!H.textOf(out).includes(NOT_READY));
});
