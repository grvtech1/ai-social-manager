// The manual check as the pages get it: which posts wait for him, whether a job is checking one now, his Retry held
// back while it does, and the words naming buttons that exist. These tests never contact Instagram or Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fakePlatforms, secrets, reelPost, runPublishJob, postRow, saveRaw } from './reel-publish-world.js';
import { reconcilePost, recordManualPost, retryPost } from '../src/publishing/publisher.js';
import { contentDetail, reject } from '../src/content/store.js';
import { nextStep } from '../src/content/next-step.js';
import { enqueue, claimNext, complete } from '../src/jobs/queue.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { phoneBlocked } from '../src/web/phone.js';
import { STRINGS } from '../public/v2/strings/en.js';

const FLAGGED = JSON.stringify({ containerId: 'ctr-old', uploaded: true, needsManualCheck: true });

/** A post waiting in the manual check, its own publish job already over. */
async function waiting(name, raw = FLAGGED) {
  const ctx = await reelPost(name);
  saveRaw(ctx.db, ctx.postId, raw);
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation', recovery_hint = 'Open Instagram and look.' WHERE id = ?", ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'failed'");
  return ctx;
}

/** The job of `type` for the post, as the worker holds it while it runs. */
function running(ctx, type) {
  enqueue(ctx.db, { type, payload: { postId: ctx.postId }, priority: 100 });
  const job = claimNext(ctx.db, 'test-worker', 60_000, new Date(Date.now() + 1000));
  assert.equal(job.type, type);
  return job;
}

async function listed(ctx) {
  const router = createRouter();
  registerGrowth(router, { db: ctx.db, secrets, getSettings: () => ctx.settings, port: 0 });
  const match = router.match('GET', '/api/posts');
  const body = await new Promise((resolve, reject) => {
    const res = { writeHead: () => {}, end: (chunk) => resolve(JSON.parse(String(chunk))) };
    Promise.resolve(match.handler({ method: 'GET', url: '/api/posts', headers: {} }, res, match.params)).catch(reject);
  });
  return body.data.find((p) => p.id === ctx.postId);
}

test('the video page and the posts list say a post waits for his check, and never carry the saved progress', async () => {
  for (const [name, raw] of [['flag', FLAGGED], ['unreadable', '{"containerId":']]) {
    const ctx = await waiting(`server-open-${name}`, raw);
    for (const post of [contentDetail(ctx.db, ctx.item.id).posts[0], await listed(ctx)]) {
      assert.equal(post.needsManualCheck, true, name);
      assert.equal(post.checking, false, name);
      assert.equal('upload_session_json' in post, false);
    }
  }
});

test('a post that does not wait for him says so', async () => {
  const ctx = await reelPost('server-plain');
  for (const post of [contentDetail(ctx.db, ctx.item.id).posts[0], await listed(ctx)]) {
    assert.equal(post.needsManualCheck, false);
    assert.equal(post.checking, false);
  }
});

for (const type of ['publish.reconcile', 'publish.post']) {
  test(`while a ${type} job runs for it, the post is "checking" and Retry is held back; afterwards both open again`, async () => {
    const ctx = await waiting(`server-running-${type.replace('.', '-')}`);
    const job = running(ctx, type);

    assert.equal(contentDetail(ctx.db, ctx.item.id).posts[0].checking, true);
    assert.equal((await listed(ctx)).checking, true);
    assert.throws(() => retryPost(ctx.db, ctx.postId), /checking this post right now/);
    assert.equal(postRow(ctx.db, ctx.postId).upload_session_json, FLAGGED, 'nothing was changed');

    complete(ctx.db, job.id);
    assert.equal(contentDetail(ctx.db, ctx.item.id).posts[0].checking, false);
    assert.equal(retryPost(ctx.db, ctx.postId).state, 'scheduled');
  });
}

test('a check that only waits for its next try does not hold Retry back', async () => {
  const ctx = await waiting('server-queued');
  enqueue(ctx.db, { type: 'publish.reconcile', payload: { postId: ctx.postId }, runAfter: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(contentDetail(ctx.db, ctx.item.id).posts[0].checking, false);
  assert.equal(retryPost(ctx.db, ctx.postId).state, 'scheduled');
});

test('both ways out are allowed from the phone, as before', () => {
  assert.equal(phoneBlocked('POST', '/api/posts/post_1/retry'), false);
  assert.equal(phoneBlocked('POST', '/api/content/c_1/manual-post'), false);
});

test('the next step of the video gives the saved words of the manual check, also behind another post', async () => {
  const ctx = await waiting('server-next');
  const detail = contentDetail(ctx.db, ctx.item.id);
  const other = { ...detail.posts[0], id: 'post_other', platform: 'youtube', state: 'scheduled', needsManualCheck: false };
  const next = nextStep({ item: { ...detail.item, state: 'uploading' }, posts: [other, ...detail.posts] });
  assert.deepEqual(next, { who: 'you', text: 'Instagram: Open Instagram and look.', action: 'posts' });
});

const REEL_URL = 'https://www.instagram.com/reel/ABC123xyz/';
const itemState = (ctx) => ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state;

test('his link is accepted from the state the publish-time stop leaves: video uploading, post in the manual check', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'PUBLISHED';
  const ctx = await reelPost('server-link-uploading');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'ctr-old', uploaded: true }));
  await runPublishJob(ctx);
  await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
  assert.equal(itemState(ctx), 'uploading');

  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);

  assert.deepEqual([settled.id, settled.state, itemState(ctx)], [ctx.postId, 'published', 'published']);
});

test('his link settles a manual-check post even after the approval is gone (he rejected the video)', async () => {
  const ctx = await waiting('server-link-rejected');
  // Back in review (another platform's post was held, for example), then rejected: the approval is revoked.
  ctx.db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", ctx.item.id);
  reject(ctx.db, ctx.item.id, { reason: 'wrong take' });
  assert.throws(() => retryPost(ctx.db, ctx.postId), /approval/, 'nothing can be uploaded without an approval');

  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);

  assert.deepEqual([settled.id, settled.state, settled.mode], [ctx.postId, 'published', 'manual']);
  assert.match(settled.remote_url, /ABC123xyz/);
  assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', ctx.item.id).n, 1);
});

test('without an approval nothing else can be recorded: no waiting post, or another platform', async () => {
  const ctx = await waiting('server-link-other');
  ctx.db.run('UPDATE approvals SET revoked_at = ?', new Date().toISOString());
  assert.throws(() => recordManualPost(ctx.db, ctx.item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcdefghijk' }, ctx.settings), /Only approved content/);
  ctx.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", ctx.postId);
  assert.throws(() => recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings), /Only approved content/);
});

// The buttons as each page writes them: the new pages (public/v2) and the old ones (public/js).
const NEW_LINK = STRINGS.videos.acts.tools.manual.replace('…', '');
const OLD = (file) => fs.readFileSync(new URL(`../public/js/views/${file}`, import.meta.url), 'utf8');

function assertNamesRealButtons(hint) {
  assert.equal(NEW_LINK, 'I posted it myself');
  assert.match(OLD('studio.js'), />Record manual post</);
  assert.match(OLD('publishing.js'), />Retry</);
  assert.match(STRINGS.videos.actions.retryUpload, /^Retry/);
  assert.match(hint, /press "I posted it myself" \(old page: "Record manual post"\) and paste its link/);
  assert.match(hint, /press Retry/);
  assert.doesNotMatch(hint, /posted it by hand|Studio →/);
}

test('every manual-check message names buttons that exist: published container, earlier upload, unreadable record', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'PUBLISHED';
  for (const [name, raw] of [['container', { containerId: 'ctr-old', uploaded: true }], ['earlier', { earlier: { containerId: 'ctr-old' } }], ['unreadable', null]]) {
    const ctx = await waiting(`server-words-${name}`, raw ? JSON.stringify(raw) : '{"containerId":');
    await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
    assertNamesRealButtons(postRow(ctx.db, ctx.postId).recovery_hint);
  }
});

test('the message for a YouTube video the app has the id of says where "Check platform" is in both pages', async () => {
  const ctx = await reelPost('server-words-youtube', 'youtube');
  ctx.db.run("UPDATE posts SET state = 'failed', remote_id = 'yt1', upload_session_json = '{' WHERE id = ?", ctx.postId);
  await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
  const hint = postRow(ctx.db, ctx.postId).recovery_hint;
  assert.match(OLD('publishing.js'), />Check platform</);
  assert.equal(STRINGS.videos.destinations.recovery, 'Open publishing tools');
  assert.match(hint, /"Check platform"/);
  assert.match(hint, /"Open publishing tools"/);
});
