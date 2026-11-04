// Manual FB-version flow: approved-render bypass, review gate in publisher and QC,
// and the /fb-version/ok confirmation route.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';
import { FB_FILE } from '../src/media/fb-version.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';
import { facebookVersionCheck } from '../src/qc/checks.js';
import { phoneBlocked } from '../src/web/phone.js';
import { enqueueFbVersion, markFbVersionOk } from '../src/web/api-fb-version.js';
import { complete, getJob } from '../src/jobs/queue.js';
import { publisherFbReviewHint } from '../src/publishing/publisher.js';

// ── helpers ──────────────────────────────────────────────────────────────────

const LONG_DURATION = REEL_MAX_SECONDS + 30;

const MINIMAL_PACKAGE = {
  scenes: [
    { id: 's1', lines: ['Test line one.'], visual: { type: 'title', headline: 'Test' } },
  ],
  platforms: { instagram: { caption: 'test caption' } },
};

const SCENE_TIMINGS = {
  scenes: [{ sceneId: 's1', start: 0, end: LONG_DURATION }],
};

function insertContent(db, contentId = newId('cnt'), versionId = newId('ver')) {
  const now = nowIso();
  db.run(
    `INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at)
     VALUES (?, 'FB manual test', 's', 'p', 'approved', ?, ?)`,
    contentId, now, now,
  );
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, ?, 'hash1', 'test', ?)`,
    versionId, contentId, JSON.stringify(MINIMAL_PACKAGE), now,
  );
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  return { contentId, versionId };
}

function insertSucceededRender(db, { contentId, versionId, durationS = LONG_DURATION, dir = null, timingsJson = null } = {}) {
  const renderId = newId('rnd');
  const renderDir = dir ?? path.join(paths.data, `render-${renderId}`);
  fs.mkdirSync(renderDir, { recursive: true });
  const videoPath = path.join(renderDir, 'final.mp4');
  fs.writeFileSync(videoPath, `fake-video-${renderId}`);
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha256fake', ?, 'upload', ?, ?, ?)`,
    renderId, contentId, versionId, renderDir, videoPath, durationS,
    timingsJson ?? JSON.stringify(SCENE_TIMINGS), nowIso(), nowIso(),
  );
  return { renderId, renderDir, videoPath };
}

function insertApproval(db, { contentId, versionId, renderId } = {}) {
  const approvalId = newId('apr');
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at)
     VALUES (?, ?, ?, ?, 'hash1', 'sha256fake', 'approved', 'owner', ?)`,
    approvalId, contentId, versionId, renderId, nowIso(),
  );
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', versionId, contentId);
  return approvalId;
}

function fakeSettings(db) {
  // settingsFor returns a full settings object with production, hardware, etc.
  return settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
}

function fakeMakeFbVersion() {
  return async ({ render }) => ({
    file: FB_FILE,
    seconds: 60,
    sceneIds: ['s1'],
    dropped: [],
    droppedPoints: [],
  });
}

// ── fbVersionJob: manual flag on approved render ──────────────────────────────

test('fbVersionJob: manual=true proceeds on an approved render (does not skip)', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertSucceededRender(db, { contentId, versionId });
  insertApproval(db, { contentId, versionId, renderId });

  const result = await fbVersionJob({
    db, settings, renderId,
    manual: true,
    _makeFbVersion: fakeMakeFbVersion(),
  });

  assert.ok(result && result.seconds, `expected a made fbVersion, got: ${JSON.stringify(result)}`);
});

test('fbVersionJob: manual=true stores needsReview, manual, reviewedAt=null in fbVersion', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertSucceededRender(db, { contentId, versionId });
  insertApproval(db, { contentId, versionId, renderId });

  await fbVersionJob({
    db, settings, renderId,
    manual: true,
    _makeFbVersion: fakeMakeFbVersion(),
  });

  const row = db.get('SELECT timings_json FROM renders WHERE id = ?', renderId);
  const timings = JSON.parse(row.timings_json);
  assert.equal(timings.fbVersion.needsReview, true);
  assert.equal(timings.fbVersion.manual, true);
  assert.equal(timings.fbVersion.reviewedAt, null);
});

test('fbVersionJob: manual=true leaves video_path and video_sha256 byte-identical', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId, videoPath } = insertSucceededRender(db, { contentId, versionId });
  insertApproval(db, { contentId, versionId, renderId });

  const beforeContent = fs.readFileSync(videoPath);
  const beforeRow = db.get('SELECT video_path, video_sha256 FROM renders WHERE id = ?', renderId);

  await fbVersionJob({
    db, settings, renderId,
    manual: true,
    _makeFbVersion: fakeMakeFbVersion(),
  });

  const afterContent = fs.readFileSync(videoPath);
  const afterRow = db.get('SELECT video_path, video_sha256 FROM renders WHERE id = ?', renderId);

  assert.deepEqual(afterContent, beforeContent, 'video file bytes must not change');
  assert.equal(afterRow.video_path, beforeRow.video_path, 'video_path must not change');
  assert.equal(afterRow.video_sha256, beforeRow.video_sha256, 'video_sha256 must not change');
});

test('fbVersionJob: manual=true leaves the approval row unchanged', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertSucceededRender(db, { contentId, versionId });
  const approvalId = insertApproval(db, { contentId, versionId, renderId });

  const beforeApproval = db.get('SELECT * FROM approvals WHERE id = ?', approvalId);

  await fbVersionJob({
    db, settings, renderId,
    manual: true,
    _makeFbVersion: fakeMakeFbVersion(),
  });

  const afterApproval = db.get('SELECT * FROM approvals WHERE id = ?', approvalId);
  assert.deepEqual(afterApproval, beforeApproval, 'approval row must be byte-identical after the job');
});

test('fbVersionJob: without manual=true still skips for approved render', async () => {
  const db = freshDb();
  const settings = fakeSettings(db);
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertSucceededRender(db, { contentId, versionId });
  insertApproval(db, { contentId, versionId, renderId });

  const result = await fbVersionJob({
    db, settings, renderId,
    _makeFbVersion: fakeMakeFbVersion(),
  });

  assert.match(result.skipped, /approved/i, 'non-manual call must still skip for approved render');
});

// ── enqueueFbVersion: manual payload and idempotency key ─────────────────────

test('enqueueFbVersion: enqueues with manual:true and fb:<renderId>:manual key', () => {
  const db = freshDb();
  settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertSucceededRender(db, { contentId, versionId });

  const result = enqueueFbVersion(db, contentId);

  const jobs = db.all("SELECT payload_json, idempotency_key FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1);
  const payload = JSON.parse(jobs[0].payload_json);
  assert.equal(payload.renderId, renderId);
  assert.equal(payload.manual, true);
  assert.equal(jobs[0].idempotency_key, `fb:${renderId}:manual`);
  assert.equal(result.renderId, renderId);
});

// 4 Nov 2026 (review H1): a finished job with the same key must not swallow the press of the button.
test('enqueueFbVersion: an earlier manual job that finished as "skipped" does not block a new press', () => {
  const db = freshDb();
  settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { contentId, versionId } = insertContent(db);
  const { renderId } = insertSucceededRender(db, { contentId, versionId });

  const first = enqueueFbVersion(db, contentId);
  complete(db, first.jobId, { skipped: 'no scene timings and no caption file to derive them from' });

  const second = enqueueFbVersion(db, contentId);
  assert.notEqual(second.jobId, first.jobId, 'the second press must queue a new job, not return the old finished one');
  assert.equal(getJob(db, second.jobId).status, 'queued');
  assert.equal(getJob(db, second.jobId).idempotency_key, `fb:${renderId}:manual`);

  const third = enqueueFbVersion(db, contentId);
  assert.equal(third.jobId, second.jobId, 'a press while the job is still waiting must not queue a duplicate');
});

// ── publisher: review gate ────────────────────────────────────────────────────

test('publisherFbReviewHint is exported and contains the review instruction', () => {
  assert.ok(typeof publisherFbReviewHint === 'string', 'publisherFbReviewHint must be exported as a string');
  assert.match(publisherFbReviewHint, /Facebook cut/i);
  assert.match(publisherFbReviewHint, /Facebook cut looks good/i);
});

test('publisher: refuses FB post when fbVersion.needsReview && !fbVersion.reviewedAt', async () => {
  const { publishFacebookGuard } = await import('../src/publishing/publisher.js');
  assert.ok(typeof publishFacebookGuard === 'function', 'publishFacebookGuard helper must be exported for testing');

  // Simulate calling the guard directly with a needsReview, unreviewed fb cut
  const fb = { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: null };
  assert.throws(
    () => publishFacebookGuard({ fb, fileExists: true }),
    (err) => {
      assert.equal(err.status, 412, 'must throw MissingRequirementError (412)');
      assert.match(err.hint, /Facebook cut looks good/i);
      return true;
    },
  );
});

test('publisher: allows FB post once fbVersion.reviewedAt is set', async () => {
  const { publishFacebookGuard } = await import('../src/publishing/publisher.js');
  const fb = { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: nowIso() };
  assert.doesNotThrow(() => publishFacebookGuard({ fb, fileExists: true }));
});

test('publisher: allows FB post when needsReview is not set', async () => {
  const { publishFacebookGuard } = await import('../src/publishing/publisher.js');
  const fb = { file: FB_FILE, seconds: 60, needsReview: false };
  assert.doesNotThrow(() => publishFacebookGuard({ fb, fileExists: true }));
});

// ── markFbVersionOk route logic ────────────────────────────────────────────────

test('markFbVersionOk: sets reviewedAt and reviewedBy on the timings_json', () => {
  const db = freshDb();
  const { contentId, versionId } = insertContent(db);
  const renderDir = path.join(paths.data, `render-${newId('d')}`);
  fs.mkdirSync(renderDir, { recursive: true });
  fs.writeFileSync(path.join(renderDir, FB_FILE), 'fake fb cut');
  const timings = { ...SCENE_TIMINGS, fbVersion: { file: FB_FILE, seconds: 60, needsReview: true, manual: true, reviewedAt: null } };
  const { renderId } = insertSucceededRender(db, { contentId, versionId, dir: renderDir, timingsJson: JSON.stringify(timings) });
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);

  const result = markFbVersionOk(db, contentId);

  assert.equal(result.ok, true);
  const row = db.get('SELECT timings_json FROM renders WHERE id = ?', renderId);
  const fbVersion = JSON.parse(row.timings_json).fbVersion;
  assert.ok(fbVersion.reviewedAt, 'reviewedAt must be set to an ISO string');
  assert.equal(fbVersion.reviewedBy, 'creator');
});

test('markFbVersionOk: 409 when no fb file on disk', () => {
  const db = freshDb();
  const { contentId, versionId } = insertContent(db);
  // FB file intentionally NOT created on disk
  const renderDir = path.join(paths.data, `render-${newId('d')}`);
  fs.mkdirSync(renderDir, { recursive: true });
  const timings = { ...SCENE_TIMINGS, fbVersion: { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: null } };
  insertSucceededRender(db, { contentId, versionId, dir: renderDir, timingsJson: JSON.stringify(timings) });
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);

  assert.throws(() => markFbVersionOk(db, contentId), (err) => {
    assert.equal(err.status, 409);
    return true;
  });
});

test('markFbVersionOk: 409 when already reviewed', () => {
  const db = freshDb();
  const { contentId, versionId } = insertContent(db);
  const renderDir = path.join(paths.data, `render-${newId('d')}`);
  fs.mkdirSync(renderDir, { recursive: true });
  fs.writeFileSync(path.join(renderDir, FB_FILE), 'fake fb cut');
  const timings = { ...SCENE_TIMINGS, fbVersion: { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: nowIso() } };
  insertSucceededRender(db, { contentId, versionId, dir: renderDir, timingsJson: JSON.stringify(timings) });
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);

  assert.throws(() => markFbVersionOk(db, contentId), (err) => {
    assert.equal(err.status, 409);
    assert.match(err.message, /already reviewed/i);
    return true;
  });
});

test('fb-version/ok route: POST is phone-blocked', () => {
  assert.ok(
    phoneBlocked('POST', '/api/content/cnt_abc/fb-version/ok'),
    'POST /api/content/:id/fb-version/ok must be blocked from phones',
  );
});

// ── markFbVersionOk: QC re-enqueue ───────────────────────────────────────────

function setupForOk(db) {
  const { contentId, versionId } = insertContent(db);
  const renderDir = path.join(paths.data, `render-${newId('d')}`);
  fs.mkdirSync(renderDir, { recursive: true });
  fs.writeFileSync(path.join(renderDir, FB_FILE), 'fake fb cut');
  const timings = { ...SCENE_TIMINGS, fbVersion: { file: FB_FILE, seconds: 60, needsReview: true, manual: true, reviewedAt: null } };
  const { renderId } = insertSucceededRender(db, { contentId, versionId, dir: renderDir, timingsJson: JSON.stringify(timings) });
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  return { contentId, versionId, renderId };
}

test('markFbVersionOk: enqueues content.qc with idempotency key qc:fb:<renderId>:reviewed', () => {
  const db = freshDb();
  const { contentId, renderId } = setupForOk(db);

  markFbVersionOk(db, contentId);

  const jobs = db.all("SELECT type, payload_json, idempotency_key, max_attempts FROM jobs WHERE type = 'content.qc'");
  assert.equal(jobs.length, 1);
  assert.equal(JSON.parse(jobs[0].payload_json).contentId, contentId);
  assert.equal(jobs[0].idempotency_key, `qc:fb:${renderId}:reviewed`);
  assert.equal(jobs[0].max_attempts, 2);
});

test('markFbVersionOk: QC enqueue is idempotent on double call', () => {
  const db = freshDb();
  const { contentId } = setupForOk(db);

  markFbVersionOk(db, contentId);
  // Second call should 409 (already reviewed) but the key must still exist once only.
  try { markFbVersionOk(db, contentId); } catch { /* expected 409 */ }

  const jobs = db.all("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key LIKE 'qc:fb:%:reviewed'");
  assert.equal(jobs.length, 1, 'idempotency key must prevent a second QC job');
});

// ── QC: facebookVersionCheck passes once reviewedAt is set ───────────────────

test('facebookVersionCheck: warns when needsReview=true and reviewedAt=null', () => {
  const settings = { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } };
  const fb = { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: null, dropped: [] };
  const result = facebookVersionCheck({ settings, dur: LONG_DURATION, fb, fileExists: true });
  assert.equal(result.status, 'warn', 'unreviewed needsReview cut must be a warning');
});

test('facebookVersionCheck: passes when needsReview=true and reviewedAt is set', () => {
  const settings = { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } };
  const fb = { file: FB_FILE, seconds: 60, needsReview: true, reviewedAt: nowIso(), dropped: [] };
  const result = facebookVersionCheck({ settings, dur: LONG_DURATION, fb, fileExists: true });
  assert.equal(result.status, 'pass', 'reviewed needsReview cut must pass QC');
});
