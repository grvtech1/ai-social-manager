// A platform check left over from an earlier try never publishes, clears or overrides a post he has since retried,
// scheduled again, cancelled or recorded by hand; the checks that recover a post after a crash still work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, runPublishJob, failedTry, postRow, jobsOf, saveRaw } from './reel-publish-world.js';
import { cancelPost, recordManualPost, reconcilePost, reschedule, retryPost, schedulePublishing } from '../src/publishing/publisher.js';
import { createWorker } from '../src/jobs/worker.js';
import { claimNext, enqueue, fail, recoverExpiredLeases } from '../src/jobs/queue.js';

const REEL_URL = 'https://www.instagram.com/reel/ABC123xyz/';
const HOURS = (n) => new Date(Date.now() + n * 3600_000);
const checkNow = (ctx) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
const queued = (ctx, type) => jobsOf(ctx.db, type, ctx.postId).filter((j) => j.status === 'queued');
const statusOf = (ctx, id) => ctx.db.get('SELECT status FROM jobs WHERE id = ?', id).status;
const quiet = { info() {}, warn() {}, error() {}, child() { return quiet; } };

/** Run the queued check as the worker does: a failure puts it back in the queue to be tried again. */
async function runCheckJob(ctx) {
  const job = claimNext(ctx.db, 'test-worker', 60_000, HOURS(2));
  assert.equal(job?.type, 'publish.reconcile');
  try {
    await checkNow(ctx);
    ctx.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
  } catch (err) {
    fail(ctx.db, job.id, err, { retryable: Boolean(err.retryable) });
  }
}

test('Retry, a failed new upload, then a time tomorrow: the leftover check does not publish it now', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'PUBLISHED';
  platforms.search = { http: 500 };
  const ctx = await reelPost('leftover-story');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'ctr-old', uploaded: true }));
  await runPublishJob(ctx); // published but not found
  await runCheckJob(ctx); // the search fails: the manual check opens and the check waits for its next try
  assert.equal(queued(ctx, 'publish.reconcile').length, 1, 'the set-up leaves a check waiting');

  retryPost(ctx.db, ctx.postId);
  platforms.search = null;
  platforms.createFails = 400;
  assert.ok((await runPublishJob(ctx)).error, 'the new upload fails');
  const tomorrow = HOURS(24).toISOString();
  schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: ['instagram'], at: tomorrow });

  assert.deepEqual(queued(ctx, 'publish.reconcile'), [], 'no check is left to run');
  await checkNow(ctx); // and one that runs all the same changes nothing
  const post = postRow(ctx.db, ctx.postId);
  assert.equal(post.state, 'scheduled');
  assert.equal(post.scheduled_at, tomorrow);
  assert.deepEqual(queued(ctx, 'publish.post').map((j) => j.run_after), [tomorrow], 'only the job for tomorrow');
});

/** A queued, a paused and a running check for the post, and one for another post. */
function checks(ctx) {
  const add = (postId, extra = {}) => enqueue(ctx.db, { type: 'publish.reconcile', payload: { postId }, ...extra }).id;
  const running = add(ctx.postId, { priority: 100 });
  assert.equal(claimNext(ctx.db, 'test-worker', 60_000, HOURS(1)).id, running);
  const paused = add(ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", paused);
  return { mine: [running, paused, add(ctx.postId, { runAfter: HOURS(1).toISOString() })], other: add('post_other') };
}

const DECISIONS = [
  ['Retry', 'failed', (ctx) => retryPost(ctx.db, ctx.postId)],
  ['scheduling it again', 'failed', (ctx) => schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: ['instagram'] })],
  ['a new time', 'missed', (ctx) => reschedule(ctx.db, ctx.settings, ctx.item.id, HOURS(5).toISOString())],
  ['Cancel', 'failed', (ctx) => cancelPost(ctx.db, ctx.postId)],
  ['his own link', 'needs_reconciliation', (ctx) => recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings)],
];

for (const [what, state, decide] of DECISIONS) {
  test(`${what} stops every check of that post, waiting or running, and no other post's`, async (t) => {
    fakePlatforms(t);
    const ctx = await reelPost('leftover-stop');
    failedTry(ctx.db, ctx.postId, { containerId: 'ctr-old', needsManualCheck: state === 'needs_reconciliation' });
    ctx.db.run('UPDATE posts SET state = ? WHERE id = ?', state, ctx.postId);
    const { mine, other } = checks(ctx);

    decide(ctx);

    assert.deepEqual(mine.map((id) => statusOf(ctx, id)), ['cancelled', 'cancelled', 'cancelled']);
    assert.equal(statusOf(ctx, other), 'queued');
  });
}

/** The real worker runs one check; `during` happens while the platform has not answered yet. */
async function decideWhileChecking(ctx, platforms, during) {
  let release;
  let asked;
  const held = new Promise((resolve) => { release = resolve; });
  const reached = new Promise((resolve) => { asked = resolve; });
  platforms.onCall = (route) => { if (route !== 'ig.status') return undefined; asked(); return held; };
  ctx.db.run("UPDATE jobs SET status = 'succeeded' WHERE status = 'queued'");
  const job = enqueue(ctx.db, { type: 'publish.reconcile', payload: { postId: ctx.postId } });
  const worker = createWorker({ db: ctx.db, log: quiet, wait: () => new Promise((r) => setTimeout(r, 5)), handlers: { 'publish.reconcile': () => checkNow(ctx) } });
  worker.start();
  try {
    await reached;
    platforms.onCall = null;
    during();
    release();
    for (let i = 0; i < 500 && worker.liveJobIds().length; i += 1) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(worker.liveJobIds(), [], 'the check ended');
  } finally {
    release();
    await worker.stop();
  }
  return job;
}

test('his link pasted while a check runs stays: the check cannot publish or clear the post any more', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'EXPIRED'; // the check would read "not published" and upload again
  const ctx = await reelPost('leftover-running-link');
  failedTry(ctx.db, ctx.postId, { earlier: { containerId: 'ctr-old' }, needsManualCheck: true });
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", ctx.postId);

  const job = await decideWhileChecking(ctx, platforms, () => recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings));

  assert.equal(postRow(ctx.db, ctx.postId).state, 'published');
  assert.deepEqual(queued(ctx, 'publish.post'), []);
  assert.equal(statusOf(ctx, job.id), 'cancelled');
});

test('Retry pressed while a check of a failed post runs: only his Retry is queued', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'FINISHED'; // the check would queue its own publish
  const ctx = await reelPost('leftover-running-retry');
  failedTry(ctx.db, ctx.postId, { containerId: 'ctr-old', uploaded: true });

  await decideWhileChecking(ctx, platforms, () => retryPost(ctx.db, ctx.postId));

  // (the worker here has no publish step, so the Retry's job is only looked at, whatever became of it)
  assert.deepEqual(jobsOf(ctx.db, 'publish.post', ctx.postId).map((j) => j.idempotency_key).sort(), [`publish:${ctx.postId}:0`, `publish:${ctx.postId}:1:retry`], 'no job of the check');
  assert.equal(postRow(ctx.db, ctx.postId).recovery_hint, null);
});

test('a check leaves a post whose publish job still waits for its time', async (t) => {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost('leftover-waiting');
  const before = postRow(ctx.db, ctx.postId);

  assert.deepEqual(await checkNow(ctx), { state: 'scheduled' });

  assert.deepEqual(postRow(ctx.db, ctx.postId), before);
  assert.equal(queued(ctx, 'publish.post').length, 1);
  assert.deepEqual(platforms.calls, []);
});

test('crash recovery: a scheduled post whose publish job died is still picked up by its check', async (t) => {
  fakePlatforms(t);
  const ctx = await reelPost('leftover-orphan');
  claimNext(ctx.db, 'test-worker', 60_000, HOURS(1)); // the job started, the app stopped before the post was claimed
  const lost = recoverExpiredLeases(ctx.db, HOURS(2));
  assert.equal(lost.needsReconciliation.length, 1);

  assert.equal((await checkNow(ctx)).resumed, true);

  assert.equal(queued(ctx, 'publish.post').length, 1);
});

test('crash recovery: a post left uploading goes through its check as before', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'FINISHED';
  const ctx = await reelPost('leftover-uploading');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'ctr-old', uploaded: true }));
  claimNext(ctx.db, 'test-worker', 60_000, HOURS(1));
  ctx.db.run("UPDATE posts SET state = 'uploading' WHERE id = ?", ctx.postId);
  recoverExpiredLeases(ctx.db, HOURS(2));
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", ctx.postId); // as server.js and scheduler.js do

  assert.equal((await checkNow(ctx)).resumed, true);

  assert.equal(queued(ctx, 'publish.post').length, 1);
});
