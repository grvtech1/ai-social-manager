// MEDIUM 2: fbVersionJob must enqueue content.qc after a successful FB cut.
// QC runs after the cut is made so it reports on the FB version's dropped points.
// Uses a _makeFbVersion seam to avoid real FFmpeg.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';

// A real app render always has timings_json.scenes populated (unlike an imported render which
// files with scenes: []). Exported so the idempotency test can build the same shape on reset
// without duplicating the literal — using {} would cause the second run to hit the no-caption-file
// skip instead of the idempotency key (the bug this test guards against).
export const FAKE_SCENES = Object.freeze([
  { sceneId: 'hook', start: 0, end: 12 },
  { sceneId: 'ctx', start: 12, end: 55 },
  { sceneId: 'cta', start: 55, end: 95 },
]);

async function insertFakeRenderWithVersion(db, settings, { durationS = 95 } = {}) {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');

  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  const renderId = newId('rnd');
  const scenes = FAKE_SCENES.map((s) => (s.sceneId === 'cta' ? { ...s, end: durationS } : s));
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', '/fake', '/fake/final.mp4', ?, 'upload', ?, datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, durationS, JSON.stringify({ scenes }),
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

  let makeCallCount = 0;
  const fakeMakeWithCount = async () => { makeCallCount += 1; return { ...FAKE_MADE }; };

  // First run makes the cut and enqueues qc
  await fbVersionJob({ db, settings, renderId, _makeFbVersion: fakeMakeWithCount });
  // Reset timings_json to scenes-only (no fbVersion) so fbVersionJob re-runs the cut.
  // Must keep scenes non-empty: resetting to {} would hit the no-caption-file skip and
  // never reach the idempotency key, making the test pass for the wrong reason.
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ scenes: [...FAKE_SCENES] }), renderId);
  await fbVersionJob({ db, settings, renderId, _makeFbVersion: fakeMakeWithCount });

  // Both runs must reach _makeFbVersion; otherwise the idempotency key is never exercised.
  assert.equal(makeCallCount, 2, '_makeFbVersion must be called on both runs for idempotency to be meaningful');
  const qcJobs = db.all("SELECT id FROM jobs WHERE type = 'content.qc' AND idempotency_key LIKE 'qc:fb:%'");
  assert.equal(qcJobs.length, 1, 'idempotency key must prevent duplicate qc jobs');
});
