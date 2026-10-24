// AI Edit skip: when AI Edit cannot run, the render records why (timings_json.aiEdit),
// the takes API exposes it via aiEditOf, and QC warns via edit.ai_skipped so the skip
// does not go unnoticed in the review queue.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import {
  afterTranscribe,
  renderAsRecorded,
  routeRecording,
  SWITCHED_OFF,
} from '../src/content/recording-route.js';

const jobs = (db, type) =>
  db.all('SELECT * FROM jobs WHERE type = ? ORDER BY created_at', type)
    .map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) }));

/** A scripted video and a fake (non-real) presenter recording for it. */
function videoWithRecording(db, settings) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const id = newId('ast');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.writeFileSync(file, 'not a real video');
  db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, content_id, created_at) VALUES (?, 'presenter_video', ?, 'camera.webm', 'x', 'user_upload', 'owned', 1, '[\"youtube\",\"instagram\"]', ?, ?)",
    id, file, item.id, nowIso(),
  );
  return { contentId: item.id, asset: db.get('SELECT * FROM assets WHERE id = ?', id) };
}

// ── payload tests ─────────────────────────────────────────────────────────────

test('renderAsRecorded: aiEditSkip is in the render job payload with reason and inferred step', () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const { contentId, asset } = videoWithRecording(db, settings);
  routeRecording(db, settings, asset);

  renderAsRecorded(db, contentId, 'Kaggle could not transcribe it (its week is nearly used, or the cloud is off)');
  const [job] = jobs(db, 'content.render');
  assert.ok(job, 'a render job was queued');
  assert.ok(job.payload.aiEditSkip, 'aiEditSkip is present in the payload');
  assert.equal(
    job.payload.aiEditSkip.reason,
    'Kaggle could not transcribe it (its week is nearly used, or the cloud is off)',
  );
  assert.equal(job.payload.aiEditSkip.step, 'transcribe', 'Kaggle reason maps to step transcribe');
  assert.ok(typeof job.payload.aiEditSkip.at === 'string', 'at is a timestamp string');
});

test('renderAsRecorded: SWITCHED_OFF reason infers step = routing (R3 — cloud turned off between enqueue and run)', () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const { contentId, asset } = videoWithRecording(db, settings);
  routeRecording(db, settings, asset);

  renderAsRecorded(db, contentId, SWITCHED_OFF);
  const [job] = jobs(db, 'content.render');
  assert.ok(job, 'a render job was queued');
  assert.equal(job.payload.aiEditSkip.step, 'routing', 'switching off mid-chain is a routing failure');
  assert.equal(job.payload.aiEditSkip.reason, SWITCHED_OFF);
});

test('afterTranscribe: PC fallback carries step = transcribe in the render job payload', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, asset } = videoWithRecording(db, settings);
  routeRecording(db, settings, asset);

  afterTranscribe(db, contentId, { where: 'pc', notKept: [] });
  const [job] = jobs(db, 'content.render');
  assert.ok(job, 'a render job was queued on PC fallback');
  assert.equal(job.payload.aiEditSkip?.step, 'transcribe', 'PC whisper fallback → transcribe step');
});

// ── QC check ─────────────────────────────────────────────────────────────────

test('aiEditSkippedCheck: warns when ran is false, null when ran is true or aiEdit is absent', async () => {
  // Dynamic import so a missing export gives TypeError (right reason), not a static SyntaxError.
  const { aiEditSkippedCheck } = await import('../src/qc/checks.js');

  const warn = aiEditSkippedCheck({
    aiEdit: { ran: false, reason: 'Kaggle could not transcribe it', step: 'transcribe' },
  });
  assert.ok(warn, 'a check object is returned when ran is false');
  assert.equal(warn.id, 'edit.ai_skipped');
  assert.equal(warn.status, 'warn');
  assert.equal(warn.group, 'Video');
  assert.match(warn.detail, /Kaggle could not transcribe it/);
  assert.match(warn.fix, /Kaggle has GPU time again.*press Transcribe/, 'a Kaggle stop waits for Kaggle, then names the real button');

  // Cloud routing failure gets the same treatment.
  const routing = aiEditSkippedCheck({
    aiEdit: { ran: false, reason: SWITCHED_OFF, step: 'routing' },
  });
  assert.equal(routing?.status, 'warn', 'routing failure also warns');
  assert.match(routing.fix, /Setup\)\.$/);

  // A failed join or plan never sends him to the Kaggle switch.
  const join = aiEditSkippedCheck({ aiEdit: { ran: false, reason: 'joining the lines failed', step: 'join' } });
  assert.equal(join.fix, 'Open Studio → AI Edit and press Join and use as the camera clip.');
  const plan = aiEditSkippedCheck({ aiEdit: { ran: false, reason: 'choosing the lines failed', step: 'plan' } });
  assert.doesNotMatch(plan.fix, /Kaggle/);

  assert.equal(aiEditSkippedCheck({ aiEdit: { ran: true } }), null, 'ran=true: no check');
  assert.equal(aiEditSkippedCheck({}), null, 'no aiEdit field: no check');
  assert.equal(aiEditSkippedCheck({ aiEdit: null }), null, 'null aiEdit: no check');
});

// ── API data accessor ─────────────────────────────────────────────────────────

test('aiEditOf: reads aiEdit from the latest succeeded render timings_json, null when no render', async () => {
  const { aiEditOf } = await import('../src/web/api-takes.js');

  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = videoWithRecording(db, settings);
  const version = currentVersion(db, contentId);

  assert.equal(aiEditOf(db, version), null, 'no render yet: null');

  const aiEditSkipped = { ran: false, reason: 'Kaggle could not transcribe it', step: 'transcribe', at: nowIso() };
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', '', '', 30, 'upload', ?, ?)",
    newId('rnd'), contentId, version.id, JSON.stringify({ aiEdit: aiEditSkipped }), nowIso(),
  );
  const { aiEditSkippedCheck } = await import('../src/qc/checks.js');
  assert.deepEqual(aiEditOf(db, version), { ...aiEditSkipped, resume: aiEditSkippedCheck({ aiEdit: aiEditSkipped }).fix },
    'reads aiEdit from latest render, with the same "pick it up" text as QC');

  // A newer render with ran=true replaces the older one.
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', '', '', 30, 'upload', ?, ?)",
    newId('rnd'), contentId, version.id, JSON.stringify({ aiEdit: { ran: true } }), nowIso(),
  );
  assert.deepEqual(aiEditOf(db, version), { ran: true }, 'latest render wins');

  // A render with no aiEdit field at all (e.g., older render before this change).
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', '', '', 30, 'upload', ?, ?)",
    newId('rnd'), contentId, version.id, JSON.stringify({}), nowIso(),
  );
  assert.equal(aiEditOf(db, version), null, 'no aiEdit in timings_json: null');
});

test('every reason the chain renders "as recorded" for names its real step', async () => {
  const fs = await import('node:fs');
  const { inferStep, SWITCHED_OFF } = await import('../src/content/recording-route.js');
  const src = ['src/jobs/handlers.js', 'src/content/recording-route.js'].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  // asRecordedOnError(db, contentId, auto, '<reason>', …) and renderAsRecorded(db, contentId, '<reason>' …)
  const reasons = [...src.matchAll(/asRecordedOnError\(db, contentId, \w+, '([^']+)'/g), ...src.matchAll(/'(Kaggle could not transcribe it[^']*|the take was not transcribed)'/g)].map((m) => m[1]);
  assert.ok(reasons.length >= 8, `found the chain's reasons (${reasons.length})`);
  const expected = { 'it could not be made a take': 'take', 'the transcription failed': 'transcribe', 'the next step could not start': 'plan',
    'choosing the lines failed': 'plan', 'the join could not start': 'join', 'joining the lines failed': 'join', 'the take was not transcribed': 'transcribe' };
  for (const r of reasons) {
    assert.notEqual(inferStep(r), 'unknown', `"${r}" maps to a step`);
    if (expected[r]) assert.equal(inferStep(r), expected[r], r);
  }
  assert.equal(inferStep(SWITCHED_OFF), 'routing');
  assert.equal(inferStep('something new went wrong'), 'unknown');
});
