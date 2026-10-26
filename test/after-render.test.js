// A4: afterRenderFiled — one post-render hook called from handlers.js, import.js, and import-finished.mjs.
// Tests enqueue behaviour only (no ffmpeg, no real video files).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { enqueue } from '../src/jobs/queue.js';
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
