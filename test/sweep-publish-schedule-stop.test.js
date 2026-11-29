// Invariants I2 (never before scheduled time) + I3 (cancel/stop prevents publish):
// Tests for L (schedule changed while job queued) and M (emergency stop / publishing paused).
//
// L: Reschedule. When the owner changes the publish time while a job is queued,
//    the old job must be cancelled and a new job queued for the new time.
//    No post must go out at the old time.
//
// M: Emergency stop. When publishing is paused or emergency-stopped, the job must
//    throw PausedError, the post goes back to 'scheduled', and no network calls
//    are made to any platform.
//
// Also covers F (HTTP 429) for the Facebook Reel path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reelPost, postRow, jobsOf, secrets } from './reel-publish-world.js';
import { publishPost, reschedule, PausedError } from '../src/publishing/publisher.js';
import { claimNext } from '../src/jobs/queue.js';
import { updateOps } from '../src/core/settings.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { IntegrationError } from '../src/core/errors.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';

// ---------------------------------------------------------------------------
// M: Emergency stop — YouTube
// ---------------------------------------------------------------------------
// publishPost checks ops at entry. With emergencyStop=true it throws PausedError
// before any network call. Post goes back to 'scheduled'.

test('M emergency stop: YouTube job throws PausedError, no network calls, post back to scheduled', async (t) => {
  const ctx = await reelPost('stop-yt', 'youtube');
  saveAccount(ctx.db, 'youtube', {
    status: 'connected', scopes: [YOUTUBE_SCOPES.upload], account_id: 'UC_stop',
  });
  const job = claimNext(ctx.db, 'stop-yt-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  // Turn on emergency stop BEFORE the job runs
  updateOps(ctx.db, { emergencyStop: true }, 'test');

  let fetchCalled = false;
  t.mock.method(globalThis, 'fetch', async () => { fetchCalled = true; return Response.json({}); });

  try {
    const err = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
    }).catch((e) => e);

    assert.ok(err instanceof PausedError, `expected PausedError; got ${err?.constructor?.name}: ${err?.message}`);
    assert.ok(err.message.includes('Emergency stop'), `message must mention emergency stop; got: ${err.message}`);

    // No network calls must be made
    assert.equal(fetchCalled, false, 'no network calls must be made when emergency stop is ON');

    // Post must go back to 'scheduled' (not stuck in 'uploading')
    const post = postRow(ctx.db, ctx.postId);
    assert.ok(['scheduled', 'pending'].includes(post.state),
      `post must be back to scheduled after emergency stop; got '${post.state}'`);
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// M: Publishing paused — Instagram Reel
// ---------------------------------------------------------------------------

test('M publishing paused: Instagram job throws PausedError, no platform calls, post back to scheduled', async (t) => {
  const ctx = await reelPost('paused-ig', 'instagram');
  saveAccount(ctx.db, 'instagram', {
    status: 'connected', scopes: ['instagram_business_content_publish'],
  });
  const job = claimNext(ctx.db, 'paused-ig-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  updateOps(ctx.db, { paused: { publishing: true } }, 'test');

  let fetchCalled = false;
  t.mock.method(globalThis, 'fetch', async () => { fetchCalled = true; return Response.json({}); });

  try {
    const err = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
    }).catch((e) => e);

    assert.ok(err instanceof PausedError, `expected PausedError; got ${err?.constructor?.name}: ${err?.message}`);
    assert.equal(fetchCalled, false, 'no network calls when publishing is paused');

    const post = postRow(ctx.db, ctx.postId);
    assert.ok(['scheduled', 'pending'].includes(post.state),
      `post must be back to scheduled; got '${post.state}'`);
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// M: Publishing paused — Facebook Reel
// ---------------------------------------------------------------------------

test('M publishing paused: Facebook Reel job throws PausedError, no platform calls', async (t) => {
  const ctx = await reelPost('paused-fb', 'facebook');
  saveAccount(ctx.db, 'facebook', { status: 'connected', account_id: '111', scopes: ['pages_manage_posts'] });
  const job = claimNext(ctx.db, 'paused-fb-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  updateOps(ctx.db, { paused: { publishing: true } }, 'test');

  let fetchCalled = false;
  t.mock.method(globalThis, 'fetch', async () => { fetchCalled = true; return Response.json({}); });

  try {
    const err = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
    }).catch((e) => e);

    assert.ok(err instanceof PausedError, `expected PausedError; got ${err?.constructor?.name}: ${err?.message}`);
    assert.equal(fetchCalled, false, 'no network calls when publishing is paused');

    const post = postRow(ctx.db, ctx.postId);
    assert.ok(['scheduled', 'pending'].includes(post.state),
      `post must be back to scheduled; got '${post.state}'`);
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// L: Reschedule while job is queued — Instagram Reel
// ---------------------------------------------------------------------------
// When the owner reschedules before the job runs, the queued job must be
// cancelled and a new one queued at the new time (I2: no post at old time).

test('L reschedule while job queued: old job cancelled, new job at new time', async (t) => {
  const ctx = await reelPost('reschedule-ig', 'instagram');
  const newTime = new Date(Date.now() + 24 * 3600_000).toISOString(); // tomorrow

  // Jobs before reschedule
  const before = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
  assert.ok(before.length > 0, 'initial queued job must exist');

  reschedule(ctx.db, ctx.settings, ctx.item.id, newTime);

  // The old job must be cancelled
  const after = jobsOf(ctx.db, 'publish.post', ctx.postId);
  const stillQueued = after.filter((j) => j.status === 'queued');
  const cancelled = after.filter((j) => j.status === 'cancelled');
  assert.ok(cancelled.length > 0, 'old job must be cancelled after reschedule');
  assert.equal(stillQueued.length, 1, 'exactly one new queued job after reschedule');

  // The new job must run at the new time (not the old time)
  const newJob = stillQueued[0];
  assert.ok(
    Math.abs(Date.parse(newJob.run_after) - Date.parse(newTime)) < 5_000,
    `new job run_after must be ~newTime; got ${newJob.run_after}`,
  );

  // Post scheduled_at must be the new time
  const post = postRow(ctx.db, ctx.postId);
  assert.ok(
    Math.abs(Date.parse(post.scheduled_at) - Date.parse(newTime)) < 5_000,
    `post.scheduled_at must be updated; got ${post.scheduled_at}`,
  );
  ctx.db.close();
});

// ---------------------------------------------------------------------------
// L: Reschedule while job is queued — YouTube
// ---------------------------------------------------------------------------

test('L reschedule YouTube: old job cancelled, new job queued at new time', async (t) => {
  const ctx = await reelPost('reschedule-yt', 'youtube');
  const newTime = new Date(Date.now() + 48 * 3600_000).toISOString();

  reschedule(ctx.db, ctx.settings, ctx.item.id, newTime);

  const jobs = jobsOf(ctx.db, 'publish.post', ctx.postId);
  assert.equal(jobs.filter((j) => j.status === 'cancelled').length, 1, 'old job must be cancelled');
  assert.equal(jobs.filter((j) => j.status === 'queued').length, 1, 'one new job must be queued');

  const newJob = jobs.find((j) => j.status === 'queued');
  assert.ok(
    Math.abs(Date.parse(newJob.run_after) - Date.parse(newTime)) < 5_000,
    'new job must run at the new time',
  );
  ctx.db.close();
});

// ---------------------------------------------------------------------------
// F: HTTP 429 during Facebook Reel upload start → retryable, re-queued later
// ---------------------------------------------------------------------------
// Facebook returns a rate limit (codes 4, 17, 32, 613 or is_transient).
// The error is retryable. publishPost queues a follow-up job. (I5)

test('F Facebook Reel 429 during upload start → retryable, follow-up job queued', async (t) => {
  const ctx = await reelPost('fb-429', 'facebook');
  saveAccount(ctx.db, 'facebook', { status: 'connected', account_id: '111', scopes: ['pages_manage_posts'] });
  const job = claimNext(ctx.db, 'fb-429-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    if (method === 'POST' && u.includes('graph.facebook.com')) {
      return Response.json({ error: { code: 32, message: 'Application request limit reached', type: 'OAuthException' } }, { status: 429 });
    }
    throw new Error(`Unexpected fetch in Facebook 429 test: ${method} ${u}`);
  });

  try {
    const result = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
    });

    // publishPost must return { retrying: true } (not throw)
    assert.equal(result.retrying, true, `expected retrying=true; got ${JSON.stringify(result)}`);

    // A follow-up publish.post job must be queued
    const queued = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.ok(queued.length > 0, 'follow-up publish.post must be queued after 429');

    // Post must still be in 'scheduled' (not stuck in 'uploading' or 'failed')
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'scheduled', `post must be scheduled for retry; got '${post.state}'`);
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// F: HTTP 429 during Instagram Reel upload → retryable, follow-up queued
// ---------------------------------------------------------------------------

test('F Instagram Reel 429 during container creation → retryable, follow-up job queued', async (t) => {
  const ctx = await reelPost('ig-429', 'instagram');
  saveAccount(ctx.db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
  const job = claimNext(ctx.db, 'ig-429-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    if (method === 'POST' && u.includes('graph.instagram.com')) {
      // Instagram rate limit: code 32 (application level) is a WAIT_CODE
      return Response.json({ error: { code: 32, message: 'Application request limit reached', type: 'OAuthException' } }, { status: 429 });
    }
    throw new Error(`Unexpected fetch in Instagram 429 test: ${method} ${u}`);
  });

  try {
    const result = await publishPost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job,
    });

    assert.equal(result.retrying, true, `expected retrying=true; got ${JSON.stringify(result)}`);

    const queued = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.ok(queued.length > 0, 'follow-up publish.post must be queued after 429');

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'scheduled', `post must be scheduled for retry; got '${post.state}'`);
  } finally {
    ctx.db.close();
  }
});
