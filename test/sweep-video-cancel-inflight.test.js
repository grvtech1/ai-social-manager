// Video J in-flight: emergencyStop set while a publish job is mid-call.
//
// Scenario: a Reel upload is in-flight (container/session created, upload not yet started).
// The user triggers emergency stop. shouldAbort() fires before the upload bytes are sent.
// After the publish step returns:
//   - post state = scheduled (pauseable, not stuck, can resume)
//   - remote_id = null (nothing was published — I1)
//   - no publish.verify or publish.reconcile job enqueued
//
// The fakePlatforms mock from reel-publish-world.js intercepts fetch; world.onCall
// sets the emergency stop *during* the container/session creation call, so by the
// time shouldAbort() is next polled (before the upload) it already returns true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reelPost, postRow, jobsOf, secrets, fakePlatforms } from './reel-publish-world.js';
import { publishPost } from '../src/publishing/publisher.js';
import { claimNext } from '../src/jobs/queue.js';
import { updateOps } from '../src/core/settings.js';

// ---------------------------------------------------------------------------
// J IG Reel in-flight
// ---------------------------------------------------------------------------
// ig.create fires → world.onCall sets emergencyStop → instagramPublish checks
// shouldAbort() before uploading → throws publishing_stopped → publishPost
// handles it: state = scheduled, no follow-up jobs.
test('J IG Reel in-flight: container created, emergencyStop → shouldAbort before upload → scheduled, not published, no follow-up jobs', async (t) => {
  const ctx = await reelPost('video-j-ig', 'instagram');
  const world = fakePlatforms(t);

  // Set emergency stop during container creation.
  // instagram.js checks shouldAbort() AFTER onState() saves the container id:
  //   "if (shouldAbort?.()) throw new AppError('publishing_stopped', 'stopped before upload')"
  world.onCall = async (route) => {
    if (route === 'ig.create') {
      updateOps(ctx.db, { emergencyStop: true }, 'test');
    }
  };

  const job = claimNext(ctx.db, 'jig-worker', 60_000);
  assert.ok(job, 'publish.post job must be queued');

  // publishPost re-throws as PausedError when it handles publishing_stopped
  await assert.rejects(
    publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job }),
    (err) => {
      // PausedError (wraps publishing_stopped) or the raw publishing_stopped from instagramPublish
      assert.ok(
        err.paused === true || err.code === 'publishing_stopped',
        `expected PausedError / publishing_stopped, got code=${err.code} message="${err.message}"`,
      );
      return true;
    },
  );

  const p = postRow(ctx.db, ctx.postId);
  assert.equal(p.state, 'scheduled', 'post must be scheduled (not published, not stuck) after cancel (I1+I4)');
  assert.equal(p.remote_id, null, 'nothing published — remote_id must stay null (I1)');

  // The container id must be saved so a resume can skip re-creation
  const session = p.upload_session_json ? JSON.parse(p.upload_session_json) : null;
  assert.ok(session?.containerId, 'containerId must be saved for resumable recovery (I4)');

  // No follow-up jobs must have been enqueued after the cancel
  const verifyJobs = jobsOf(ctx.db, 'publish.verify', ctx.postId);
  const reconcileJobs = jobsOf(ctx.db, 'publish.reconcile', ctx.postId);
  assert.equal(verifyJobs.length, 0, 'no publish.verify job after cancel');
  assert.equal(reconcileJobs.length, 0, 'no publish.reconcile job after cancel');

  ctx.db.close();
});

// ---------------------------------------------------------------------------
// J FB Reel in-flight
// ---------------------------------------------------------------------------
// fb.start fires → world.onCall sets emergencyStop → facebookPublishReel checks
// shouldAbort() before uploading → throws publishing_stopped → publishPost
// handles it: state = scheduled, no follow-up jobs.
test('J FB Reel in-flight: session started (videoId), emergencyStop → shouldAbort before upload → scheduled, not published, no follow-up jobs', async (t) => {
  const ctx = await reelPost('video-j-fb', 'facebook');
  const world = fakePlatforms(t);

  // Set emergency stop during the fb.start request.
  // facebook.js checks shouldAbort() AFTER onState() saves the videoId:
  //   "if (!s.uploaded) { if (shouldAbort?.()) throw stopped('before the upload'); }"
  world.onCall = async (route) => {
    if (route === 'fb.start') {
      updateOps(ctx.db, { emergencyStop: true }, 'test');
    }
  };

  const job = claimNext(ctx.db, 'jfb-worker', 60_000);
  assert.ok(job, 'publish.post job must be queued');

  await assert.rejects(
    publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job }),
    (err) => {
      assert.ok(
        err.paused === true || err.code === 'publishing_stopped',
        `expected PausedError / publishing_stopped, got code=${err.code} message="${err.message}"`,
      );
      return true;
    },
  );

  const p = postRow(ctx.db, ctx.postId);
  assert.equal(p.state, 'scheduled', 'post must be scheduled (not published, not stuck) after cancel (I1+I4)');
  assert.equal(p.remote_id, null, 'nothing published — remote_id must stay null (I1)');

  // The videoId must be saved for resumable recovery
  const session = p.upload_session_json ? JSON.parse(p.upload_session_json) : null;
  assert.ok(session?.videoId, 'videoId must be saved for resumable recovery (I4)');

  // No follow-up jobs
  const verifyJobs = jobsOf(ctx.db, 'publish.verify', ctx.postId);
  const reconcileJobs = jobsOf(ctx.db, 'publish.reconcile', ctx.postId);
  assert.equal(verifyJobs.length, 0, 'no publish.verify job after cancel');
  assert.equal(reconcileJobs.length, 0, 'no publish.reconcile job after cancel');

  ctx.db.close();
});
