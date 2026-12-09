// Instagram Reel publish: a container Instagram already calls PUBLISHED is never sent to media_publish again, whether
// the search for the Reel finds nothing or fails. The post ends in the manual check (paste the link, or Retry).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, runPublishJob, postRow, jobsOf, captionOf, saveRaw } from './reel-publish-world.js';
import { needsManualCheck, reconcilePost, recordManualPost, retryPost } from '../src/publishing/publisher.js';

const SAVED = Object.freeze({ containerId: 'ctr-old', uploaded: true });
const saved = () => JSON.stringify({ ...SAVED, createdAt: new Date().toISOString() });
const REEL_URL = 'https://www.instagram.com/reel/ABC123xyz/';

/** A post whose earlier try saved a container that Instagram now calls PUBLISHED. */
async function publishedContainer(t, name) {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'PUBLISHED';
  const ctx = await reelPost(name);
  saveRaw(ctx.db, ctx.postId, saved());
  return { ...ctx, platforms };
}

const SEARCHES = Object.freeze({
  'finds nothing': null,
  'fails with a server error': { http: 500 },
  'is refused': { http: 400, body: { error: { message: 'no permission', code: 10 } } },
});

for (const [what, search] of Object.entries(SEARCHES)) {
  test(`PUBLISHED container, the search ${what}: no media_publish, the platform is checked before anything else`, async (t) => {
    const ctx = await publishedContainer(t, 'ig-twice-publish');
    ctx.platforms.search = search;

    const { result, error } = await runPublishJob(ctx);

    assert.deepEqual(ctx.platforms.sent(), [], 'nothing was sent to Instagram');
    assert.equal(error, undefined, error?.message);
    assert.equal(result.reconciling, true, JSON.stringify(result));
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'needs_reconciliation');
    assert.equal(JSON.parse(post.upload_session_json).containerId, 'ctr-old', 'the saved progress is kept');
    assert.match(post.last_error, /already published/i);
    assert.equal(jobsOf(ctx.db, 'publish.reconcile', ctx.postId).length, 1);
    assert.deepEqual(jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued'), [], 'no retry of the publish step is queued');
  });
}

test('PUBLISHED container, the queued check finds nothing: manual check, and his link settles the post', async (t) => {
  const ctx = await publishedContainer(t, 'ig-twice-manual');
  await runPublishJob(ctx);

  const checked = await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

  assert.equal(checked.needsManualCheck, true, JSON.stringify(checked));
  assert.equal(needsManualCheck(postRow(ctx.db, ctx.postId)), true);
  // The page turns an old error into its own advice (a network one says "press Retry"): only the check's words show.
  assert.equal(postRow(ctx.db, ctx.postId).last_error, null);
  assert.deepEqual(ctx.platforms.sent(), []);
  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);
  assert.equal(settled.id, ctx.postId);
  assert.equal(settled.state, 'published');
});

for (const [what, search] of Object.entries(SEARCHES).filter(([, s]) => s)) {
  test(`PUBLISHED container, the queued check's search ${what}: the manual check opens, nothing is sent`, async (t) => {
    const ctx = await publishedContainer(t, 'ig-twice-check-fails');
    ctx.platforms.search = search;
    await runPublishJob(ctx);

    await assert.rejects(reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId }), /recent media lookup failed/);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'needs_reconciliation');
    assert.equal(needsManualCheck(post), true, 'he is not stuck: link or Retry');
    assert.match(post.recovery_hint, /paste its link/);
    assert.equal(post.last_error, null);
    assert.equal(JSON.parse(post.upload_session_json).containerId, 'ctr-old');
    assert.deepEqual(ctx.platforms.sent(), []);
    assert.deepEqual(jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued'), []);
    assert.equal(retryPost(ctx.db, ctx.postId).state, 'scheduled', 'his own Retry is still open');
  });
}

test('a check whose search failed can still settle the post by itself when it runs again', async (t) => {
  const ctx = await publishedContainer(t, 'ig-twice-check-recovers');
  ctx.platforms.search = { http: 500 };
  await runPublishJob(ctx);
  await assert.rejects(reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId }));

  ctx.platforms.search = null;
  ctx.platforms.media = [{ id: 'media-7', caption: captionOf(ctx.db, ctx.postId), timestamp: new Date().toISOString() }];
  const checked = await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

  assert.equal(checked.state, 'published', JSON.stringify(checked));
  assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'media-7');
  assert.deepEqual(ctx.platforms.sent(), []);
});

test('a container Instagram could not process fails with its reason, with no media_publish', async (t) => {
  const ctx = await publishedContainer(t, 'ig-twice-error');
  ctx.platforms.containers['ctr-old'] = 'ERROR';

  const { error } = await runPublishJob(ctx);

  assert.equal(error?.message, 'Instagram could not process the video: ERROR');
  // 9 Dec: "ERROR" alone said nothing; the hint says what to check and that the app tries again.
  assert.match(error?.hint ?? '', /H\.264[\s\S]*tries again|tries again[\s\S]*H\.264/);
  assert.deepEqual(ctx.platforms.sent(), []);
});

test('PUBLISHED container and the Reel is found: it is adopted, with no media_publish', async (t) => {
  const ctx = await publishedContainer(t, 'ig-twice-found');
  ctx.platforms.media = [{ id: 'media-5', caption: captionOf(ctx.db, ctx.postId), timestamp: new Date().toISOString() }];

  const { result } = await runPublishJob(ctx);

  assert.equal(result.state, 'published', JSON.stringify(result));
  assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'media-5');
  assert.deepEqual(ctx.platforms.sent(), []);
});

test('a lost answer on media_publish: the retry does not publish the same container a second time', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.publishFails = 500;
  const ctx = await reelPost('ig-twice-lost-answer');

  const first = await runPublishJob(ctx);
  assert.equal(first.result.retrying, true, JSON.stringify(first.result ?? first.error?.message));
  assert.equal(platforms.count('ig.publish'), 1);

  // Instagram had published it; its recent-media list does not show the Reel yet.
  platforms.containers['ctr-new'] = 'PUBLISHED';
  platforms.publishFails = null;
  const second = await runPublishJob(ctx);

  assert.equal(platforms.count('ig.publish'), 1, 'media_publish is never sent a second time');
  assert.equal(platforms.count('ig.create'), 1);
  assert.equal(second.result.reconciling, true, JSON.stringify(second.result ?? second.error?.message));
  assert.equal(postRow(ctx.db, ctx.postId).state, 'needs_reconciliation');
});
