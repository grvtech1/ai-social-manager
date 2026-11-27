// Fix: dead Instagram/Facebook containers must not be resumed on retry.
// Bug (21 Nov, GTA reel attempts 6-8): when Instagram reports ERROR/EXPIRED (or Facebook
// reports an error) for a container, publisher.js left upload_session_json with the dead
// containerId. retryPost requeued the same post without clearing the session, so every
// subsequent publish attempt re-polled the same dead container and failed again forever.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, retryPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { IntegrationError } from '../src/core/errors.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { readSession } from '../src/publishing/post-check.js';

// ── shared fixture helpers ─────────────────────────────────────────────────────

async function igFixture(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
  const item = createContentItem(db, { title: 'Dead container test', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
  const job = claimNext(db, 'fixture-worker', 60000);
  assert.equal(job.type, 'publish.post');
  return { db, settings, item, postId, job };
}

async function fbFixture(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
  saveAccount(db, 'facebook', { status: 'connected', scopes: ['pages_manage_posts'] });
  const item = createContentItem(db, { title: 'Dead FB container test', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['facebook'] });
  const job = claimNext(db, 'fixture-worker', 60000);
  assert.equal(job.type, 'publish.post');
  return { db, settings, item, postId, job };
}

// ── tests ──────────────────────────────────────────────────────────────────────

test('Instagram ERROR container: upload_session_json cleared on failure, retry starts fresh', async () => {
  const f = await igFixture('dead-ig-error');
  try {
    // Adapter saves a containerId into the session, then reports ERROR.
    const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async ({ saveSession }) => {
      saveSession({ containerId: 'dead_container_ig_error', uploaded: true });
      throw new IntegrationError('Instagram could not process the video: some error', { details: { containerFailed: true } });
    } } }).catch((err) => err);
    assert.ok(result instanceof IntegrationError, 'publishPost must re-throw the IntegrationError');

    // The dead containerId must NOT survive in the saved session after failure.
    const row = f.db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', f.postId);
    assert.equal(row.state, 'failed');
    const session = readSession(row.upload_session_json);
    assert.ok(!session?.containerId, `dead containerId must be cleared; got session=${JSON.stringify(session)}`);

    // Retry the post: the new publish run must NOT see the dead containerId.
    retryPost(f.db, f.postId);
    const retryJob = claimNext(f.db, 'fixture-worker', 60000);
    assert.ok(retryJob, 'a new publish job must be queued after retryPost');

    let sessionOnRetry;
    const published = await publishPost({ ...f, job: retryJob, secrets: null, adapters: { instagram: async ({ post }) => {
      sessionOnRetry = readSession(post.upload_session_json);
      return { remoteId: 'reel_new_ig', containerId: 'new_container_ig', state: 'published', url: 'https://www.instagram.com/p/NEW_IG/' };
    } } });
    complete(f.db, retryJob.id, published);
    assert.ok(!sessionOnRetry?.containerId, `retry must not resume dead containerId; got session=${JSON.stringify(sessionOnRetry)}`);
    assert.equal(published.state, 'published');
  } finally { f.db.close(); }
});

test('Instagram EXPIRED container: upload_session_json cleared on failure, retry starts fresh', async () => {
  const f = await igFixture('dead-ig-expired');
  try {
    const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async ({ saveSession }) => {
      saveSession({ containerId: 'expired_container_ig', uploaded: true });
      throw new IntegrationError('The Instagram container expired (24 h) before publishing', { details: { containerFailed: true } });
    } } }).catch((err) => err);
    assert.ok(result instanceof IntegrationError, 'publishPost must re-throw the IntegrationError');

    const row = f.db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', f.postId);
    assert.equal(row.state, 'failed');
    assert.ok(!readSession(row.upload_session_json)?.containerId, 'expired containerId must be cleared');

    retryPost(f.db, f.postId);
    const retryJob = claimNext(f.db, 'fixture-worker', 60000);
    assert.ok(retryJob, 'a new publish job must be queued after retryPost');

    let sessionOnRetry;
    const published = await publishPost({ ...f, job: retryJob, secrets: null, adapters: { instagram: async ({ post }) => {
      sessionOnRetry = readSession(post.upload_session_json);
      return { remoteId: 'reel_exp_ig', containerId: 'new_container_exp_ig', state: 'published', url: 'https://www.instagram.com/p/EXP_IG/' };
    } } });
    complete(f.db, retryJob.id, published);
    assert.ok(!sessionOnRetry?.containerId, 'retry must not resume the expired container');
    assert.equal(published.state, 'published');
  } finally { f.db.close(); }
});

test('Facebook container failed: upload_session_json cleared on failure, retry starts fresh', async () => {
  const f = await fbFixture('dead-fb-error');
  try {
    const result = await publishPost({ ...f, secrets: null, adapters: { facebook: async ({ saveSession }) => {
      saveSession({ videoId: 'dead_fb_video_1', uploaded: true, finished: false });
      throw new IntegrationError('Facebook could not take the Reel: processing_error', { details: { containerFailed: true } });
    } } }).catch((err) => err);
    assert.ok(result instanceof IntegrationError, 'publishPost must re-throw the IntegrationError');

    const row = f.db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', f.postId);
    assert.equal(row.state, 'failed');
    // Dead session must be cleared (null → readSession returns {}, no videoId).
    const session = readSession(row.upload_session_json);
    assert.ok(!session?.videoId, `dead Facebook videoId must be cleared; got session=${JSON.stringify(session)}`);

    retryPost(f.db, f.postId);
    const retryJob = claimNext(f.db, 'fixture-worker', 60000);
    assert.ok(retryJob, 'a new publish job must be queued after retryPost');

    let sessionOnRetry;
    const published = await publishPost({ ...f, job: retryJob, secrets: null, adapters: { facebook: async ({ post }) => {
      sessionOnRetry = readSession(post.upload_session_json);
      return { remoteId: 'fb_new_reel', state: 'published', url: 'https://www.facebook.com/reel/fb_new_reel/' };
    } } });
    complete(f.db, retryJob.id, published);
    assert.ok(!sessionOnRetry?.videoId, 'retry must not resume dead Facebook videoId');
    assert.equal(published.state, 'published');
  } finally { f.db.close(); }
});

test('Facebook error AFTER the publish (finish) step was sent: the session is kept, a retry never uploads a second Reel', async () => {
  const f = await fbFixture('dead-fb-after-finish');
  try {
    await publishPost({ ...f, secrets: null, adapters: { facebook: async ({ saveSession }) => {
      saveSession({ videoId: 'fb_video_after_finish', uploaded: true, finishSent: true, finished: true });
      throw new IntegrationError('Facebook could not take the Reel: processing_error', { details: { containerFailed: true } });
    } } }).catch((err) => err);
    const row = f.db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', f.postId);
    assert.equal(row.state, 'failed');
    assert.equal(readSession(row.upload_session_json)?.videoId, 'fb_video_after_finish', 'a Reel whose publish was sent may be live: its session must stay');
  } finally { f.db.close(); }
});

test('stillProcessing (retryable) session is preserved for resume — fix must not break this', async () => {
  const f = await igFixture('still-processing-preserved');
  try {
    const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async ({ saveSession }) => {
      saveSession({ containerId: 'in_progress_container', uploaded: true });
      throw new IntegrationError('Instagram is still processing the video after 10 minutes', { retryable: true, details: { stillProcessing: true } });
    } } });
    complete(f.db, f.job.id, result);
    assert.equal(result.retrying, true, 'must be queued for retry');

    // Session MUST still have the containerId so the auto-retry can resume it.
    const row = f.db.get('SELECT upload_session_json FROM posts WHERE id = ?', f.postId);
    const session = readSession(row.upload_session_json);
    assert.equal(session?.containerId, 'in_progress_container', 'in-progress container must be preserved for the auto-retry');
  } finally { f.db.close(); }
});

test('needsManualCheck retryPost path still clears upload_session_json (unchanged behaviour)', async () => {
  const f = await igFixture('manual-check-unchanged');
  try {
    // The fixture job is running; complete it before we move the post to needs_reconciliation.
    complete(f.db, f.job.id, {});
    // Directly put the post into needs_reconciliation with a manual check session.
    f.db.run(
      "UPDATE posts SET state = 'needs_reconciliation', upload_session_json = ? WHERE id = ?",
      JSON.stringify({ containerId: 'manual_check_container', needsManualCheck: true }),
      f.postId,
    );
    retryPost(f.db, f.postId);
    const row = f.db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', f.postId);
    assert.equal(row.state, 'scheduled');
    assert.equal(row.upload_session_json, null, 'retryPost on needsManualCheck must clear the session');
  } finally { f.db.close(); }
});
