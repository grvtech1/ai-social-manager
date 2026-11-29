// Invariant I2 (YouTube early upload path): when uploadEarlyWithPublishAt=true and scheduled_at
// is more than 15 minutes away, the resource sent to YouTube must include status.publishAt so
// YouTube holds the video private until that time.  The post must land in 'scheduled_remote',
// never 'published', and a publish.verify job must be queued at publishAt + 10 min.
//
// This test exercises the real publishYoutube() code path — no adapters override — and verifies
// the contract with the YouTube API surface through a fetch mock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { claimNext } from '../src/jobs/queue.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

/** Build a world with a YouTube post whose scheduled_at is 2 hours ahead and early-upload on. */
async function ytEarlyWorld(name) {
  const db = freshDb(name);
  const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
  const settings = settingsFor(db, {
    publishing: {
      mode: 'publish_approved',
      platforms: ['youtube'],
      youtube: {
        uploadEarlyWithPublishAt: true,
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
  const item = createContentItem(db, { title: 'Early upload', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, {
    platforms: ['youtube'],
    at: scheduledAt,
  });
  return { db, settings, item, postId, scheduledAt };
}

/** Fake secrets that always have a fresh YouTube token. */
const ytSecrets = {
  has: () => false,
  get: async () => null,
  setJson: async () => {},
  getJson: async (k) => k === 'youtube_tokens'
    ? { refresh_token: 'rt-fake', access_token: 'at-fake', expires_at: Date.now() + 3_600_000 }
    : null,
};

// ---------------------------------------------------------------------------
// Core I2 test
// ---------------------------------------------------------------------------

test('I2 YouTube early upload: resource sent to YouTube has status.publishAt, outcome is scheduled_remote', async (t) => {
  const ctx = await ytEarlyWorld('yt-early-i2');
  const job = claimNext(ctx.db, 'sweep-yt-worker', 60_000);
  assert.equal(job?.type, 'publish.post', 'expected a publish.post job to be ready');

  let capturedResource = null;

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';

    // 1. POST: upload initiation — capture resource body, return Location header
    if (method === 'POST' && u.includes('/upload/youtube/v3/videos')) {
      capturedResource = JSON.parse(typeof init.body === 'string' ? init.body : (init.body instanceof Buffer ? init.body.toString() : String(init.body)));
      return new Response('', {
        status: 200,
        headers: { location: 'http://test-yt-upload.example/session-abc' },
      });
    }

    // 2. PUT: queryOffset against the Location URI — signals upload done immediately
    if (method === 'PUT' && u.includes('test-yt-upload.example')) {
      return Response.json({ id: 'yt-early-123' }, { status: 200 });
    }

    // 3. GET: video status — returns private + future publishAt
    if (method === 'GET' && u.includes('/youtube/v3/videos') && u.includes('yt-early-123')) {
      return Response.json({
        items: [{
          id: 'yt-early-123',
          status: {
            privacyStatus: 'private',
            uploadStatus: 'processed',
            publishAt: ctx.scheduledAt,
          },
          processingDetails: { processingStatus: 'succeeded' },
        }],
      });
    }

    throw new Error(`Unexpected fetch in YouTube early upload test: ${method} ${u}`);
  });

  try {
    const result = await publishPost({
      db: ctx.db,
      secrets: ytSecrets,
      settings: ctx.settings,
      postId: ctx.postId,
      job,
      // No adapters — exercises the real publishYoutube path
    });

    // --- I2: publishAt must be in the resource sent to YouTube ---
    assert.ok(capturedResource, 'YouTube upload initiation must have been called');
    assert.equal(
      capturedResource?.status?.publishAt,
      ctx.scheduledAt,
      `resource.status.publishAt must equal post.scheduled_at (${ctx.scheduledAt}); got ${capturedResource?.status?.publishAt}`,
    );
    assert.equal(
      capturedResource?.status?.privacyStatus,
      'private',
      'resource.status.privacyStatus must be private when publishAt is set',
    );

    // --- Outcome: scheduled_remote (held private until publishAt, never published early) ---
    assert.equal(
      result.state,
      'scheduled_remote',
      `expected state=scheduled_remote; got ${result.state}`,
    );

    // --- Post row ---
    const post = ctx.db.get('SELECT * FROM posts WHERE id = ?', ctx.postId);
    assert.equal(post.state, 'scheduled_remote', `post.state must be scheduled_remote; got ${post.state}`);
    assert.equal(post.published_at, null, 'published_at must be null for a scheduled_remote post');
    assert.equal(post.remote_id, 'yt-early-123', 'remote_id must be the YouTube video id');

    // --- publish.verify job must be queued at approximately publishAt + 10 min ---
    const verifyJobs = ctx.db.all(
      "SELECT * FROM jobs WHERE type = 'publish.verify' AND json_extract(payload_json, '$.postId') = ?",
      ctx.postId,
    );
    assert.equal(verifyJobs.length, 1, 'exactly one publish.verify job must be queued');
    const verifyAt = Date.parse(verifyJobs[0].run_after);
    const expectedVerifyAt = Date.parse(ctx.scheduledAt) + 10 * 60_000;
    // Allow ±30 s for timing
    assert.ok(
      Math.abs(verifyAt - expectedVerifyAt) < 30_000,
      `publish.verify run_after must be ~publishAt + 10 min; expected ~${new Date(expectedVerifyAt).toISOString()}, got ${verifyJobs[0].run_after}`,
    );
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// Without early upload: same post should NOT set publishAt (control test)
// ---------------------------------------------------------------------------

test('control: without uploadEarlyWithPublishAt the resource has no publishAt and outcome is not scheduled_remote', async (t) => {
  const db = freshDb('yt-early-control');
  const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
  const settings = settingsFor(db, {
    publishing: {
      mode: 'publish_approved',
      platforms: ['youtube'],
      youtube: {
        uploadEarlyWithPublishAt: false, // early upload OFF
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
    account_id: 'UC_ctrl',
    account_name: 'Control Channel',
  });
  const item = createContentItem(db, { title: 'Early upload control', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  // Schedule with explicit future time — without earlyUpload the job runs at that time
  const [postId] = schedulePublishing(db, settings, item.id, {
    platforms: ['youtube'],
    at: scheduledAt,
  });

  // The job runs at scheduledAt, not now — claim it with the future time so the test can run it
  const job = claimNext(db, 'ctrl-yt-worker', 60_000, new Date(Date.parse(scheduledAt) + 1));
  assert.equal(job?.type, 'publish.post', 'expected a publish.post job');

  let capturedResource = null;

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? 'GET';

    if (method === 'POST' && u.includes('/upload/youtube/v3/videos')) {
      capturedResource = JSON.parse(typeof init.body === 'string' ? init.body : String(init.body));
      return new Response('', {
        status: 200,
        headers: { location: 'http://test-yt-upload.example/session-ctrl' },
      });
    }

    if (method === 'PUT' && u.includes('test-yt-upload.example')) {
      return Response.json({ id: 'yt-ctrl-456' }, { status: 200 });
    }

    if (method === 'GET' && u.includes('/youtube/v3/videos') && u.includes('yt-ctrl-456')) {
      return Response.json({
        items: [{
          id: 'yt-ctrl-456',
          status: { privacyStatus: 'public', uploadStatus: 'processed', publishAt: null },
          processingDetails: { processingStatus: 'succeeded' },
        }],
      });
    }

    throw new Error(`Unexpected fetch in control test: ${method} ${u}`);
  });

  try {
    const result = await publishPost({
      db, secrets: ytSecrets, settings, postId, job,
    });

    assert.ok(capturedResource, 'upload initiation must have been called');
    assert.equal(
      capturedResource?.status?.publishAt,
      undefined,
      'without early upload, resource.status.publishAt must NOT be set',
    );

    // Should be published (not scheduled_remote) since we're at the scheduled time
    assert.equal(result.state, 'published', `expected published; got ${result.state}`);

    const post = db.get('SELECT state FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'published');
  } finally {
    db.close();
  }
});

// ---------------------------------------------------------------------------
// Scope guard: missing upload scope → MissingRequirementError (I6 for scope)
// ---------------------------------------------------------------------------

test('YouTube scope guard: account without upload scope throws MissingRequirementError with reconnect hint', async (t) => {
  const db = freshDb('yt-scope-guard');
  const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
  const settings = settingsFor(db, {
    publishing: {
      mode: 'publish_approved',
      platforms: ['youtube'],
      youtube: { uploadEarlyWithPublishAt: true, categoryId: '28', privacyStatus: 'public', notifySubscribers: false, selfDeclaredMadeForKids: false },
    },
  });
  // Account WITHOUT upload scope
  saveAccount(db, 'youtube', {
    status: 'connected',
    scopes: [YOUTUBE_SCOPES.readonly],
    account_id: 'UC_scope',
    account_name: 'Read-only Channel',
  });
  const item = createContentItem(db, { title: 'Scope guard', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'], at: scheduledAt });
  const job = claimNext(db, 'scope-guard-worker', 60_000);
  assert.equal(job?.type, 'publish.post');

  let fetchCalled = false;
  t.mock.method(globalThis, 'fetch', async () => { fetchCalled = true; return Response.json({}); });

  try {
    const { MissingRequirementError } = await import('../src/core/errors.js');
    const err = await publishPost({ db, secrets: ytSecrets, settings, postId, job }).catch((e) => e);

    assert.ok(err instanceof MissingRequirementError, `expected MissingRequirementError; got ${err}`);
    assert.ok(err.hint?.includes('Reconnect YouTube'), `hint must tell to reconnect; got: ${err.hint}`);
    assert.equal(fetchCalled, false, 'no network call must be made when scope is missing');

    const post = db.get('SELECT state, recovery_hint FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'failed');
    assert.ok(post.recovery_hint?.includes('Reconnect YouTube'), `recovery_hint must include reconnect; got: ${post.recovery_hint}`);
  } finally {
    db.close();
  }
});
