// Invariants I1 (never posted twice) + I4 (no stuck state): worker crash / app restart mid-job.
//
// Scenario G: a publish.post job is running when the app crashes (lease expires).
// After restart, recoverExpiredLeases marks the job failed+needsReconciliation.
// reconcilePost then checks the platform and either:
//   - marks the post published (if the upload already landed) → I1 safe
//   - re-queues a fresh publish.post job (if nothing was sent) → I4 safe
//
// Each test simulates the crash by forcing the job's lease_expires_at into the past,
// then calling the two recovery functions directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reelPost, postRow, jobsOf, secrets, captionOf } from './reel-publish-world.js';
import { reconcilePost } from '../src/publishing/publisher.js';
import { claimNext, recoverExpiredLeases } from '../src/jobs/queue.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing } from '../src/publishing/publisher.js';

// --- helpers ----------------------------------------------------------------

/** Simulates a crash: forces the running job's lease to expire, sets partial session on the post. */
function simulateCrash(db, jobId, postId, sessionJson) {
  const past = new Date(Date.now() - 5_000).toISOString();
  db.run("UPDATE jobs SET lease_expires_at = ? WHERE id = ?", past, jobId);
  db.run("UPDATE posts SET state = 'uploading', upload_session_json = ? WHERE id = ?",
    sessionJson, postId);
}

/**
 * Simulates the scheduler loop's post-recovery step (scheduler.js lines 50-53).
 * After recoverExpiredLeases, the scheduler moves each crashed publish.post's post
 * from 'uploading' → 'needs_reconciliation' and enqueues publish.reconcile.
 * Tests call this to put the post in the state reconcilePost expects.
 */
function applySchedulerRecovery(db, needsReconciliation) {
  const now = new Date().toISOString();
  for (const job of needsReconciliation) {
    if (job.type === 'publish.post') {
      db.run(
        "UPDATE posts SET state = 'needs_reconciliation', last_error = 'Interrupted mid-publish', updated_at = ? WHERE id = ? AND state = 'uploading'",
        now, job.payload.postId,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// YouTube G: crash after videoId was saved
// ---------------------------------------------------------------------------
// The upload finished and YouTube returned the video id. The job crashes before
// publishPost could call applyOutcome. After recoverExpiredLeases + reconcilePost:
// - post ends 'published' (the video is already there)
// - no second upload is attempted (I1)
// - no stuck 'uploading' state (I4)

test('G YouTube: crash after videoId saved → reconcile finds video, post published, not sent twice', async (t) => {
  const ctx = await reelPost('crash-yt', 'youtube');
  saveAccount(ctx.db, 'youtube', {
    status: 'connected',
    scopes: [YOUTUBE_SCOPES.upload],
    account_id: 'UC_test',
  });
  const job = claimNext(ctx.db, 'crash-yt-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  // Simulate crash: videoId saved but publishPost never reached applyOutcome
  simulateCrash(ctx.db, job.id, ctx.postId,
    JSON.stringify({ videoId: 'yt-crash-vid-1', uri: 'http://test.example/session' }));

  // Recovery: lease expired → job marked failed, needsReconciliation
  const recovered = recoverExpiredLeases(ctx.db, new Date(), {});
  assert.equal(recovered.needsReconciliation.length, 1, 'one job must be sent to reconciliation');
  assert.equal(recovered.needsReconciliation[0].id, job.id);

  // Simulate the scheduler's post-recovery step (moves 'uploading' → 'needs_reconciliation')
  applySchedulerRecovery(ctx.db, recovered.needsReconciliation);
  const beforeReconcile = postRow(ctx.db, ctx.postId);
  assert.equal(beforeReconcile.state, 'needs_reconciliation', 'post must be needs_reconciliation after scheduler step');

  // YouTube secrets and fetch mock for reconcilePost
  const ytSecrets = {
    has: () => false,
    get: async () => null,
    setJson: async () => {},
    getJson: async (k) => k === 'youtube_tokens'
      ? { refresh_token: 'rt', access_token: 'at-reconcile', expires_at: Date.now() + 3_600_000 }
      : null,
  };

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // YouTube video status check
    if (method === 'GET' && u.includes('/youtube/v3/videos') && u.includes('yt-crash-vid-1')) {
      return Response.json({
        items: [{ id: 'yt-crash-vid-1', status: { privacyStatus: 'public', uploadStatus: 'processed', publishAt: null }, processingDetails: { processingStatus: 'succeeded' } }],
      });
    }
    throw new Error(`Unexpected fetch in YouTube crash recovery test: ${method} ${u}`);
  });

  try {
    const result = await reconcilePost({
      db: ctx.db, secrets: ytSecrets, settings: ctx.settings, postId: ctx.postId,
    });

    // Post must end as published (the video was already on YouTube)
    assert.equal(result.state, 'published', `reconcile must find the video and mark it published; got ${result.state}`);
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'published');
    assert.equal(post.remote_id, 'yt-crash-vid-1');

    // No new publish.post job should be queued (I1: not sending again)
    const queuedPublish = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.equal(queuedPublish.length, 0, 'no new publish.post job after finding the video');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// YouTube G: crash before videoId was saved (upload session URI exists)
// ---------------------------------------------------------------------------
// Upload was initiated (URI saved) but not finished. queryOffset against the URI
// returns 308 (session still open). reconcilePost re-queues a publish.post.

test('G YouTube: crash with upload session URI but no videoId → reconcile re-queues publish', async (t) => {
  const ctx = await reelPost('crash-yt-uri', 'youtube');
  saveAccount(ctx.db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.upload], account_id: 'UC_test' });
  const job = claimNext(ctx.db, 'crash-yt-uri-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  simulateCrash(ctx.db, job.id, ctx.postId,
    JSON.stringify({ uri: 'http://test-upload-resume.example/session-abc', size: 100 }));

  const recovered2 = recoverExpiredLeases(ctx.db, new Date(), {});
  applySchedulerRecovery(ctx.db, recovered2.needsReconciliation);

  const ytSecrets = {
    has: () => false,
    get: async () => null,
    setJson: async () => {},
    getJson: async (k) => k === 'youtube_tokens'
      ? { refresh_token: 'rt', access_token: 'at-resume', expires_at: Date.now() + 3_600_000 }
      : null,
  };

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // queryOffset: session still open, 1 byte done
    if (method === 'PUT' && u.includes('test-upload-resume.example')) {
      return new Response('', { status: 308, headers: { range: 'bytes=0-0' } });
    }
    // YouTube channel search (no title match found, also safe)
    if (method === 'GET' && u.includes('/youtube/v3/playlistItems')) {
      return Response.json({ items: [] });
    }
    if (method === 'GET' && u.includes('/youtube/v3/videos')) {
      return Response.json({ items: [] });
    }
    throw new Error(`Unexpected fetch in YouTube URI crash recovery: ${method} ${u}`);
  });

  try {
    const result = await reconcilePost({
      db: ctx.db, secrets: ytSecrets, settings: ctx.settings, postId: ctx.postId,
    });

    // Session still open → resume (re-queue a publish.post job to continue the upload)
    assert.ok(result.resumed, `reconcile must resume an open upload session; got ${JSON.stringify(result)}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'scheduled', 'post must be back to scheduled for the resume job');
    // Session must be KEPT — it contains the resumable URI needed for the next publish attempt
    const sessionAfter = JSON.parse(post.upload_session_json ?? 'null');
    assert.ok(sessionAfter && sessionAfter.uri, 'upload_session_json must still have the URI for resume');

    // A new publish.post job must be queued (I4: not stuck)
    const queuedPublish = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.ok(queuedPublish.length > 0, 'a new publish.post job must be queued to resume the upload');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// Instagram Reel G: crash after container created and uploaded (FINISHED)
// ---------------------------------------------------------------------------
// Container was created and the video uploaded (FINISHED). The crash happened
// before media_publish. reconcilePost sees FINISHED container → re-queues publish.
// I1 safe: container id guards against a second container creation.

test('G Instagram Reel: crash after container FINISHED → reconcile re-queues for media_publish', async (t) => {
  const ctx = await reelPost('crash-ig', 'instagram');
  saveAccount(ctx.db, 'instagram', {
    status: 'connected',
    scopes: ['instagram_business_content_publish'],
  });
  const job = claimNext(ctx.db, 'crash-ig-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  simulateCrash(ctx.db, job.id, ctx.postId,
    JSON.stringify({ containerId: 'ctr-crash-ig', uploaded: true, createdAt: new Date().toISOString() }));

  applySchedulerRecovery(ctx.db, recoverExpiredLeases(ctx.db, new Date(), {}).needsReconciliation);

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Container status: FINISHED
    if (method === 'GET' && u.includes('graph.instagram.com') && u.includes('ctr-crash-ig')) {
      return Response.json({ id: 'ctr-crash-ig', status_code: 'FINISHED', status: 'FINISHED' });
    }
    throw new Error(`Unexpected fetch in Instagram crash recovery: ${method} ${u}`);
  });

  try {
    const result = await reconcilePost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId,
    });

    // FINISHED container: safe to call media_publish; reconcile re-queues
    assert.ok(result.resumed, `reconcile must re-queue media_publish for FINISHED container; got ${JSON.stringify(result)}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'scheduled', 'post back to scheduled for the resume job');

    // A new publish.post job queued (I4: not stuck)
    const queuedPublish = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.ok(queuedPublish.length > 0, 'a new publish.post job must be queued');

    // Session must NOT be cleared: the containerId is kept so no second container is created (I1)
    // Note: 'resume' sets state/scheduled_at but does not clear upload_session_json
    const session = JSON.parse(postRow(ctx.db, ctx.postId).upload_session_json ?? 'null');
    assert.ok(session && session.containerId === 'ctr-crash-ig', 'containerId must be kept in session for I1');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// Instagram Reel G: crash after container PUBLISHED (Reel already live)
// ---------------------------------------------------------------------------
// Container was already published. reconcilePost finds the Reel via caption search
// and marks the post published. No second media_publish call. (I1)

test('G Instagram Reel: crash after container PUBLISHED → reconcile marks published, no second media_publish', async (t) => {
  const ctx = await reelPost('crash-ig-pub', 'instagram');
  saveAccount(ctx.db, 'instagram', {
    status: 'connected',
    scopes: ['instagram_business_content_publish'],
  });
  const job = claimNext(ctx.db, 'crash-ig-pub-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  simulateCrash(ctx.db, job.id, ctx.postId,
    JSON.stringify({ containerId: 'ctr-published-ig', uploaded: true, createdAt: new Date().toISOString() }));

  applySchedulerRecovery(ctx.db, recoverExpiredLeases(ctx.db, new Date(), {}).needsReconciliation);

  // Get the real caption so the caption-search mock returns a matching post
  const realCaption = captionOf(ctx.db, ctx.postId);

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Container status: PUBLISHED
    if (method === 'GET' && u.includes('graph.instagram.com') && u.includes('ctr-published-ig')) {
      return Response.json({ id: 'ctr-published-ig', status_code: 'PUBLISHED', status: 'PUBLISHED' });
    }
    // Caption search: finds the published reel — use the real caption so instagramFindRecent matches
    if (method === 'GET' && u.includes('graph.instagram.com') && u.includes('/media?')) {
      return Response.json({
        data: [{
          id: 'media-pub-ig-1',
          caption: realCaption,
          permalink: 'https://www.instagram.com/reel/media-pub-ig-1/',
          timestamp: new Date().toISOString(),
        }],
      });
    }
    // Media lookup for the found post
    if (method === 'GET' && u.includes('graph.instagram.com') && u.includes('media-pub-ig-1')) {
      return Response.json({ id: 'media-pub-ig-1', permalink: 'https://www.instagram.com/reel/media-pub-ig-1/' });
    }
    throw new Error(`Unexpected fetch in Instagram published crash recovery: ${method} ${u}`);
  });

  try {
    const result = await reconcilePost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId,
    });

    assert.equal(result.state, 'published',
      `reconcile must find the published reel and mark post published; got ${result.state}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'published');
    assert.equal(post.remote_id, 'media-pub-ig-1');

    // No new publish.post queued (I1: not posting again)
    const queuedPublish = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.equal(queuedPublish.length, 0, 'no second media_publish job must be queued');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// Facebook Reel G: crash after Reel published on Facebook
// ---------------------------------------------------------------------------
// The Reel reached Facebook (finished=true in session). The crash happened before
// applyOutcome. reconcilePost checks facebookReelStatus → published → marks post.

test('G Facebook Reel: crash after Reel published → reconcile marks published, no second upload', async (t) => {
  const ctx = await reelPost('crash-fb', 'facebook');
  saveAccount(ctx.db, 'facebook', {
    status: 'connected',
    account_id: '111',
    scopes: ['pages_manage_posts'],
  });
  const job = claimNext(ctx.db, 'crash-fb-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  simulateCrash(ctx.db, job.id, ctx.postId,
    JSON.stringify({ videoId: '9999', uploaded: true, finishSent: true, finished: true }));

  applySchedulerRecovery(ctx.db, recoverExpiredLeases(ctx.db, new Date(), {}).needsReconciliation);

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Facebook Reel status: published
    if (method === 'GET' && u.includes('graph.facebook.com') && u.includes('9999')) {
      return Response.json({
        status: {
          video_status: 'ready',
          publishing_phase: { status: 'complete', publish_status: 'published' },
        },
        permalink_url: 'https://www.facebook.com/reel/9999/',
      });
    }
    throw new Error(`Unexpected fetch in Facebook crash recovery: ${method} ${u}`);
  });

  try {
    const result = await reconcilePost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId,
    });

    assert.equal(result.state, 'published',
      `reconcile must find published FB Reel and mark post published; got ${result.state}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'published');
    assert.equal(post.remote_id, '9999');

    // No new publish job (I1)
    const queuedPublish = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
    assert.equal(queuedPublish.length, 0, 'no second publish job after finding published reel');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// Facebook Reel G: crash before upload (no session state)
// ---------------------------------------------------------------------------
// Job crashed before anything was sent. reconcilePost: no videoId in session,
// no matching recent Reel found → safeToRetry → new publish.post job queued.

test('G Facebook Reel: crash before upload → reconcile safe-to-retry, re-queues', async (t) => {
  const ctx = await reelPost('crash-fb-fresh', 'facebook');
  saveAccount(ctx.db, 'facebook', { status: 'connected', account_id: '111', scopes: ['pages_manage_posts'] });
  const job = claimNext(ctx.db, 'crash-fb-fresh-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  // Crash before any network call: empty session
  simulateCrash(ctx.db, job.id, ctx.postId, JSON.stringify({}));
  applySchedulerRecovery(ctx.db, recoverExpiredLeases(ctx.db, new Date(), {}).needsReconciliation);

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Recent reels search: nothing found
    if (method === 'GET' && u.includes('graph.facebook.com') && u.includes('video_reels')) {
      return Response.json({ data: [] });
    }
    throw new Error(`Unexpected fetch in FB pre-upload crash recovery: ${method} ${u}`);
  });

  try {
    const result = await reconcilePost({
      db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId,
    });

    // safeToRetry: nothing was sent, so a new publish is safe
    assert.ok(result.resumed || result.state === 'scheduled' || result.safeToRetry,
      `reconcile must decide it is safe to retry; got ${JSON.stringify(result)}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.ok(['scheduled', 'missed'].includes(post.state),
      `post must be rescheduled or missed after safe-to-retry; got '${post.state}'`);

    // I4: no stuck state - either a job is queued or the post is in 'missed' (safe, needs manual action)
    if (post.state === 'scheduled') {
      const queuedPublish = jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => j.status === 'queued');
      assert.ok(queuedPublish.length > 0, 'a new publish.post job must be queued for I4');
    }
  } finally {
    ctx.db.close();
  }
});
