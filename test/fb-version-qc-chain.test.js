// MEDIUM 2: fbVersionJob must enqueue content.qc after a successful FB cut.
// QC runs after the cut is made so it reports on the FB version's dropped points.
// Uses a _makeFbVersion seam to avoid real FFmpeg.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';

async function insertFakeRenderWithVersion(db, settings, { durationS = 95 } = {}) {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');

  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  const renderId = newId('rnd');
  // A real app render always has timings_json.scenes populated (unlike an imported render which
  // files with scenes: []). The fixture was missing this, causing the import-fix path to intercept
  // these tests after 29 Oct 2026 when the job began deriving timings for empty-scenes renders.
  const fakeScenes = [
    { sceneId: 'hook', start: 0, end: 12 },
    { sceneId: 'ctx', start: 12, end: 55 },
    { sceneId: 'cta', start: 55, end: durationS },
  ];
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', '/fake', '/fake/final.mp4', ?, 'upload', ?, datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, durationS, JSON.stringify({ scenes: fakeScenes }),
  );
  return { contentId: item.id, versionId: v.id, renderId };
}

// A fake "made" result from makeFbVersion
const FAKE_MADE = Object.freeze({ seconds: 70, dropped: [], file: '/fake/fb.mp4', dropReason: null });

test('fbVersionJob: enqueues content.qc with key qc:fb:<renderId> after making a FB cut', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const { contentId, renderId } = await insertFakeRenderWithVersion(db, settings, { durationS: 95 });

  await fbVersionJob({ db, settings, renderId, _makeFbVersion: async () => ({ ...FAKE_MADE }) });

  const qcJob = db.get("SELECT * FROM jobs WHERE type = 'content.qc' AND idempotency_key = ?", `qc:fb:${renderId}`);
  assert.ok(qcJob, 'content.qc job must be enqueued after a successful FB cut');
  const payload = JSON.parse(qcJob.payload_json);
  assert.equal(payload.contentId, contentId, 'qc job payload must include contentId');
});

test('fbVersionJob: does NOT enqueue qc when cut is skipped (duration fits Reel)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  // Duration at exactly REEL_MAX_SECONDS — needsFbVersion is false
  const { renderId } = await insertFakeRenderWithVersion(db, settings, { durationS: 90 });

  const result = await fbVersionJob({ db, settings, renderId, _makeFbVersion: async () => { throw new Error('should not be called'); } });

  assert.ok(result.skipped, 'must be skipped for a short video');
  const qcJob = db.get("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key LIKE 'qc:fb:%'");
  assert.ok(!qcJob, 'no qc job when fb_version is skipped');
});

test('fbVersionJob: does NOT enqueue qc when makeFbVersion returns null (fits after trimming)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const { renderId } = await insertFakeRenderWithVersion(db, settings, { durationS: 95 });

  const result = await fbVersionJob({ db, settings, renderId, _makeFbVersion: async () => null });

  assert.ok(result.skipped, 'must be skipped when makeFbVersion returns null');
  const qcJob = db.get("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key LIKE 'qc:fb:%'");
  assert.ok(!qcJob, 'no qc job when no cut was made');
});

test('fbVersionJob: qc idempotency key prevents duplicate qc jobs on re-run', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const { renderId } = await insertFakeRenderWithVersion(db, settings, { durationS: 95 });

  // First run makes the cut and enqueues qc
  await fbVersionJob({ db, settings, renderId, _makeFbVersion: async () => ({ ...FAKE_MADE }) });
  // Second run would re-make the cut but qc idempotency key must prevent a second job
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({}), renderId); // reset timings so fbVersionJob runs again
  await fbVersionJob({ db, settings, renderId, _makeFbVersion: async () => ({ ...FAKE_MADE }) });

  const qcJobs = db.all("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key LIKE 'qc:fb:%'");
  assert.equal(qcJobs.length, 1, 'idempotency key must prevent duplicate qc jobs');
});
