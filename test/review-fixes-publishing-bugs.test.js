// Four verified publishing bugs — Oct 2026.
// Bug 1 (HIGH)  — cancel does not stop publishing
// Bug 2 (MEDIUM)— Instagram reconcile re-uploads a PUBLISHED container
// Bug 3 (LOW)   — re-approval with a new cover resumes the old upload session
// Bug 8 (LOW)   — export ignores the approved cover

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import {
  createContentItem,
  addVersion,
  approve,
  activeApproval,
  cancelItem,           // new export (Bug 1)
} from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import {
  schedulePublishing,
  publishPost,
  reconcilePost,
  recordManualPost,
  retryPost,
} from '../src/publishing/publisher.js';
import { exportPackage } from '../src/publishing/export.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { chooseCover } from '../src/media/cover-choice.js';

// ── shared helpers ────────────────────────────────────────────────────────────

const COVER_RUN = '20261022T010000Z';

/** Add two fake covers (1A pro, 1B blast) to an existing render so chooseCover() works. */
function setupCovers(db, renderId) {
  const render = db.get('SELECT dir FROM renders WHERE id = ?', renderId);
  const runDir = path.join(render.dir, 'covers', COVER_RUN);
  fs.mkdirSync(runDir, { recursive: true });
  // Any distinct byte content is enough — sha256File just hashes whatever is there.
  fs.writeFileSync(path.join(runDir, 'cover-1A-pro.png'), 'FAKE-COVER-A-BYTES');
  fs.writeFileSync(path.join(runDir, 'cover-1B-blast.png'), 'FAKE-COVER-B-BYTES');
  const manifest = {
    line: 'Test line',
    take: 'take.mp4',
    candidates: [
      { id: '1A', look: 'pro',   file: 'cover-1A-pro.png',   t: 5, issues: [] },
      { id: '1B', look: 'blast', file: 'cover-1B-blast.png', t: 5, issues: [] },
    ],
  };
  fs.writeFileSync(path.join(runDir, 'covers.json'), JSON.stringify(manifest));
  return { renderId, run: COVER_RUN };
}

/** Create a content item that is approved and ready for scheduling. */
async function approvedItem(db, settings) {
  const item = createContentItem(db, { title: 'Test video', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { item, v, renderId };
}

// ── Bug 1: cancel does not stop publishing ────────────────────────────────────

test('Bug1: cancelItem revokes approval, cancels posts and jobs; publishPost is then skipped', async () => {
  const db = freshDb('bug1-cancel-main');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });

  const { item } = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });

  // Verify the setup: post is scheduled, publish job is queued.
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'scheduled');
  const jobsBefore = db.get(
    "SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?",
    postId,
  ).n;
  assert.equal(jobsBefore, 1, 'one publish job must be queued before cancel');

  // Cancel the item (the new function).
  const cancelled = cancelItem(db, item.id);
  assert.equal(cancelled.state, 'cancelled', 'item must become cancelled');

  // Approval must be revoked.
  const appr = db.get(
    "SELECT revoked_at, revoked_reason FROM approvals WHERE content_id = ? AND decision = 'approved'",
    item.id,
  );
  assert.ok(appr.revoked_at, 'approval.revoked_at must be set');
  assert.match(appr.revoked_reason, /cancel/i, 'revoked_reason must mention cancel');

  // Post must be cancelled.
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'cancelled');

  // Queued publish job must be cancelled.
  const jobStatus = db.get(
    "SELECT status FROM jobs WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?",
    postId,
  ).status;
  assert.equal(jobStatus, 'cancelled', 'the publish job must be cancelled');

  // Running publishPost now: the post is 'cancelled' so it cannot be claimed → skipped.
  let uploadCalled = false;
  const result = await publishPost({
    db,
    settings,
    secrets: null,
    postId,
    adapters: { instagram: async () => { uploadCalled = true; return {}; } },
  });
  assert.ok(result.skipped, `expected { skipped: ... }, got ${JSON.stringify(result)}`);
  assert.equal(uploadCalled, false, 'nothing must be sent to the platform after cancel');

  db.close();
});

test('Bug1 defence: publishPost ends a claimed post as cancelled when the item was cancelled in the meantime', async () => {
  const db = freshDb('bug1-cancel-defence');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });

  const { item } = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });

  // Simulate the race: the publisher claimed the post (uploading) just before the user cancelled.
  // cancelItem could not touch a post in 'uploading' state, but it did revoke the approval and set
  // the item to 'cancelled'. We replicate that exact outcome directly:
  const appr = activeApproval(db, item.id);
  db.run("UPDATE approvals SET revoked_at = ? WHERE id = ?", nowIso(), appr.id);
  db.run("UPDATE content_items SET state = 'cancelled', approved_version_id = NULL WHERE id = ?", item.id);
  // The post is intentionally left in 'scheduled' state (cancel did not reach it yet).

  let uploadCalled = false;
  const result = await publishPost({
    db,
    settings,
    secrets: null,
    postId,
    adapters: { instagram: async () => { uploadCalled = true; return {}; } },
  });

  // Defence: publishPost must detect the cancelled item and end the post as cancelled, not upload.
  assert.ok(result.cancelled, `expected { cancelled: true }, got ${JSON.stringify(result)}`);
  assert.equal(uploadCalled, false, 'nothing must be sent to the platform');
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'cancelled');

  db.close();
});

// ── Bug 2: Instagram reconcile re-uploads a PUBLISHED container ───────────────

test('Bug2: reconcilePost leaves a PUBLISHED IG container for manual check, never re-uploads', async (t) => {
  const db = freshDb('bug2-ig-published');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });

  const { item } = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });

  const CONTAINER_ID = 'ig-published-ctr-999';
  // Simulate an upload that created a container and reached Instagram's publish step.
  db.run(
    "UPDATE posts SET state = 'needs_reconciliation', upload_session_json = ? WHERE id = ?",
    JSON.stringify({ containerId: CONTAINER_ID, uploaded: true }),
    postId,
  );
  // The original scheduled job was consumed by the worker before reconciliation was triggered.
  db.run(
    "UPDATE jobs SET status = 'failed' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?",
    postId,
  );

  const secrets = {
    get: async () => null,
    getJson: async (k) =>
      k === 'instagram_tokens'
        ? { access_token: 'fake-ig-token', user_id: '42', expires_at: Date.now() + 3600_000 }
        : null,
  };

  // Fake platform: container reports PUBLISHED, but caption search finds nothing.
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes(CONTAINER_ID)) {
      // instagramContainerStatus
      return Response.json({ status_code: 'PUBLISHED', status: 'Published' });
    }
    if (u.includes('/media?')) {
      // instagramFindRecent: no match
      return Response.json({ data: [] });
    }
    throw new Error(`Unexpected fetch in Bug2 test: ${u}`);
  });

  const result = await reconcilePost({ db, secrets, settings, postId });

  // Must stay in needs_reconciliation with a clear hint — never safeToRetry (which would re-upload).
  assert.equal(
    result.state,
    'needs_reconciliation',
    `expected needs_reconciliation, got ${JSON.stringify(result)}`,
  );
  const post = db.get('SELECT state, upload_session_json, recovery_hint FROM posts WHERE id = ?', postId);
  assert.equal(post.state, 'needs_reconciliation');

  // Session must be KEPT — a cleared session would allow a fresh upload (duplicate Reel).
  const session = JSON.parse(post.upload_session_json);
  assert.equal(session.containerId, CONTAINER_ID, 'upload session must be preserved');

  // A clear hint must explain the situation.
  assert.ok(post.recovery_hint, 'recovery_hint must be set');
  assert.match(post.recovery_hint, /Instagram/i, 'hint must mention Instagram');

  // No new publish.post job must be queued (safeToRetry queues one).
  const newJobs = db.all(
    "SELECT status FROM jobs WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ? AND status = 'queued'",
    postId,
  );
  assert.equal(newJobs.length, 0, 'no new publish job must be queued');

  db.close();
});

// ── Bug 3: re-approval with new cover resumes the old upload session ──────────

test('Bug3: schedulePublishing clears the upload session when the new approval has a different cover', async () => {
  const db = freshDb('bug3-cover-session');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });

  const { item, v } = await approvedItem(db, settings);
  const approval1 = activeApproval(db, item.id);
  assert.equal(approval1.cover_sha256, null, 'no cover chosen at first approval');

  // Schedule IG post; save a fake old session (an IG container for the old cover).
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
  const oldSession = { containerId: 'old-container-for-cover-null', uploaded: false };
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify(oldSession), postId);

  // Put the post in 'failed' so it is not in OPEN_POST_STATES and can be re-scheduled.
  db.run("UPDATE posts SET state = 'failed' WHERE id = ?", postId);

  // Simulate re-approval with a DIFFERENT cover: revoke approval1, insert approval2 with cover_sha256.
  db.run("UPDATE approvals SET revoked_at = ? WHERE id = ?", nowIso(), approval1.id);
  db.run("UPDATE content_items SET approved_version_id = NULL WHERE id = ?", item.id);
  const approval2Id = newId('apr');
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, cover_sha256, decision, reviewer, acknowledged_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', 'owner', '[]', ?)`,
    approval2Id,
    item.id,
    approval1.version_id,
    approval1.render_id,
    approval1.content_hash,
    approval1.video_sha256,
    'new-cover-sha256-different-from-null',
    nowIso(),
  );
  db.run(
    "UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?",
    approval1.version_id,
    item.id,
  );

  // Re-schedule with the new approval: the cover changed → the old container is never resumed.
  schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });

  const post = db.get('SELECT upload_session_json FROM posts WHERE id = ?', postId);
  assert.deepEqual(
    JSON.parse(post.upload_session_json),
    { earlier: oldSession },
    'the old container is not resumed; it is kept only to be checked on Instagram before the new upload',
  );

  db.close();
});

test('Bug3 inverse: schedulePublishing keeps the session when the cover has not changed', async () => {
  const db = freshDb('bug3-cover-unchanged');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });

  const { item, v } = await approvedItem(db, settings);
  const approval1 = activeApproval(db, item.id);

  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
  const oldSession = { containerId: 'resumable-container-456', uploaded: false };
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify(oldSession), postId);
  db.run("UPDATE posts SET state = 'failed' WHERE id = ?", postId);

  // Simulate re-approval with the SAME cover (both null).
  db.run("UPDATE approvals SET revoked_at = ? WHERE id = ?", nowIso(), approval1.id);
  db.run("UPDATE content_items SET approved_version_id = NULL WHERE id = ?", item.id);
  const approval2Id = newId('apr');
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, cover_sha256, decision, reviewer, acknowledged_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', 'owner', '[]', ?)`,
    approval2Id,
    item.id,
    approval1.version_id,
    approval1.render_id,
    approval1.content_hash,
    approval1.video_sha256,
    null,   // same cover_sha256 (null = null)
    nowIso(),
  );
  db.run(
    "UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?",
    approval1.version_id,
    item.id,
  );

  schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });

  const post = db.get('SELECT upload_session_json FROM posts WHERE id = ?', postId);
  const session = JSON.parse(post.upload_session_json);
  assert.equal(
    session.containerId,
    oldSession.containerId,
    'session must be preserved when the cover did not change (so the upload can resume)',
  );

  db.close();
});

// ── Bug 8: export ignores the approved cover ──────────────────────────────────

test('Bug8: exportPackage refuses when the chosen cover was changed after approval', async () => {
  const db = freshDb('bug8-export-cover-mismatch');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });

  const item = createContentItem(db, { title: 'Export cover test', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  setupCovers(db, renderId);

  // Approve with cover 1A chosen.
  chooseCover(db, renderId, { run: COVER_RUN, id: '1A' });
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const appr = activeApproval(db, item.id);
  assert.ok(appr.cover_sha256, 'approval must carry cover 1A sha256');

  // Now switch to cover 1B — different content, different sha256.
  chooseCover(db, renderId, { run: COVER_RUN, id: '1B' });

  // Export must refuse: cover was changed after approval.
  const exportDir = path.join(paths.tmp, `bug8-export-${Date.now()}`);
  await assert.rejects(
    () => exportPackage({ db, settings, contentId: item.id, dir: exportDir }),
    (err) => {
      assert.equal(err.status, 409, 'must be a conflict (409)');
      assert.match(err.message, /cover/i, 'error must mention cover');
      return true;
    },
  );

  db.close();
});

test('Bug8: exportPackage includes coverSha256 in the manifest when the cover matches', async () => {
  const db = freshDb('bug8-export-cover-match');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });

  const item = createContentItem(db, { title: 'Export cover match', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  setupCovers(db, renderId);

  // Approve with cover 1A — and keep it chosen (no change afterwards).
  chooseCover(db, renderId, { run: COVER_RUN, id: '1A' });
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const appr = activeApproval(db, item.id);

  const exportDir = path.join(paths.tmp, `bug8-export-match-${Date.now()}`);
  const { manifest } = await exportPackage({ db, settings, contentId: item.id, dir: exportDir });

  // Manifest must carry coverSha256 = the approval's cover sha.
  assert.equal(
    manifest.coverSha256,
    appr.cover_sha256,
    'manifest.coverSha256 must equal the approval cover sha',
  );
  assert.ok(manifest.coverSha256, 'coverSha256 must not be null when a cover was chosen');

  db.close();
});

test('Bug8: exportPackage succeeds when no cover was chosen at approval (both null)', async () => {
  const db = freshDb('bug8-export-no-cover');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });

  const { item, renderId } = await (async () => {
    const it = createContentItem(db, { title: 'Export no cover', series: 'ai-in-30', pillar: 'tutorial' });
    const ver = addVersion(db, it.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
    const { renderId: rid } = await fakeRenderAndQc(db, it.id, ver.id);
    await approve(db, it.id, { reviewer: 'owner', versionId: ver.id, acknowledged: ['disclosure.ai'] });
    return { item: it, renderId: rid };
  })();

  const appr = activeApproval(db, item.id);
  assert.equal(appr.cover_sha256, null, 'no cover chosen at approval time');

  // No cover is chosen now either — export must succeed.
  const exportDir = path.join(paths.tmp, `bug8-export-nocover-${Date.now()}`);
  const { manifest } = await exportPackage({ db, settings, contentId: item.id, dir: exportDir });
  assert.equal(manifest.coverSha256, null, 'manifest.coverSha256 is null when no cover was chosen');

  db.close();
});

// ── Review follow-ups: the ways out of the Bug 2 manual check, and what cancel cannot take back ─────────────────

/** An Instagram post reconciled into the manual check: the container says PUBLISHED, the Reel is not found. */
async function reelNotFound(t, name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
  const { item } = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = ? WHERE id = ?", JSON.stringify({ containerId: 'ctr-777', uploaded: true }), postId);
  db.run("UPDATE jobs SET status = 'failed' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?", postId);
  const secrets = { get: async () => null, getJson: async (k) => (k === 'instagram_tokens' ? { access_token: 'tok', user_id: '42', expires_at: Date.now() + 3600_000 } : null) };
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes('ctr-777')) return Response.json({ status_code: 'PUBLISHED', status: 'Published' });
    if (u.includes('/media?')) return Response.json({ data: [] });
    throw new Error(`Unexpected fetch: ${u}`);
  });
  await reconcilePost({ db, secrets, settings, postId });
  return { db, settings, item, postId };
}

test('Bug2 way out: his Reel link settles that same post as published', async (t) => {
  const { db, settings, item, postId } = await reelNotFound(t, 'bug2-way-out-link');
  const post = recordManualPost(db, item.id, { platform: 'instagram', url: 'https://www.instagram.com/reel/ABC123xyz/' }, settings);
  assert.equal(post.id, postId, 'the stuck post itself is settled, no second post');
  assert.equal(post.state, 'published');
  assert.match(post.remote_url, /ABC123xyz/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND platform = 'instagram'", item.id).n, 1);
});

test('Bug2 way out: Retry on the manual-check post uploads afresh; an ordinary reconciling post still refuses', async (t) => {
  const { db, postId } = await reelNotFound(t, 'bug2-way-out-retry');
  const retried = retryPost(db, postId);
  assert.equal(retried.state, 'scheduled');
  assert.equal(retried.upload_session_json, null, 'a new container, never the one Instagram calls published');
  assert.ok(db.get("SELECT id FROM jobs WHERE type = 'publish.post' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", postId));
  // A post the reconciler is still working on (no manual-check flag) cannot be retried.
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = ? WHERE id = ?", JSON.stringify({ containerId: 'ctr-888' }), postId);
  assert.throws(() => retryPost(db, postId), /being reconciled/);
});

test('Bug1 follow-up: cancel leaves a post a platform already has, and says where it is', async () => {
  const db = freshDb('bug1-already-out');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected', account_name: 'Simulated channel' });
  const { item } = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run("UPDATE posts SET state = 'processing_remote', remote_id = 'yt1', remote_url = 'https://www.youtube.com/shorts/yt1' WHERE id = ?", postId);
  const cancelled = cancelItem(db, item.id);
  assert.equal(cancelled.state, 'cancelled');
  assert.deepEqual(cancelled.alreadyOnPlatforms.map((p) => [p.platform, p.state, p.url]), [['youtube', 'processing_remote', 'https://www.youtube.com/shorts/yt1']]);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'processing_remote', 'the app never pretends it took the video back');
});
