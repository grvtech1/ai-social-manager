// A4: afterRenderFiled — one post-render hook called from handlers.js, import.js, and import-finished.mjs.
// Tests enqueue behaviour only (no ffmpeg, no real video files).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { enqueue, complete } from '../src/jobs/queue.js';
import { afterRenderFiled } from '../src/content/after-render.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';

function insertFakeRender(db, { renderId = 'rnd_test1', durationS = 30 } = {}) {
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, created_at, finished_at)
     VALUES (?, 'cnt_test', 'ver_test', 'succeeded', '/fake', '/fake/final.mp4', ?, 'upload', datetime('now'), datetime('now'))`,
    renderId, durationS,
  );
  return renderId;
}

test('afterRenderFiled: does NOT enqueue fb_version when duration <= REEL_MAX_SECONDS', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const renderId = insertFakeRender(db, { durationS: REEL_MAX_SECONDS });
  await afterRenderFiled(db, renderId, { settings });
  const jobs = db.all("SELECT type FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 0, 'should not enqueue at exactly REEL_MAX_SECONDS');
});

test('afterRenderFiled: enqueues content.fb_version when duration > REEL_MAX_SECONDS', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const renderId = insertFakeRender(db, { durationS: REEL_MAX_SECONDS + 1 });
  await afterRenderFiled(db, renderId, { settings });
  const jobs = db.all("SELECT type, payload_json, idempotency_key, max_attempts FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1);
  assert.equal(JSON.parse(jobs[0].payload_json).renderId, renderId);
  assert.equal(jobs[0].idempotency_key, `fb:${renderId}`);
  assert.equal(jobs[0].max_attempts, 2);
});

test('afterRenderFiled: enqueue is idempotent — calling twice does not create a second job', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const renderId = insertFakeRender(db, { durationS: REEL_MAX_SECONDS + 5 });
  await afterRenderFiled(db, renderId, { settings });
  await afterRenderFiled(db, renderId, { settings });
  const jobs = db.all("SELECT id FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 1, 'idempotency key must prevent a second job');
});

test('afterRenderFiled: does nothing when renderId is missing from db', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  // Should not throw even with a missing render
  await assert.doesNotReject(() => afterRenderFiled(db, 'rnd_missing', { settings }));
  const jobs = db.all("SELECT id FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 0);
});

test('afterRenderFiled: does NOT enqueue fb_version for 94s video when facebook not in platforms', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
  const renderId = insertFakeRender(db, { durationS: 94 });
  await afterRenderFiled(db, renderId, { settings });
  const jobs = db.all("SELECT id FROM jobs WHERE type = 'content.fb_version'");
  assert.equal(jobs.length, 0, 'no fb_version when facebook is not a platform');
});

test('facebookVersionCheck in QC emits a warn with a Hinglish fix hint for long video without FB cut', async () => {
  const { facebookVersionCheck } = await import('../src/qc/checks.js');
  const settings = { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } };
  const result = facebookVersionCheck({ settings, dur: 94, fb: null, fileExists: false });
  assert.equal(result.status, 'warn');
  assert.ok(result.fix, 'fix hint must be present');
  // Hinglish fix hint must mention rendering/Render or Facebook in a familiar way
  assert.match(result.fix, /[Rr]ender|Facebook|dobara/i, 'fix hint should be Hinglish or mention render');
  assert.equal(result.id, 'facebook.version');
});

test('facebookVersionCheck: returns null when facebook is not in platforms', async () => {
  const { facebookVersionCheck } = await import('../src/qc/checks.js');
  const settings = { publishing: { platforms: ['youtube', 'instagram'] } };
  assert.equal(facebookVersionCheck({ settings, dur: 120, fb: null, fileExists: false }), null);
});

// ── 4 Nov 2026, review H1: a finished "skipped" job must not block the retry for ever ─────────────────────────
// A real approved 135.7 s render had both fb:<id> and fb:<id>:manual finished as {"skipped":"no scene timings and no
// caption file…"}: the key then returned the old job, nothing ran, and the video never reached Facebook.

const PLATFORMS = { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } };
const fbJobRows = (db) => db.all("SELECT id, status, idempotency_key FROM jobs WHERE type = 'content.fb_version' ORDER BY created_at, rowid");

/** A job the way the old code left it: queued under fb:<id>, run, and finished as succeeded-but-skipped. */
function leaveSkippedJob(db, renderId, reason = 'no scene timings and no caption file to derive them from') {
  const job = enqueue(db, { type: 'content.fb_version', payload: { renderId }, idempotencyKey: `fb:${renderId}`, maxAttempts: 2 });
  complete(db, job.id, { skipped: reason });
  return job.id;
}

test('afterRenderFiled: an earlier job that finished as "skipped" (no cut made) is queued again', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 135.7 });
  const oldId = leaveSkippedJob(db, renderId);

  await afterRenderFiled(db, renderId, { settings });

  const rows = fbJobRows(db);
  assert.equal(rows.length, 2, 'a new job must exist beside the old finished one');
  const fresh = rows.find((r) => r.id !== oldId);
  assert.equal(fresh.status, 'queued');
  assert.equal(fresh.idempotency_key, `fb:${renderId}`);
});

test('afterRenderFiled: calling again while the retry is waiting does not queue a third job', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 135.7 });
  leaveSkippedJob(db, renderId);
  await afterRenderFiled(db, renderId, { settings });
  await afterRenderFiled(db, renderId, { settings });
  assert.equal(fbJobRows(db).length, 2);
});

test('afterRenderFiled: a job that succeeded AND made the cut is never queued again', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 135.7 });
  const job = enqueue(db, { type: 'content.fb_version', payload: { renderId }, idempotencyKey: `fb:${renderId}`, maxAttempts: 2 });
  complete(db, job.id, { file: 'final_fb.mp4', seconds: 80, dropped: [] });
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ fbVersion: { file: 'final_fb.mp4', seconds: 80, dropped: [] } }), renderId);

  await afterRenderFiled(db, renderId, { settings });
  assert.equal(fbJobRows(db).length, 1);
});

test('afterRenderFiled: a skipped job is not retried when the render already carries a cut', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 135.7 });
  leaveSkippedJob(db, renderId);
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ fbVersion: { file: 'final_fb.mp4', seconds: 80, dropped: [] } }), renderId);
  await afterRenderFiled(db, renderId, { settings });
  assert.equal(fbJobRows(db).length, 1);
});

test('afterRenderFiled: a render that keeps skipping is retried a few times, then left alone (no queue spam)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 135.7 });
  leaveSkippedJob(db, renderId);
  for (let i = 0; i < 6; i += 1) {
    await afterRenderFiled(db, renderId, { settings });
    const queued = db.get("SELECT id FROM jobs WHERE type = 'content.fb_version' AND status = 'queued'");
    if (queued) complete(db, queued.id, { skipped: 'captions do not match the script' });
  }
  const total = fbJobRows(db).length;
  assert.ok(total >= 2 && total <= 4, `expected a small bounded number of jobs, got ${total}`);
});

test('afterRenderFiled: a render that is already approved queues nothing (the job would only skip and burn the key)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 135.7 });
  db.run(
    `INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at)
     VALUES ('apr_t1', 'cnt_test', 'ver_test', ?, 'h', 's', 'approved', 'owner', datetime('now'))`, renderId,
  );
  await afterRenderFiled(db, renderId, { settings });
  assert.equal(fbJobRows(db).length, 0);
});

test('afterRenderFiled: logs "FB version enqueued" only when a new job was created', async () => {
  const db = freshDb();
  const settings = settingsFor(db, PLATFORMS);
  const renderId = insertFakeRender(db, { durationS: 100 });
  const lines = [];
  const log = (m) => lines.push(m);
  await afterRenderFiled(db, renderId, { settings, log });
  await afterRenderFiled(db, renderId, { settings, log });
  assert.equal(lines.filter((l) => /FB version enqueued/.test(l)).length, 1, 'the second call created nothing, so it must not log');
});
