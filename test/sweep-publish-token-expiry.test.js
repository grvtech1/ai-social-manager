// Invariant I6: an expired/revoked platform token ends the post as 'failed' with a reconnect
// hint and is NEVER retried automatically (retryable=false → no follow-up publish job).
// All three video-post platforms are exercised through the adapters parameter so the platform
// network layer is bypassed and only the publishPost state-machine is under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reelPost, postRow, jobsOf, secrets } from './reel-publish-world.js';
import { publishPost } from '../src/publishing/publisher.js';
import { MissingRequirementError } from '../src/core/errors.js';
import { claimNext, complete } from '../src/jobs/queue.js';

// --- helpers ----------------------------------------------------------------

/** Claim the next job from db, assert it is a publish.post job, and return it. */
function claimPublishJob(db) {
  const job = claimNext(db, 'sweep-token-worker', 60_000);
  assert.equal(job?.type, 'publish.post', 'expected a publish.post job');
  return job;
}

/** All jobs for this post of type 'publish.post' that are still queued. */
const queuedPublishJobs = (db, postId) =>
  jobsOf(db, 'publish.post', postId).filter((j) => j.status === 'queued');

// --- YouTube ----------------------------------------------------------------

test('publishPost state-machine: non-retryable error from YouTube adapter → post failed, recovery_hint set, NO retry queued', async () => {
  const ctx = await reelPost('token-expiry-youtube', 'youtube');
  const job = claimPublishJob(ctx.db);
  const RECONNECT = 'Reconnect YouTube in Settings → Accounts to allow uploads.';
  try {
    const err = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
      adapters: { youtube: async () => {
        throw new MissingRequirementError('YouTube refresh token expired or revoked', RECONNECT);
      } },
    }).catch((e) => e);

    // publishPost must re-throw the error
    assert.ok(err instanceof MissingRequirementError, `expected MissingRequirementError; got ${err}`);

    // Post must end as 'failed' (not 'scheduled', 'uploading', etc.)
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'failed', `post state must be 'failed'; got '${post.state}'`);

    // The reconnect hint must be saved on the post so the owner can act on it
    assert.ok(
      post.recovery_hint && post.recovery_hint.includes('Reconnect'),
      `recovery_hint must contain reconnect instruction; got: ${post.recovery_hint}`,
    );

    // No retry job must be queued — retryable=false means no auto follow-up
    const queued = queuedPublishJobs(ctx.db, ctx.postId);
    assert.equal(queued.length, 0, `no publish job must be queued after token expiry; found ${queued.length}`);
  } finally {
    ctx.db.close();
  }
});

// --- Instagram Reel ---------------------------------------------------------

test('publishPost state-machine: non-retryable error from Instagram adapter → post failed, recovery_hint set, NO retry queued', async () => {
  const ctx = await reelPost('token-expiry-instagram', 'instagram');
  const job = claimPublishJob(ctx.db);
  const RECONNECT = 'Reconnect Instagram in Publishing → Accounts.';
  try {
    const err = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
      adapters: { instagram: async () => {
        throw new MissingRequirementError('Instagram access token is invalid or expired', RECONNECT);
      } },
    }).catch((e) => e);

    assert.ok(err instanceof MissingRequirementError, `expected MissingRequirementError; got ${err}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'failed', `post state must be 'failed'; got '${post.state}'`);
    assert.ok(
      post.recovery_hint && post.recovery_hint.includes('Reconnect'),
      `recovery_hint must contain reconnect instruction; got: ${post.recovery_hint}`,
    );

    const queued = queuedPublishJobs(ctx.db, ctx.postId);
    assert.equal(queued.length, 0, `no publish job must be queued after token expiry; found ${queued.length}`);
  } finally {
    ctx.db.close();
  }
});

// --- Facebook Reel ----------------------------------------------------------

test('publishPost state-machine: non-retryable error from Facebook adapter → post failed, recovery_hint set, NO retry queued', async () => {
  const ctx = await reelPost('token-expiry-facebook', 'facebook');
  const job = claimPublishJob(ctx.db);
  const RECONNECT = 'Connect the Facebook Page again in Publishing → Facebook.';
  try {
    const err = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
      adapters: { facebook: async () => {
        throw new MissingRequirementError('Facebook refused the Page token (expired or revoked)', RECONNECT);
      } },
    }).catch((e) => e);

    assert.ok(err instanceof MissingRequirementError, `expected MissingRequirementError; got ${err}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'failed', `post state must be 'failed'; got '${post.state}'`);
    assert.ok(
      post.recovery_hint && post.recovery_hint.includes('Facebook'),
      `recovery_hint must contain Facebook reconnect instruction; got: ${post.recovery_hint}`,
    );

    const queued = queuedPublishJobs(ctx.db, ctx.postId);
    assert.equal(queued.length, 0, `no publish job must be queued after token expiry; found ${queued.length}`);
  } finally {
    ctx.db.close();
  }
});

// --- bonus: IntegrationError with retryable=true still retries (control test) ------

test('control: retryable IntegrationError still queues a retry job (non-regression)', async () => {
  const { IntegrationError } = await import('../src/core/errors.js');
  const ctx = await reelPost('token-expiry-control', 'instagram');
  const job = claimPublishJob(ctx.db);
  try {
    await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
      adapters: { instagram: async () => {
        throw new IntegrationError('Instagram is still processing', { retryable: true, details: { stillProcessing: true } });
      } },
    }).catch(() => {});
    complete(ctx.db, job.id, {});

    // A retryable error must queue a follow-up publish job
    const queued = queuedPublishJobs(ctx.db, ctx.postId);
    assert.ok(queued.length > 0, 'retryable error must queue a follow-up publish job');
  } finally {
    ctx.db.close();
  }
});
