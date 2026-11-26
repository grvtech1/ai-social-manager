// One video, one post per platform: nothing is sent while another post of that video is on the platform or may be, at
// the publish job and at Retry. These tests never contact Instagram or Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, failedTry, runPublishJob, postRow, jobsOf, saveRaw } from './reel-publish-world.js';
import { fakeRenderAndQc } from './helpers.js';
import { cancelPost, publishPost, reconcilePost, recordManualPost, retryPost, schedulePublishing } from '../src/publishing/publisher.js';
import { addVersion, approve, contentDetail, getVersion } from '../src/content/store.js';
import { plainError } from '../public/js/plain-errors.js';

const REEL_URL = 'https://www.instagram.com/reel/ABC123xyz/';
const ONE_REEL = ['ig.create', 'ig.upload', 'ig.publish'];
const FLAGGED = JSON.stringify({ containerId: 'ctr-old', uploaded: true, needsManualCheck: true });
const BLOCKING = ['published', 'uploaded_private', 'uploaded_unlisted', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploading'];
const NOT_BLOCKING = ['cancelled', 'failed', 'missed', 'held_for_review', 'scheduled'];

const itemState = (ctx) => ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state;
const queuedFor = (ctx, postId) => jobsOf(ctx.db, 'publish.post', postId).filter((j) => j.status === 'queued');

/** Another post of the same video, in `state`, on `platform` (another version's row). */
function otherPost(ctx, state, { platform = 'instagram', id = `post_other_${state}_${platform}`, session = null } = {}) {
  const own = postRow(ctx.db, ctx.postId);
  ctx.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, upload_session_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'apr_other', ?, 'publish', ?, ?, ?)`, id, ctx.item.id, platform, `ver_other_${id}`, state, session, own.created_at, own.updated_at);
  return id;
}

/** A try of version 1 failed, he edited, approved version 2 and scheduled it: postId is the old post, newId the new one. */
async function twoVersions(t, name, { at = null } = {}) {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'PUBLISHED';
  const ctx = await reelPost(name);
  failedTry(ctx.db, ctx.postId, { containerId: 'ctr-old', uploaded: true });
  const old = getVersion(ctx.db, postRow(ctx.db, ctx.postId).version_id);
  const next = addVersion(ctx.db, ctx.item.id, old.package, { createdBy: 'owner' });
  await fakeRenderAndQc(ctx.db, ctx.item.id, next.id);
  await approve(ctx.db, ctx.item.id, { reviewer: 'owner', versionId: next.id, acknowledged: ['disclosure.ai'] });
  const [newId] = schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: ['instagram'], at });
  return { ...ctx, platforms, newId };
}

/** "Check platform" on the old failed post: it waits for his check. */
const checkOld = (ctx) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
const runNew = (ctx) => runPublishJob({ ...ctx, postId: ctx.newId });
const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();

test('the earlier version recorded with "I posted it myself": the scheduled newer version is not sent', async (t) => {
  const ctx = await twoVersions(t, 'one-recorded', { at: inAnHour() });
  await checkOld(ctx);
  recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);

  const outcome = await runNew(ctx);

  assert.equal(outcome.result?.refused, true, outcome.error?.message ?? JSON.stringify(outcome.result));
  assert.deepEqual(ctx.platforms.sent(), []);
  const post = postRow(ctx.db, ctx.newId);
  assert.equal(post.state, 'failed');
  assert.match(post.last_error, /^Instagram: another post of this video is already there, so nothing was sent\.$/);
  assert.match(post.recovery_hint, /Press Cancel on this post in Publishing → Posts \(new pages: "Open publishing tools"\)/);
  assert.equal(itemState(ctx), 'approved', 'nothing is on its way, and the new version is not published');
  assert.deepEqual(queuedFor(ctx, ctx.newId), []);
  assert.throws(() => retryPost(ctx.db, ctx.newId), /another post of this video is already there/);
  assert.equal(postRow(ctx.db, ctx.newId).state, 'failed');
  assert.equal(cancelPost(ctx.db, ctx.newId).state, 'cancelled', 'he can close it');
});

test('the earlier version still in the manual check: the queued newer version is not sent, and says what to do', async (t) => {
  const ctx = await twoVersions(t, 'one-waiting', { at: inAnHour() });
  await checkOld(ctx);
  const calls = ctx.platforms.calls.length;

  const outcome = await runNew(ctx);

  assert.equal(outcome.result?.refused, true, outcome.error?.message ?? JSON.stringify(outcome.result));
  assert.equal(ctx.platforms.calls.length, calls, 'no platform call at all');
  const post = postRow(ctx.db, ctx.newId);
  assert.equal(post.state, 'failed');
  assert.match(post.last_error, /another post of this video waits for your check, so nothing was sent/);
  assert.match(post.recovery_hint, /"I posted it myself" \(old page: "Record manual post"\)/);
  assert.match(post.recovery_hint, /"Not on my account"/);
  assert.equal(postRow(ctx.db, ctx.postId).state, 'needs_reconciliation', 'the waiting post is not touched');
  assert.equal(itemState(ctx), 'approved');
});

test('Retry of the newer version is refused while the earlier one waits, and sends once it is closed', async (t) => {
  const ctx = await twoVersions(t, 'one-retry', { at: inAnHour() });
  await checkOld(ctx);
  await runNew(ctx);
  assert.throws(() => retryPost(ctx.db, ctx.newId), (err) => /waits for your check/.test(err.message) && /"Not on my account"/.test(err.hint));
  assert.deepEqual([postRow(ctx.db, ctx.newId).state, queuedFor(ctx, ctx.newId).length], ['failed', 0]);

  cancelPost(ctx.db, ctx.postId, { notOnAccount: true });
  retryPost(ctx.db, ctx.newId);
  const outcome = await runNew(ctx);

  assert.equal(outcome.result?.state, 'published', outcome.error?.message ?? JSON.stringify(outcome.result));
  assert.deepEqual(ctx.platforms.sent(), ONE_REEL);
});

/** Both versions with a publish job waiting: the old one queued again by a check that found nothing. */
async function twoJobs(t, name) {
  const ctx = await twoVersions(t, name, { at: inAnHour() });
  ctx.db.run("UPDATE posts SET state = 'scheduled', upload_session_json = NULL WHERE id = ?", ctx.postId);
  ctx.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at) SELECT 'job_old', type, json_object('postId', ?), 'queued', priority, 0, max_attempts, run_after, created_at, updated_at FROM jobs WHERE type = 'publish.post' AND status = 'queued' LIMIT 1", ctx.postId);
  return ctx;
}
const only = (ctx, postId) => ctx.db.run("UPDATE jobs SET priority = CASE WHEN json_extract(payload_json, '$.postId') = ? THEN 100 ELSE 0 END WHERE status = 'queued'", postId);

test('two jobs for two versions, one after the other: one Reel, and the second job says why it sent nothing', async (t) => {
  const ctx = await twoJobs(t, 'one-two-jobs');
  only(ctx, ctx.newId);
  assert.equal((await runNew(ctx)).result?.state, 'published');
  only(ctx, ctx.postId);

  const second = await runPublishJob(ctx);

  assert.equal(second.result?.refused, true, second.error?.message ?? JSON.stringify(second.result));
  assert.deepEqual(ctx.platforms.sent(), ONE_REEL);
  assert.match(postRow(ctx.db, ctx.postId).last_error, /already there, so nothing was sent/);
  assert.equal(postRow(ctx.db, ctx.newId).state, 'published');
  assert.equal(itemState(ctx), 'published');
});

test('two jobs, the replaced version first: it fails with nothing sent and does not block the approved one', async (t) => {
  const ctx = await twoJobs(t, 'one-two-jobs-old-first');
  only(ctx, ctx.postId);
  assert.match((await runPublishJob(ctx)).error?.message ?? '', /revoked or replaced/);
  only(ctx, ctx.newId);

  assert.equal((await runNew(ctx)).result?.state, 'published');
  assert.deepEqual(ctx.platforms.sent(), ONE_REEL);
});

for (const state of BLOCKING) {
  test(`another ${state} post blocks the publish job before any platform call`, async (t) => {
    const platforms = fakePlatforms(t);
    const ctx = await reelPost(`one-block-${state}`);
    const other = otherPost(ctx, state);
    const before = postRow(ctx.db, other);

    const outcome = await runPublishJob(ctx);

    assert.equal(outcome.result?.refused, true, outcome.error?.message ?? JSON.stringify(outcome.result));
    assert.deepEqual(platforms.calls, []);
    const post = postRow(ctx.db, ctx.postId);
    assert.deepEqual([post.state, post.attempts], ['failed', 0]);
    assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM publish_attempts WHERE post_id = ?', ctx.postId).n, 0, 'it never reached a platform');
    assert.equal(plainError(post.last_error)?.code, 'other_post', post.last_error);
    assert.deepEqual(postRow(ctx.db, other), before);
  });

  test(`another ${state} post blocks Retry, which changes nothing`, async () => {
    const ctx = await reelPost(`one-retry-block-${state}`);
    failedTry(ctx.db, ctx.postId, {});
    otherPost(ctx, state);
    const before = postRow(ctx.db, ctx.postId);
    assert.throws(() => retryPost(ctx.db, ctx.postId), (err) => /another post of this video/.test(err.message) && /Publishing → Posts|"I posted it myself"/.test(err.hint));
    assert.deepEqual(postRow(ctx.db, ctx.postId), before);
    assert.deepEqual(queuedFor(ctx, ctx.postId), []);
  });
}

for (const state of NOT_BLOCKING) {
  test(`another ${state} post does not block the publish job or Retry`, async (t) => {
    const platforms = fakePlatforms(t);
    const ctx = await reelPost(`one-free-${state}`);
    otherPost(ctx, state);
    assert.equal((await runPublishJob(ctx)).result?.state, 'published');
    assert.deepEqual(platforms.sent(), ONE_REEL);

    ctx.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", ctx.postId);
    assert.equal(retryPost(ctx.db, ctx.postId).state, 'scheduled');
  });
}

test('a live post on another platform does not block', async (t) => {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost('one-other-platform');
  for (const platform of ['youtube', 'facebook']) otherPost(ctx, 'published', { platform });
  assert.equal((await runPublishJob(ctx)).result?.state, 'published');
  assert.deepEqual(platforms.sent(), ONE_REEL);
});

test('a post recorded while this one is being checked stops it just before the upload', async (t) => {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost('one-last-moment');

  const running = publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
  assert.equal(postRow(ctx.db, ctx.postId).state, 'uploading', 'claimed, still verifying');
  otherPost(ctx, 'published');
  const result = await running;

  assert.equal(result.refused, true, JSON.stringify(result));
  assert.deepEqual(platforms.sent(), []);
  assert.equal(postRow(ctx.db, ctx.postId).state, 'failed');
  assert.equal(ctx.db.get('SELECT outcome FROM publish_attempts WHERE post_id = ?', ctx.postId).outcome, 'held');
});

test('a refused post leaves the video scheduled while another platform still is', async () => {
  const ctx = await reelPost('one-still-scheduled');
  otherPost(ctx, 'published');
  otherPost(ctx, 'scheduled', { platform: 'facebook' });
  ctx.db.run("UPDATE content_items SET state = 'scheduled' WHERE id = ?", ctx.item.id);
  await runPublishJob(ctx);
  assert.equal(itemState(ctx), 'scheduled');
});

/** The post waits in the manual check with its approval still current. */
async function waitingCurrent(name) {
  const ctx = await reelPost(name);
  saveRaw(ctx.db, ctx.postId, FLAGGED);
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'failed'");
  return ctx;
}

test('a waiting post beside a live one: Retry is not offered, "Not on my account" is, and both say so', async () => {
  const ctx = await waitingCurrent('one-waiting-beside-live');
  otherPost(ctx, 'published');

  const shown = contentDetail(ctx.db, ctx.item.id).posts.find((p) => p.id === ctx.postId);
  assert.deepEqual([shown.needsManualCheck, shown.retryBlocked], [true, true]);
  assert.match(shown.recovery_hint, /Another post of this video is on Instagram or may be/);
  assert.match(shown.recovery_hint, /"I posted it myself".*"Not on my account"/);
  assert.doesNotMatch(shown.recovery_hint, /Retry|publish/);
  assert.throws(() => retryPost(ctx.db, ctx.postId), (err) => /another post of this video is already there/.test(err.message) && /"Not on my account"/.test(err.hint));
  assert.equal(postRow(ctx.db, ctx.postId).upload_session_json, FLAGGED);
  assert.equal(cancelPost(ctx.db, ctx.postId, { notOnAccount: true }).state, 'cancelled');
});

test('two posts waiting for him: close one, and the other can be retried again', async () => {
  const ctx = await waitingCurrent('one-two-waiting');
  const other = otherPost(ctx, 'needs_reconciliation', { session: FLAGGED });
  assert.throws(() => retryPost(ctx.db, ctx.postId), /waits for your check/);

  cancelPost(ctx.db, other, { notOnAccount: true });

  assert.equal(contentDetail(ctx.db, ctx.item.id).posts.find((p) => p.id === ctx.postId).retryBlocked, false);
  assert.equal(retryPost(ctx.db, ctx.postId).state, 'scheduled');
});
