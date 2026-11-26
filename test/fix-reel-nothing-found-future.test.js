// "Check platform" on a post planned for later that finds nothing: it is queued for its own time, never published at
// once. These tests never contact Instagram or Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, failedTry, runPublishJob, postRow } from './reel-publish-world.js';
import { reconcilePost } from '../src/publishing/publisher.js';
import { claimNext } from '../src/jobs/queue.js';

const HOUR = 3600_000;
const queued = (ctx) => ctx.db.all("SELECT * FROM jobs WHERE type = 'publish.post' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", ctx.postId);
const itemState = (ctx) => ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state;
const check = (ctx) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

/** A failed try of a post whose time is `inMs` from now, with the video left `state`. */
async function planned(name, platform, inMs, state = 'uploading') {
  const ctx = await reelPost(name, platform);
  failedTry(ctx.db, ctx.postId, {});
  const at = new Date(Date.now() + inMs).toISOString();
  ctx.db.run('UPDATE posts SET scheduled_at = ?, upload_session_json = NULL WHERE id = ?', at, ctx.postId);
  ctx.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, ctx.item.id);
  return { ...ctx, at };
}

for (const platform of ['instagram', 'facebook']) {
  test(`${platform}: nothing found before its time → queued for that time, not published now`, async (t) => {
    const platforms = fakePlatforms(t);
    const ctx = await planned(`future-${platform}`, platform, 6 * HOUR);

    const result = await check(ctx);
    await check(ctx);

    assert.equal(result.state, 'scheduled');
    assert.deepEqual(queued(ctx).map((j) => j.run_after), [ctx.at], 'one job, at the planned time');
    assert.equal(claimNext(ctx.db, 'test-worker', 60_000, new Date(Date.now() + 60_000)), null, 'nothing runs before then');
    const post = postRow(ctx.db, ctx.postId);
    assert.deepEqual([post.state, post.scheduled_at], ['scheduled', ctx.at]);
    assert.match(post.recovery_hint, /published at its planned time/);
    assert.doesNotMatch(post.recovery_hint, /again now/);
    assert.equal(itemState(ctx), 'scheduled');
    assert.deepEqual(platforms.sent(), []);
  });
}

test('at its planned time the queued job publishes it once', async (t) => {
  const platforms = fakePlatforms(t);
  const ctx = await planned('future-runs', 'instagram', 6 * HOUR);
  await check(ctx);
  ctx.db.run("UPDATE posts SET scheduled_at = ? WHERE id = ?", new Date().toISOString(), ctx.postId);

  const outcome = await runPublishJob(ctx); // claims as a worker a day later would

  assert.equal(outcome.result?.state, 'published', outcome.error?.message);
  assert.deepEqual(platforms.sent(), ['ig.create', 'ig.upload', 'ig.publish']);
});

test('with another platform already live, the video stays published while this one waits', async (t) => {
  fakePlatforms(t);
  const ctx = await planned('future-live', 'instagram', 6 * HOUR, 'published');
  const own = postRow(ctx.db, ctx.postId);
  ctx.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('post_yt', ?, 'youtube', ?, ?, 'published', 'publish', ?, ?)`,
    ctx.item.id, own.version_id, own.approval_id, own.created_at, own.updated_at);
  await check(ctx);
  assert.equal(itemState(ctx), 'published');
  assert.deepEqual(queued(ctx).map((j) => j.run_after), [ctx.at]);
});

test('a time just passed is still published straight away, as the slot would have', async (t) => {
  fakePlatforms(t);
  const ctx = await planned('future-passed', 'instagram', -60_000);
  await check(ctx);
  const [job] = queued(ctx);
  assert.ok(Date.parse(job.run_after) <= Date.now(), job.run_after);
  assert.match(postRow(ctx.db, ctx.postId).recovery_hint, /published again now/);
});

test('a post whose approval was replaced never makes the video read "scheduled"', async (t) => {
  fakePlatforms(t);
  const ctx = await planned('future-replaced', 'instagram', 6 * HOUR, 'approved');
  ctx.db.run("UPDATE posts SET approval_id = 'apr_earlier' WHERE id = ?", ctx.postId);
  await check(ctx);
  assert.equal(itemState(ctx), 'approved');
});
