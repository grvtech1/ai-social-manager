// UI3 D1a: the after-Post buttons run against an in-memory stand-in for the server (test/v5-after-post-standin.mjs): the request each one
// sends, the re-read that follows, a refusal, a network failure, a double press, the phone rule, and focus. No DOM, no network, no timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAfterPost } from '../public/v5/features/post/after-post.flow.js';
import { afterApi } from '../public/v5/features/post/after-post.api.js';
import { afterPost } from '../public/v5/strings/en.after-post.js';
import { postStates, linesFor } from '../public/v5/features/post/states.model.js';
import { findAction } from '../public/v5/features/post/after-post.model.js';
import { standIn, TZ, NOW } from './v5-after-post-standin.mjs';

const row = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2', scheduled_at: '2026-12-07T03:00:00Z', ...over });
const act = (kind, over = {}) => ({ kind, postId: 'p1', key: 'youtube', at: '2026-12-07T03:00:00Z', ...over });
const EXPORT = Object.freeze({ kind: 'export' });

/** What the page would find again in the video it just read: the entry of the stand-in's posts as they are now. */
const freshFinder = (server) => (kind, key) => {
  if (kind === 'export') return EXPORT;
  const approvals = [{ id: 'a1', revoked_at: null }, { id: 'a0', revoked_at: '2026-12-06T00:00:00Z', revoked_reason: 'cover changed after approval' }];
  const entries = postStates({ posts: server.posts, approvals, versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW });
  return findAction(linesFor(entries, entries.map((e) => ({ key: e.key, canPost: true }))), kind, key);
};

function setup(rows, extra = {}) {
  const server = standIn({ rows });
  const seen = [];
  const changes = [];
  const reload = extra.reload ?? (async () => { seen.push(await server.api('GET', '/api/content/c1')); });
  const flow = createAfterPost({
    calls: afterApi(server.api), contentId: 'c1', reload, find: freshFinder(server), context: () => ({ tz: TZ, posts: [] }), now: () => NOW,
    phone: () => false, onChange: (s) => changes.push(s), ...extra.deps,
  });
  return { server, seen, changes, flow };
}
const order = (server) => server.calls.map((c) => `${c.method} ${c.path}`);

test('nothing runs when the flow is made, and the flow has no timers', () => {
  const { server, flow, changes } = setup([row()]);
  assert.equal(server.calls.length, 0);
  assert.equal(changes.length, 0);
  assert.deepEqual({ ...flow.state() }, { step: null, action: null, busy: false, error: '', failed: null, stale: false, input: { date: '', time: '', url: '' }, field: '', nudge: false, done: '', folder: '', focus: '', opener: null });
  const source = ['after-post.flow.js', 'after-post.model.js', 'after-post.api.js', 'after-post.view.js', 'after-post.wire.js'].map((f) => readFileSync(new URL(`../public/v5/features/post/${f}`, import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(source, /setTimeout|setInterval|requestAnimationFrame|location\.hash|hashchange/);
});

test('Try again on a failed post: one request, then the state is read again and shown as the server has it', async () => {
  const { server, seen, flow } = setup([row()]);
  await flow.press(act('tryAgain'));
  assert.deepEqual(order(server), ['POST /api/posts/p1/retry', 'GET /api/content/c1']);
  assert.deepEqual(server.calls[0].body, {});
  assert.equal(seen[0].posts[0].state, 'scheduled');
  const s = flow.state();
  assert.equal(s.done, 'Queued again on YouTube.');
  assert.equal(s.error, '');
  assert.equal(s.busy, false);
  assert.equal(s.focus, 'opener');
  assert.deepEqual({ ...s.opener }, { kind: 'tryAgain', key: 'youtube' });
});

test('a double press sends one request; so does a press of another button while one is on its way', async () => {
  const { server, flow } = setup([row(), row({ id: 'p2', platform: 'instagram' })]);
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const first = flow.press(act('tryAgain'));
  const second = flow.press(act('tryAgain'));
  const other = flow.press(act('tryAgain', { postId: 'p2', key: 'instagram' }));
  const exported = flow.press({ kind: 'export' });
  assert.equal(flow.state().busy, true);
  release();
  await Promise.all([first, second, other, exported]);
  assert.equal(server.writes().length, 1);
  assert.equal(server.writes()[0].path, '/api/posts/p1/retry');
  assert.equal(flow.state().busy, false);
});

test('a refusal leaves the old state, says the reason in plain words, and Try again sends the same request once more', async () => {
  const { server, seen, flow } = setup([row()]);
  server.control.refuse = { message: 'The approval for this post was revoked or replaced', hint: 'Approve the current version and publish it.' };
  await flow.press(act('tryAgain'));
  let s = flow.state();
  assert.equal(s.error, 'The approval for this post was revoked or replaced. Approve the current version and publish it.');
  assert.equal(s.done, '');
  assert.equal(s.busy, false);
  assert.ok(s.failed);
  assert.equal(server.posts[0].state, 'failed', 'nothing changed');
  assert.equal(seen.length, 0, 'no optimistic value and no reload after a refusal');
  server.control.refuse = null;
  await flow.repeat();
  s = flow.state();
  assert.equal(server.writes().length, 2);
  assert.equal(s.error, '');
  assert.equal(s.failed, null);
  assert.equal(seen[0].posts[0].state, 'scheduled');
});

test('item 2: the answer was lost and the request never arrived: the page reads the video first, says it may have gone through, and Try again only on his press', async () => {
  const { server, seen, flow } = setup([row()]);
  server.control.lost = true;
  await flow.press(act('tryAgain'));
  let s = flow.state();
  assert.deepEqual(order(server), ['POST /api/posts/p1/retry', 'GET /api/content/c1'], 'the re-read comes before anything is offered');
  assert.equal(seen[0].posts[0].state, 'failed');
  assert.equal(s.error, afterPost.mayHaveGone);
  assert.equal(afterPost.mayHaveGone, 'It may have gone through. Look at the post below before you try again.');
  assert.deepEqual({ kind: s.failed.kind, key: s.failed.key }, { kind: 'tryAgain', key: 'youtube' }, 'the post still shows the old state: Try again is offered');
  assert.equal(s.stale, false, 'the re-read worked');
  assert.equal(server.writes().length, 1, 'nothing is sent again by itself');
  server.control.lost = false;
  await flow.repeat();
  s = flow.state();
  assert.equal(server.writes().length, 1, 'Try again after a lost answer does not send a post at once: it asks first');
  assert.equal(s.step, 'confirm');
  assert.equal(s.focus, 'confirm', 'Cancel first');
  assert.equal(s.action.kind, 'tryAgain');
  assert.equal(s.action.postId, 'p1');
  await flow.submit({});
  assert.equal(server.writes().length, 2, 'only his answer sends it');
  assert.equal(server.posts[0].state, 'scheduled');
  assert.equal(flow.state().done, 'Queued again on YouTube.');
});

test('review: after a lost answer, a post with the same platform but a different id is not the one he pressed: no Try again', async () => {
  const r = setup([row()], { reload: async () => { r.server.posts[0].id = 'p9'; } });
  r.server.control.lost = true;
  await r.flow.press(act('tryAgain'));
  assert.equal(r.flow.state().error, afterPost.mayHaveGone);
  assert.equal(r.flow.state().failed, null);
  await r.flow.repeat();
  assert.equal(r.server.writes().length, 1);
});

test('review: after a refusal, a Try again whose fresh read offers another post asks first and sends to that post', async () => {
  const { server, flow } = setup([row()]);
  server.control.refuse = { message: 'Wait a moment, then try again.' };
  await flow.press(act('tryAgain'));
  server.control.refuse = null;
  server.posts[0].id = 'p9';
  await flow.repeat();
  assert.equal(flow.state().step, 'confirm', 'a different post: never sent at once');
  assert.equal(server.writes().length, 1);
  await flow.submit({});
  assert.deepEqual(server.writes().map((w) => w.path), ['/api/posts/p1/retry', '/api/posts/p9/retry']);
});

test('review: a question open for p1 and a fresh read with the same button for a NEW post p2: the question closes and nothing is sent', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('postedMyself'));
  flow.typed('url', 'https://example.com/p/demo');
  server.posts[0].id = 'p2'; // the same platform, the same state, the same time: another post
  flow.refresh();
  const s = flow.state();
  assert.equal(s.step, null);
  assert.equal(s.action, null);
  assert.equal(s.error, afterPost.changed);
  await flow.submit({ url: 'https://example.com/p/demo' });
  assert.equal(server.writes().length, 0);
});

test('review: a refusal on p1, then a fresh read that offers p9: Try again asks again for p9 and the write goes to p9, never p1', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('sendAgain'));
  server.control.refuse = { message: 'Wait a moment, then try again.' };
  await flow.submit({});
  assert.ok(flow.state().failed);
  assert.equal(flow.state().action.postId, 'p1', 'the old action is still in the state: it must not be used');
  server.control.refuse = null;
  server.posts[0].id = 'p9';
  await flow.repeat();
  assert.equal(flow.state().action.postId, 'p9');
  assert.equal(server.writes().length, 1);
  await flow.submit({});
  assert.deepEqual(server.writes().map((w) => w.path), ['/api/posts/p1/retry', '/api/posts/p9/retry']);
});

test('review: a read while a request is on its way changes nothing', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('postedMyself'));
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const sending = flow.submit({ url: 'https://example.com/p/demo' });
  assert.equal(flow.state().busy, true);
  const before = flow.state();
  server.posts[0].state = 'published'; // moved on elsewhere meanwhile
  assert.equal(flow.refresh(), before, 'the very same state: the request\'s own answer comes next');
  assert.equal(flow.state().step, 'confirm');
  assert.equal(flow.state().error, '');
  release();
  await sending;
  assert.equal(flow.state().busy, false);
});

test('review: after "done but not readable" the old buttons do nothing until a read works, Try again included', async () => {
  const { server, flow } = setup([row()], { reload: async () => { throw new Error('Failed to fetch'); } });
  await flow.press(act('tryAgain'));
  assert.equal(flow.state().stale, true);
  await flow.press(act('tryAgain'));
  await flow.press({ kind: 'export' });
  await flow.press(act('cancelPost'));
  assert.equal(server.writes().length, 1, 'no second request while the page cannot tell where the post stands');
  flow.refresh();
  assert.equal(flow.state().stale, false);
  await flow.press(act('tryAgain'));
  assert.equal(server.writes().length, 2);
});

test('item 2: offline during "Send it again": the re-read happens, and no second request goes until he answers the question again', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('sendAgain'));
  server.control.lost = true;
  await flow.submit({});
  let s = flow.state();
  assert.deepEqual(order(server), ['POST /api/posts/p1/retry', 'GET /api/content/c1']);
  assert.equal(s.error, afterPost.mayHaveGone);
  assert.equal(s.step, null);
  assert.ok(s.failed);
  server.control.lost = false;
  await flow.repeat();
  s = flow.state();
  assert.equal(s.step, 'confirm', 'Try again opens the question again, Cancel first');
  assert.equal(s.focus, 'confirm');
  assert.equal(s.action.kind, 'sendAgain');
  assert.equal(server.writes().length, 1, 'nothing was sent by Try again itself');
  await flow.submit({});
  assert.equal(server.writes().length, 2, 'only the new answer sends it');
});

test('item 2: the same for Cancel this post, I posted it myself and Not on my account: Try again asks again, with what he typed', async () => {
  for (const [kind, state, extra, input] of [['cancelPost', 'scheduled', { approval_id: 'a0' }, {}], ['notMine', 'needs_reconciliation', { needsManualCheck: true, retryBlocked: true }, {}], ['postedMyself', 'needs_reconciliation', { needsManualCheck: true }, { url: 'https://example.com/p/demo-1' }]]) {
    const { server, flow } = setup([row({ state, ...extra })]);
    await flow.press(act(kind));
    server.control.refuse = { message: 'Wait a moment, then try again.' };
    await flow.submit(input);
    assert.ok(flow.state().failed, kind);
    server.control.refuse = null;
    await flow.repeat();
    const s = flow.state();
    assert.equal(s.step, 'confirm', kind);
    assert.equal(s.action.kind, kind);
    assert.equal(server.writes().length, 1, `${kind}: no second request without a new answer`);
    if (input.url) assert.equal(s.input.url, input.url, 'what he typed comes back');
  }
});

test('item 2: the answer was lost after the server had done it: the re-read shows the post moved on, so there is no Try again', async () => {
  const { server, flow } = setup([row()]);
  server.control.dropAnswer = true;
  await flow.press(act('tryAgain'));
  const s = flow.state();
  assert.equal(server.posts[0].state, 'scheduled');
  assert.equal(s.error, afterPost.mayHaveGone);
  assert.equal(s.failed, null);
  await flow.repeat();
  assert.equal(server.writes().length, 1);
});

test('item 2: a moved time that did arrive shows no Try again either; one that did not arrive keeps it', async () => {
  const sent = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  sent.server.control.dropAnswer = true;
  await sent.flow.press(act('changeTime', { at: '2026-12-10T11:00:00Z' }));
  await sent.flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.equal(sent.flow.state().failed, null);
  const lost = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  lost.server.control.lost = true;
  await lost.flow.press(act('changeTime', { at: '2026-12-10T11:00:00Z' }));
  await lost.flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.ok(lost.flow.state().failed);
  lost.server.control.lost = false;
  await lost.flow.repeat();
  const s = lost.flow.state();
  assert.equal(s.step, 'time');
  assert.deepEqual({ date: s.input.date, time: s.input.time }, { date: '2026-12-08', time: '18:30' }, 'the time he chose is still in the form');
  assert.equal(lost.server.writes().length, 1);
});

test('item 2 and 7: nothing answers at all, not even the re-read: it says so, offers no Try again, and the old buttons stay off until a re-read works', async () => {
  const { server, flow } = setup([row()]);
  server.control.down = true;
  await flow.press(act('tryAgain'));
  let s = flow.state();
  assert.equal(s.error, afterPost.lostNoRefresh);
  assert.equal(s.failed, null);
  assert.equal(s.stale, true);
  await flow.repeat();
  assert.equal(server.writes().length, 1);
  server.control.down = false;
  flow.refresh();
  s = flow.state();
  assert.equal(s.stale, false);
});

test('item 7: done on the server but not readable afterwards: it says so, offers no Try again, and keeps the old buttons off', async () => {
  const { server, flow } = setup([row()], { reload: async () => { throw new Error('Failed to fetch'); } });
  await flow.press(act('tryAgain'));
  const s = flow.state();
  assert.equal(s.error, afterPost.savedNoRefresh);
  assert.equal(s.failed, null);
  assert.equal(s.done, '');
  assert.equal(s.stale, true);
  await flow.repeat();
  assert.equal(server.writes().length, 1);
  flow.refresh();
  assert.equal(flow.state().stale, false);
});

test('item 2: a stored request never stays live: after a refusal and a fresh read in which the post moved on, Try again does nothing', async () => {
  const { server, flow } = setup([row()]);
  server.control.refuse = { message: 'Wait a moment, then try again.' };
  await flow.press(act('tryAgain'));
  assert.ok(flow.state().failed);
  server.control.refuse = null;
  server.posts[0].state = 'scheduled'; // another screen moved it meanwhile
  flow.refresh();
  assert.equal(flow.state().failed, null, 'the page read the video again: that Try again is gone');
  await flow.repeat();
  assert.equal(server.writes().length, 1);
});

test('item 3: what he typed is kept, and a re-read that changes the post closes the form instead of leaving it bound to the old one', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('postedMyself'));
  flow.typed('url', 'https://example.com/p/demo');
  assert.equal(flow.state().input.url, 'https://example.com/p/demo');
  flow.refresh(); // a load while the question is open: same post, so it stays, with his words
  assert.equal(flow.state().step, 'confirm');
  assert.equal(flow.state().input.url, 'https://example.com/p/demo');
  server.posts[0].state = 'published'; // it moved on elsewhere
  flow.refresh();
  assert.equal(flow.state().step, null);
  assert.equal(flow.state().action, null);
  assert.equal(flow.state().error, afterPost.changed);
  await flow.submit({ url: 'https://example.com/p/demo' });
  assert.equal(server.calls.length, 0, 'the closed question cannot be answered');
});

test('item 3: a time form keeps the day and time typed into it', async () => {
  const { flow } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await flow.press(act('changeTime', { at: '2026-12-10T11:00:00Z' }));
  flow.typed('date', '2026-12-11');
  flow.typed('time', '07:15');
  flow.refresh();
  assert.deepEqual({ date: flow.state().input.date, time: flow.state().input.time }, { date: '2026-12-11', time: '07:15' });
  flow.typed('colour', 'red');
  assert.equal(flow.state().input.colour, undefined, 'only the form\'s own fields are kept');
});

test('item 3: the form is rebound to the post as the new read has it', async () => {
  const { server, flow } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await flow.press(act('changeTime', { at: '2026-12-10T11:00:00Z' }));
  server.posts[0].scheduled_at = '2026-12-12T11:00:00Z';
  flow.refresh();
  assert.equal(flow.state().action.at, '2026-12-12T11:00:00Z');
  assert.equal(flow.state().step, 'time');
});

test('item 5: while a question is open, another press changes nothing', async () => {
  const { server, flow } = setup([row({ state: 'scheduled' }), row({ id: 'p2', platform: 'instagram' })]);
  await flow.press(act('cancelPost'));
  const before = flow.state();
  await flow.press(act('tryAgain', { postId: 'p2', key: 'instagram' }));
  await flow.press({ kind: 'export' });
  await flow.press(act('cancelPost', { postId: 'p2', key: 'instagram' }));
  assert.equal(flow.state(), before, 'the very same state: nothing was touched');
  assert.equal(server.calls.length, 0);
});

test('item 6: an odd error cannot leave the flow busy', async () => {
  const { server, flow } = setup([row()]);
  server.control.refuse = null;
  const odd = { get message() { throw new Error('boom'); }, status: 409 };
  const flow2 = createAfterPost({ calls: { ...afterApi(server.api), retryPost: async () => { throw odd; } }, contentId: 'c1', reload: async () => {}, find: freshFinder(server), context: () => ({ tz: TZ, posts: [] }), now: () => NOW });
  await flow2.press(act('tryAgain'));
  assert.equal(flow2.state().busy, false);
  assert.equal(flow2.state().error, afterPost.noAnswer);
  await flow.press(act('tryAgain'));
  assert.equal(flow.state().busy, false);
});

test('Change time: the form opens with the current time and sends nothing; a time in the past is refused before any request', async () => {
  const { server, flow } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await flow.press(act('changeTime', { at: '2026-12-10T11:00:00Z' }));
  let s = flow.state();
  assert.equal(s.step, 'time');
  assert.deepEqual({ date: s.input.date, time: s.input.time }, { date: '2026-12-10', time: '16:30' });
  assert.equal(s.focus, 'field');
  assert.equal(s.field, 'date');
  assert.equal(server.calls.length, 0);
  await flow.submit({ date: '2026-12-07', time: '09:00' });
  s = flow.state();
  assert.equal(s.error, afterPost.time.passed);
  assert.equal(s.field, 'date');
  assert.equal(s.step, 'time', 'the form stays open on the field to fix');
  assert.equal(server.calls.length, 0);
  assert.deepEqual({ date: s.input.date, time: s.input.time }, { date: '2026-12-07', time: '09:00' }, 'what he typed stays');
});

test('Change time: a good time sends date and time, the page reads the post again, and says where it moved', async () => {
  const { server, seen, flow } = setup([row({ state: 'scheduled', scheduled_at: '2026-12-10T11:00:00Z' })]);
  await flow.press(act('changeTime'));
  await flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.deepEqual(order(server), ['POST /api/content/c1/reschedule', 'GET /api/content/c1']);
  assert.deepEqual(server.calls[0].body, { date: '2026-12-08', time: '18:30' });
  assert.equal(seen[0].posts[0].scheduled_at, '2026-12-08T13:00:00.000Z');
  const s = flow.state();
  assert.equal(s.done, 'Moved to Tomorrow 6:30 pm.');
  assert.equal(s.step, null);
  assert.equal(s.focus, 'opener');
});

test('Choose a new time on a missed post is the same request; when no post was moved it says so and does not claim success', async () => {
  const missed = setup([row({ state: 'missed' })]);
  await missed.flow.press(act('chooseTime'));
  await missed.flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.equal(missed.server.posts[0].state, 'scheduled');
  assert.equal(missed.flow.state().done, 'Moved to Tomorrow 6:30 pm.');
  const none = setup([row({ state: 'failed' })]);
  await none.flow.press(act('chooseTime'));
  await none.flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.equal(none.flow.state().done, '');
  assert.equal(none.flow.state().error, afterPost.time.nothingMoved);
  assert.equal(none.flow.state().failed, null);
});

test('Change time: a server refusal is shown and the post stays as it was', async () => {
  const { server, flow } = setup([row({ state: 'scheduled', approval_id: 'a0' })]);
  await flow.press(act('changeTime'));
  await flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.match(flow.state().error, /^The approval behind these posts was revoked or replaced\. Approve the current version/);
  assert.equal(server.posts[0].state, 'scheduled');
  assert.equal(server.posts[0].scheduled_at, '2026-12-07T03:00:00Z');
});

test('Change time: a close video only warns, and the time still goes through', async () => {
  const { server, flow } = setup([row({ state: 'scheduled' })], { deps: { context: () => ({ tz: TZ, posts: [{ content_id: 'other', state: 'scheduled', scheduled_at: '2026-12-08T13:00:00Z', title: 'Another video' }] }) } });
  await flow.press(act('changeTime'));
  await flow.submit({ date: '2026-12-08', time: '18:30' });
  assert.equal(server.writes().length, 1);
  assert.equal(flow.state().done, `Moved to Tomorrow 6:30 pm. ${afterPost.time.nudge}`);
});

test('I posted it myself: a question first (focus on Cancel), no request until he confirms with the link', async () => {
  const { server, seen, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('postedMyself'));
  let s = flow.state();
  assert.equal(s.step, 'confirm');
  assert.equal(s.focus, 'confirm');
  assert.equal(server.calls.length, 0);
  flow.cancel();
  s = flow.state();
  assert.equal(s.step, null);
  assert.equal(s.focus, 'opener');
  assert.deepEqual({ ...s.opener }, { kind: 'postedMyself', key: 'youtube' });
  assert.equal(server.calls.length, 0);
  await flow.press(act('postedMyself'));
  await flow.submit({ url: '   ' });
  assert.equal(flow.state().error, afterPost.postedMyself.need);
  assert.equal(flow.state().field, 'url');
  assert.equal(server.calls.length, 0);
  await flow.submit({ url: 'https://example.com/p/demo-1' });
  assert.deepEqual(order(server), ['POST /api/content/c1/manual-post', 'GET /api/content/c1']);
  assert.deepEqual(server.calls[0].body, { platform: 'youtube', url: 'https://example.com/p/demo-1' });
  assert.equal(seen[0].posts[0].state, 'published');
  assert.equal(flow.state().done, 'Marked as posted on YouTube.');
  assert.equal(flow.state().step, null);
});

test('I posted it myself: a link the server does not accept is shown, and the post is not marked', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await flow.press(act('postedMyself'));
  await flow.submit({ url: 'not a link' });
  assert.equal(flow.state().error, 'That is not a link to a post on this platform');
  assert.equal(server.posts[0].state, 'needs_reconciliation');
});

test('Not on my account: a question first, then the cancel request that says so; Try again after a look is a question too', async () => {
  const { server, flow } = setup([row({ state: 'needs_reconciliation', needsManualCheck: true, retryBlocked: true })]);
  await flow.press(act('notMine'));
  assert.equal(flow.state().step, 'confirm');
  assert.equal(flow.state().focus, 'confirm');
  assert.equal(server.calls.length, 0);
  await flow.submit({});
  assert.deepEqual(server.calls[0], { method: 'POST', path: '/api/posts/p1/cancel', body: { notOnAccount: true } });
  assert.equal(server.posts[0].state, 'cancelled');
  assert.equal(flow.state().done, afterPost.notMine.done);

  const again = setup([row({ state: 'needs_reconciliation', needsManualCheck: true })]);
  await again.flow.press(act('sendAgain'));
  assert.equal(again.flow.state().step, 'confirm');
  assert.equal(again.server.calls.length, 0);
  await again.flow.submit({});
  assert.deepEqual(again.server.calls[0], { method: 'POST', path: '/api/posts/p1/retry', body: {} });
});

test('Cancel this post: a question first, then the cancel request; the video itself is not touched', async () => {
  const { server, seen, flow } = setup([row({ state: 'scheduled' })]);
  await flow.press(act('cancelPost'));
  assert.equal(flow.state().step, 'confirm');
  assert.equal(server.calls.length, 0);
  await flow.submit({});
  assert.deepEqual(order(server), ['POST /api/posts/p1/cancel', 'GET /api/content/c1']);
  assert.deepEqual(server.calls[0].body, {});
  assert.equal(seen[0].posts[0].state, 'cancelled');
  assert.equal(flow.state().done, afterPost.cancelPost.done);
  assert.ok(server.calls.every((c) => !/\/api\/content\/c1\/(cancel|reject|publish|approve)/.test(c.path)));
});

test('Export: one request; the page keeps the folder name only, never the path, and says nothing was posted', async () => {
  const { server, flow } = setup([row()]);
  await flow.press({ kind: 'export' });
  assert.deepEqual(order(server), ['POST /api/content/c1/export', 'GET /api/content/c1']);
  const s = flow.state();
  assert.equal(s.folder, '2026-12-07_demo_v2');
  assert.equal(s.done, afterPost.export.done);
  assert.match(s.done, /Nothing was posted/);
  assert.doesNotMatch(JSON.stringify(s), /synthetic|files\/exports|D:/);
});

test('a refusal never shows a file path, even if the server put one in its words', async () => {
  const { server, flow } = setup([row()]);
  server.control.refuse = { message: 'ENOENT: no such file, copyfile \'D:\\synthetic\\data\\video.mp4\'' };
  await flow.press({ kind: 'export' });
  assert.equal(flow.state().error, 'ENOENT: no such file, copyfile a file');
});

test('the phone: a button the server limits there sends nothing and says Only on the laptop; the others work', async () => {
  const { server, flow } = setup([row()], { deps: { phone: () => true, limited: ['tryAgain', 'sendAgain'] } });
  await flow.press(act('tryAgain'));
  assert.equal(server.calls.length, 0);
  assert.equal(flow.state().error, afterPost.laptopOnly);
  assert.equal(afterPost.laptopOnly, 'Only on the laptop');
  assert.equal(flow.state().failed, null);
  await flow.press({ kind: 'export' });
  assert.equal(server.writes().length, 1);
  const laptop = setup([row()], { deps: { phone: () => false, limited: ['tryAgain'] } });
  await laptop.flow.press(act('tryAgain'));
  assert.equal(laptop.server.writes().length, 1);
});

test('what the server really limits on a phone today: no button here is limited', async () => {
  const { server, flow } = setup([row()], { deps: { phone: () => true } });
  await flow.press(act('tryAgain'));
  assert.equal(server.writes().length, 1);
});

test('an unknown kind, or one with no post to act on, sends nothing', async () => {
  const { server, flow } = setup([row()]);
  await flow.press({ kind: 'deleteEverything', postId: 'p1', key: 'youtube' });
  await flow.press({ kind: 'tryAgain', key: 'youtube' });
  await flow.press(null);
  await flow.submit({});
  flow.cancel();
  await flow.repeat();
  assert.equal(server.calls.length, 0);
});

test('every state is a new frozen object: an earlier state never changes', async () => {
  const { flow, changes } = setup([row()]);
  const before = flow.state();
  await flow.press(act('tryAgain'));
  assert.equal(before.busy, false);
  assert.equal(before.done, '');
  assert.ok(changes.length >= 2 && changes.every((s) => Object.isFrozen(s) && Object.isFrozen(s.input)));
  assert.ok(changes.some((s) => s.busy === true));
});

test('while one request is on its way the question cannot be cancelled and a second answer is ignored', async () => {
  const { server, flow } = setup([row({ state: 'scheduled' })]);
  await flow.press(act('cancelPost'));
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const first = flow.submit({});
  const second = flow.submit({});
  flow.cancel();
  assert.equal(flow.state().busy, true);
  release();
  await Promise.all([first, second]);
  assert.equal(server.writes().length, 1);
});
