// POST /api/content/:id/fb-version — enqueue the Facebook cut for an old imported render that
// missed afterRenderFiled. Tests cover: happy path, idempotency, 409 cases, phone blocking,
// and the publisher's updated Hinglish error hint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';
import { FB_FILE } from '../src/media/fb-version.js';
import { phoneBlocked } from '../src/web/phone.js';
import { enqueueFbVersion } from '../src/web/api-fb-version.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function insertItem(db, contentId = newId('cnt')) {
  db.run(
    `INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at)
     VALUES (?, 'FB test', 's', 'p', 'rendered', ?, ?)`,
    contentId, nowIso(), nowIso(),
  );
  return contentId;
}

function insertVersion(db, contentId, versionId = newId('ver')) {
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, '{"scenes":[]}', 'hash1', 'test', ?)`,
    versionId, contentId, nowIso(),
  );
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  return versionId;
}

function insertRender(db, { contentId, versionId, durationS = REEL_MAX_SECONDS + 10, dir = null, timingsJson = null } = {}) {
  const renderId = newId('rnd');
  const renderDir = dir ?? path.join(paths.data, `render-${renderId}`);
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 'upload', ?, ?)`,
    renderId, contentId, versionId, renderDir, path.join(renderDir, 'final.mp4'), durationS, nowIso(), nowIso(),
  );
  if (timingsJson) {
    db.run('UPDATE renders SET timings_json = ? WHERE id = ?', timingsJson, renderId);
  }
  return { renderId, renderDir };
}

function setupContent(db, opts = {}) {
  const contentId = insertItem(db);
  const versionId = insertVersion(db, contentId);
  const { renderId, renderDir } = insertRender(db, { contentId, versionId, ...opts });
  return { contentId, versionId, renderId, renderDir };
}

// ── tests ─────────────────────────────────────────────────────────────────────

test('fb-version route: enqueues content.fb_version with correct payload and idempotency key', () => {
  const db = freshDb();
  settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { contentId, renderId } = setupContent(db, { durationS: REEL_MAX_SECONDS + 20 });

  const result = enqueueFbVersion(db, contentId);

  assert.equal(result.queued, true);
  assert.equal(result.renderId, renderId);

  const jobs = db.all("SELECT type, payload_json, idempotency_key, max_attempts FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1);
  const payload = JSON.parse(jobs[0].payload_json);
  assert.equal(payload.renderId, renderId);
  assert.equal(payload.manual, true);
  assert.equal(jobs[0].idempotency_key, `fb:${renderId}:manual`);
  assert.equal(jobs[0].max_attempts, 2);
});

test('fb-version route: calling twice enqueues exactly one job (idempotent)', () => {
  const db = freshDb();
  settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { contentId } = setupContent(db, { durationS: REEL_MAX_SECONDS + 15 });

  enqueueFbVersion(db, contentId);
  enqueueFbVersion(db, contentId);

  const jobs = db.all("SELECT id FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1, 'idempotency key must prevent a second job');
});

test('fb-version route: 409 when render duration is exactly REEL_MAX_SECONDS (fits a Reel)', () => {
  const db = freshDb();
  settingsFor(db);
  const { contentId } = setupContent(db, { durationS: REEL_MAX_SECONDS });

  assert.throws(() => enqueueFbVersion(db, contentId), (err) => {
    assert.equal(err.status, 409);
    assert.match(err.message, /fits a Facebook Reel|already fits/i);
    return true;
  });
  const jobs = db.all("SELECT id FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 0);
});

test('fb-version route: 409 when render is shorter than REEL_MAX_SECONDS', () => {
  const db = freshDb();
  settingsFor(db);
  const { contentId } = setupContent(db, { durationS: REEL_MAX_SECONDS - 5 });

  assert.throws(() => enqueueFbVersion(db, contentId), (err) => {
    assert.equal(err.status, 409);
    return true;
  });
});

test('fb-version route: 409 when FB file already exists on disk', () => {
  const db = freshDb();
  settingsFor(db);
  const dir = path.join(paths.data, `fb-test-${newId('d')}`);
  fs.mkdirSync(dir, { recursive: true });
  // Insert timings_json that marks fbVersion as present
  const timingsJson = JSON.stringify({ fbVersion: { file: FB_FILE, seconds: 60, sceneIds: [], dropped: [], droppedPoints: [] } });
  const { contentId, renderDir } = setupContent(db, {
    durationS: REEL_MAX_SECONDS + 20,
    dir,
    timingsJson,
  });
  // Write the actual file so fs.existsSync returns true
  fs.writeFileSync(path.join(dir, FB_FILE), 'fake fb cut');

  assert.throws(() => enqueueFbVersion(db, contentId), (err) => {
    assert.equal(err.status, 409);
    assert.match(err.message, /already exists|already ready/i);
    return true;
  });

  fs.rmSync(dir, { recursive: true, force: true });
});

test('fb-version route: 404 when content item does not exist', () => {
  const db = freshDb();
  settingsFor(db);

  assert.throws(() => enqueueFbVersion(db, 'cnt_does_not_exist'), (err) => {
    assert.equal(err.status, 404);
    return true;
  });
});

test('fb-version route: 404 when content exists but has no current version', () => {
  const db = freshDb();
  settingsFor(db);
  const contentId = insertItem(db); // no version set

  assert.throws(() => enqueueFbVersion(db, contentId), (err) => {
    assert.equal(err.status, 404);
    return true;
  });
});

test('fb-version route: 409 when no succeeded render exists for this version', () => {
  const db = freshDb();
  settingsFor(db);
  const contentId = insertItem(db);
  insertVersion(db, contentId);
  // No renders inserted

  assert.throws(() => enqueueFbVersion(db, contentId), (err) => {
    assert.equal(err.status, 409);
    return true;
  });
});

// ── phone blocking ────────────────────────────────────────────────────────────

test('fb-version route: POST is in the PHONE_BLOCKED list (laptop-only)', () => {
  assert.ok(
    phoneBlocked('POST', '/api/content/cnt_abc123/fb-version'),
    'POST /api/content/:id/fb-version must be blocked from phones',
  );
});

test('fb-version route: GET is not phone-blocked (future-proofing, phone can read status)', () => {
  // We only block writes; a GET (if ever added) should be readable from phone.
  // Right now the route is POST-only; this confirms the regex does not over-block.
  assert.ok(
    !phoneBlocked('GET', '/api/content/cnt_abc123/fb-version'),
    'GET must not be phone-blocked',
  );
});

// ── publisher error message ───────────────────────────────────────────────────

test('publisher: MissingRequirementError hint for missing FB version contains Hinglish button hint', async () => {
  const { publisherFbHint } = await import('../src/publishing/publisher.js');
  assert.ok(typeof publisherFbHint === 'string', 'publisherFbHint must be exported as a string constant');
  assert.match(publisherFbHint, /Facebook version abhi nahi bana/);
  assert.match(publisherFbHint, /Facebook version banao/);
  assert.match(publisherFbHint, /dobara render/i);
});
