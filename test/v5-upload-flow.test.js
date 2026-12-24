// UI3 build order item 2 (upload): Check the platform, Cancel this post and I posted it myself (on a failed post and before any post),
// run against the in-memory stand-in for the server. No DOM, no network, no timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAfterPost } from '../public/v5/features/post/after-post.flow.js';
import { afterApi } from '../public/v5/features/post/after-post.api.js';
import { afterPost } from '../public/v5/strings/en.after-post.js';
import { postStates } from '../public/v5/features/post/states.model.js';
import { findAction, manualOffers } from '../public/v5/features/post/after-post.model.js';
import { standIn, TZ, NOW } from './v5-after-post-standin.mjs';

const row = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2', scheduled_at: '2026-12-07T03:00:00Z', ...over });
const act = (kind, over = {}) => ({ kind, postId: 'p1', key: 'youtube', at: '2026-12-07T03:00:00Z', ...over });
const LINK = 'https://youtu.be/abc123';

/** What the page finds again in the video as it is now: the row buttons, and the offers for a platform with no post. */
const finder = (server) => (kind, key) => {
  const entries = postStates({ posts: server.posts, approvals: [{ id: 'a1', revoked_at: null }], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW });
  const own = findAction(entries, kind, key);
  if (own || kind !== 'postedMyself') return own;
  return manualOffers({ itemState: 'approved', approvalId: 'a1', renderId: 'r1', targets: ['instagram', 'youtube', 'facebook'], entries }).find((a) => a.key === key) ?? null;
};

function setup(rows) {
  const server = standIn({ rows });
  const flow = createAfterPost({
    calls: afterApi(server.api), contentId: 'c1', reload: async () => { await server.api('GET', '/api/content/c1'); }, find: finder(server),
    context: () => ({ tz: TZ, posts: [], approvalId: 'a1' }), now: () => NOW, phone: () => false,
  });
  return { server, flow };
}
const order = (server) => server.calls.map((c) => `${c.method} ${c.path}`);

test('Check the platform: one request for the post, then the video is read again; nothing is sent to the platform from here', async () => {
  const { server, flow } = setup([row()]);
  await flow.press(act('checkPlatform'));
  assert.deepEqual(order(server), ['POST /api/posts/p1/reconcile', 'GET /api/content/c1']);
  assert.equal(flow.state().done, 'The app is looking at YouTube. Nothing is sent. What it finds shows on this post when you open this screen again in a minute.');
  assert.equal(flow.state().step, null);
  assert.equal(server.posts[0].state, 'failed', 'checking changes nothing by itself');
  assert.deepEqual(server.calls[0].body, { lookOnly: true }, 'the check asks for a look only');
});

test('Check the platform: a double press sends one request', async () => {
  const { server, flow } = setup([row()]);
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const first = flow.press(act('checkPlatform'));
  await flow.press(act('checkPlatform'));
  release();
  await first;
  assert.equal(order(server).filter((c) => c.includes('/reconcile')).length, 1);
});

test('Check the platform needs a post; a refusal leaves the post and offers the same button once', async () => {
  const { server, flow } = setup([row()]);
  await flow.press({ kind: 'checkPlatform', key: 'youtube' });
  assert.equal(server.calls.length, 0);
  server.control.refuse = { message: 'The app could not start the check', hint: 'Try again in a minute.' };
  await flow.press(act('checkPlatform'));
  assert.match(flow.state().error, /could not start the check/);
  assert.equal(flow.state().failed.kind, 'checkPlatform');
});

test('Cancel this post asks first, sends nothing before the answer, and cancels only that post', async () => {
  const { server, flow } = setup([row({ id: 'p1' }), row({ id: 'p2', platform: 'instagram' })]);
  await flow.press(act('cancelPost'));
  assert.equal(flow.state().step, 'confirm');
  assert.equal(server.calls.length, 0);
  await flow.submit();
  assert.deepEqual(order(server), ['POST /api/posts/p1/cancel', 'GET /api/content/c1']);
  assert.deepEqual(server.posts.map((p) => p.state), ['cancelled', 'failed']);
  assert.equal(flow.state().done, afterPost.cancelPost.done);
});

test('Keep it closes the Cancel question and sends nothing', async () => {
  const { server, flow } = setup([row()]);
  await flow.press(act('cancelPost'));
  flow.cancel();
  assert.equal(flow.state().step, null);
  assert.equal(server.calls.length, 0);
});

test('I posted it myself on a failed post: the link is needed first, then one request with the platform and the link', async () => {
  const { server, flow } = setup([row()]);
  await flow.press(act('postedMyself'));
  await flow.submit({ url: '   ' });
  assert.equal(server.calls.length, 0);
  assert.equal(flow.state().error, afterPost.postedMyself.need);
  await flow.submit({ url: LINK });
  assert.deepEqual(order(server), ['POST /api/content/c1/manual-post', 'GET /api/content/c1']);
  assert.deepEqual(server.calls[0].body, { platform: 'youtube', url: LINK, expectedApprovalId: 'a1' });
  assert.equal(server.posts[0].state, 'published');
});

test('I posted it myself before any post: asks for the link, records it on that platform, and a second press cannot record it twice', async () => {
  const { server, flow } = setup([row()]);
  const offer = finder(server)('postedMyself', 'instagram');
  assert.deepEqual({ ...offer }, { kind: 'postedMyself', postId: null, key: 'instagram', at: null });
  await flow.press(offer);
  assert.equal(flow.state().step, 'confirm');
  assert.equal(server.calls.length, 0);
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  const first = flow.submit({ url: LINK });
  await flow.submit({ url: LINK });
  release();
  await first;
  assert.equal(order(server).filter((c) => c.includes('/manual-post')).length, 1);
  assert.deepEqual(server.calls.find((c) => c.path.endsWith('/manual-post')).body, { platform: 'instagram', url: LINK, expectedApprovalId: 'a1' });
  assert.equal(server.posts.find((p) => p.platform === 'instagram').state, 'published');
  assert.equal(flow.state().done, 'Marked as posted on Instagram.');
  assert.equal(finder(server)('postedMyself', 'instagram'), null, 'once recorded, the offer is gone');
});

test('I posted it myself before any post: the server refusing it (a post is already there) is shown and nothing changes', async () => {
  const { server, flow } = setup([row()]);
  await flow.press(finder(server)('postedMyself', 'instagram'));
  server.posts.push({ id: 'p9', platform: 'instagram', state: 'published', approval_id: 'a1', version_id: 'v2' }); // posted by the app meanwhile
  await flow.submit({ url: LINK });
  assert.match(flow.state().error, /already recorded/);
  assert.equal(server.posts.filter((p) => p.platform === 'instagram').length, 1);
});

test('a question about a post that is gone is closed when the offer is no longer there', async () => {
  const { server, flow } = setup([row()]);
  await flow.press(finder(server)('postedMyself', 'instagram'));
  server.posts.push({ id: 'p9', platform: 'instagram', state: 'published', approval_id: 'a1', version_id: 'v2' });
  flow.refresh();
  assert.equal(flow.state().step, null);
  assert.equal(flow.state().error, afterPost.changed);
});

test('a hand-posted link and an export carry the approval the page showed', async () => {
  const { server, flow } = setup([row()]);
  await flow.press({ kind: 'export' });
  assert.deepEqual(server.calls.find((c) => c.path.endsWith('/export')).body, { expectedApprovalId: 'a1' });
  assert.equal(server.calls.find((c) => c.method === 'POST').body.expectedApprovalId, 'a1');
});
