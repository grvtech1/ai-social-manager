// Real token-expiry conversion tests (I6).
// These exercise the ACTUAL conversion code in src/publishing/instagram.js,
// facebook.js and youtube.js — not adapters — with faked HTTP responses that
// match what Meta / Google really send:
//
//   Meta OAuthException code 190:
//     {"error":{"message":"Error validating access token: Session has been
//      invalidated...","type":"OAuthException","code":190}}
//
//   Google invalid_grant:
//     {"error":"invalid_grant","error_description":"Token has been expired..."}
//
// The chain under test: HTTP body → graphError / youtubeAccessToken →
//   MissingRequirementError → publishPost catch → post.state = 'failed',
//   recovery_hint = reconnect instruction, no retry job queued.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reelPost, postRow, jobsOf, secrets as worldSecrets } from './reel-publish-world.js';
import { publishPost } from '../src/publishing/publisher.js';
import { MissingRequirementError } from '../src/core/errors.js';
import { claimNext } from '../src/jobs/queue.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing } from '../src/publishing/publisher.js';

// --- helpers ----------------------------------------------------------------

const META_190 = { error: { message: 'Error validating access token: Session has been invalidated because the user changed their password or Facebook has changed the session for security reasons.', type: 'OAuthException', code: 190 } };
const GOOGLE_INVALID_GRANT = { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' };

/** Claim the first queued publish.post job or fail. */
function claimPublishJob(db) {
  const job = claimNext(db, 'real-token-worker', 60_000);
  assert.equal(job?.type, 'publish.post', 'expected a publish.post job');
  return job;
}

/** All still-queued publish.post jobs for this post. */
const queuedPublishJobs = (db, postId) =>
  jobsOf(db, 'publish.post', postId).filter((j) => j.status === 'queued');

// ---------------------------------------------------------------------------
// Instagram: Meta OAuthException code 190 from container creation
// ---------------------------------------------------------------------------
// The local token is fresh (not locally expired). Meta invalidates it remotely
// (e.g. password change). The first API call returns code 190.
// Expected: graphError converts → MissingRequirementError with reconnect hint.
// publishPost: post.state = 'failed', recovery_hint contains 'Reconnect Instagram'.

test('I6 real Instagram: OAuthException code 190 from container creation → post failed with reconnect hint', async (t) => {
  const ctx = await reelPost('real-token-ig', 'instagram');
  // instagram_business_content_publish scope is required by publishInstagram
  saveAccount(ctx.db, 'instagram', {
    status: 'connected',
    scopes: ['instagram_business_content_publish'],
  });
  const job = claimPublishJob(ctx.db);

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Container creation: return Meta 190 error
    if (method === 'POST' && u.includes('graph.instagram.com')) {
      return Response.json(META_190, { status: 400 });
    }
    // No other calls should happen after a 190
    throw new Error(`Unexpected fetch in Instagram 190 test: ${method} ${u}`);
  });

  try {
    const err = await publishPost({
      db: ctx.db, secrets: worldSecrets, settings: ctx.settings,
      postId: ctx.postId, job,
      // No adapters — exercises the real publishInstagram + graphError path
    }).catch((e) => e);

    assert.ok(err instanceof MissingRequirementError,
      `expected MissingRequirementError from code-190 body; got ${err?.constructor?.name}: ${err?.message}`);
    assert.ok(err.message.includes('Instagram access token is invalid or expired'),
      `error message must describe token invalidity; got: ${err.message}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'failed', `post.state must be 'failed'; got '${post.state}'`);
    assert.ok(
      post.recovery_hint && post.recovery_hint.includes('Reconnect Instagram'),
      `recovery_hint must tell to reconnect Instagram; got: ${post.recovery_hint}`,
    );
    assert.equal(queuedPublishJobs(ctx.db, ctx.postId).length, 0, 'no retry job must be queued after code 190');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// Facebook: Meta OAuthException code 190 from Reel upload start
// ---------------------------------------------------------------------------
// The local Page token is present but Meta has invalidated it. The first call
// to video_reels?upload_phase=start returns code 190.

test('I6 real Facebook: OAuthException code 190 from Reel start → post failed with reconnect hint', async (t) => {
  const ctx = await reelPost('real-token-fb', 'facebook');
  // pages_manage_posts scope required by publishFacebook
  saveAccount(ctx.db, 'facebook', {
    status: 'connected',
    account_id: '111',
    scopes: ['pages_manage_posts'],
  });
  const job = claimPublishJob(ctx.db);

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Reel start call: return Meta 190 error
    if (method === 'POST' && u.includes('graph.facebook.com')) {
      return Response.json(META_190, { status: 400 });
    }
    throw new Error(`Unexpected fetch in Facebook 190 test: ${method} ${u}`);
  });

  try {
    const err = await publishPost({
      db: ctx.db, secrets: worldSecrets, settings: ctx.settings,
      postId: ctx.postId, job,
    }).catch((e) => e);

    assert.ok(err instanceof MissingRequirementError,
      `expected MissingRequirementError from code-190 body; got ${err?.constructor?.name}: ${err?.message}`);
    assert.ok(err.message.includes('Facebook refused the Page token'),
      `error message must describe token refusal; got: ${err.message}`);

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'failed', `post.state must be 'failed'; got '${post.state}'`);
    assert.ok(
      post.recovery_hint && post.recovery_hint.includes('Facebook'),
      `recovery_hint must mention Facebook reconnect; got: ${post.recovery_hint}`,
    );
    assert.equal(queuedPublishJobs(ctx.db, ctx.postId).length, 0, 'no retry job must be queued after code 190');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// YouTube: Google token refresh returns invalid_grant
// ---------------------------------------------------------------------------
// The stored access token is about to expire (< 2 min left). youtubeAccessToken
// tries to refresh and gets {"error":"invalid_grant"}.
// Expected: account status set to 'expired', MissingRequirementError thrown,
// post ends 'failed' with reconnect hint.

test('I6 real YouTube: Google refresh returns invalid_grant → account expired, post failed with reconnect hint', async (t) => {
  const db = freshDb('real-token-yt');
  const scheduledAt = new Date(Date.now() + 30_000).toISOString(); // 30 s ahead (run now)
  const settings = settingsFor(db, {
    publishing: {
      mode: 'publish_approved',
      platforms: ['youtube'],
      youtube: {
        uploadEarlyWithPublishAt: false,
        categoryId: '28',
        privacyStatus: 'public',
        notifySubscribers: false,
        selfDeclaredMadeForKids: false,
      },
    },
  });
  saveAccount(db, 'youtube', {
    status: 'connected',
    scopes: [YOUTUBE_SCOPES.upload],
    account_id: 'UC_test',
    account_name: 'Test Channel',
  });
  const item = createContentItem(db, { title: 'YT invalid_grant', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, {
    platforms: ['youtube'],
    at: scheduledAt,
  });

  const job = claimNext(db, 'real-yt-worker', 60_000, new Date(Date.parse(scheduledAt) + 1));
  assert.equal(job?.type, 'publish.post', 'expected publish.post job');

  // Token that expires in 60 s — within the 2-min refresh window
  const expiringSoon = Date.now() + 60_000;
  const ytSecrets = {
    has: () => false,
    get: async (k) => ({ google_client_id: 'test-client-id', google_client_secret: 'test-client-secret' })[k] ?? null,
    setJson: async () => {},
    getJson: async (k) => k === 'youtube_tokens'
      ? { refresh_token: 'rt-fake', access_token: 'at-fake', expires_at: expiringSoon }
      : null,
  };

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';
    // Token refresh endpoint: return invalid_grant
    if (method === 'POST' && u.includes('oauth2.googleapis.com/token')) {
      return Response.json(GOOGLE_INVALID_GRANT, { status: 400 });
    }
    // No upload calls should be made after an invalid_grant
    throw new Error(`Unexpected fetch in YouTube invalid_grant test: ${method} ${u}`);
  });

  try {
    const err = await publishPost({
      db, secrets: ytSecrets, settings, postId, job,
    }).catch((e) => e);

    assert.ok(err instanceof MissingRequirementError,
      `expected MissingRequirementError; got ${err?.constructor?.name}: ${err?.message}`);
    assert.ok(
      err.message.includes('expired') || err.message.includes('YouTube access expired'),
      `error message must describe token expiry; got: ${err.message}`,
    );

    // Account status must be updated to 'expired'
    const { getAccount } = await import('../src/publishing/oauth.js');
    const account = getAccount(db, 'youtube');
    assert.equal(account.status, 'expired',
      `YouTube account status must be 'expired' after invalid_grant; got '${account.status}'`);

    const post = db.get('SELECT state, recovery_hint FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'failed', `post.state must be 'failed'; got '${post.state}'`);
    assert.ok(
      post.recovery_hint && post.recovery_hint.includes('Reconnect YouTube'),
      `recovery_hint must tell to reconnect YouTube; got: ${post.recovery_hint}`,
    );

    const queued = db.all(
      "SELECT * FROM jobs WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ? AND status = 'queued'",
      postId,
    );
    assert.equal(queued.length, 0, 'no retry job must be queued after invalid_grant');
  } finally {
    db.close();
  }
});
