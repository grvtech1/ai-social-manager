// Wave E – Feature 4: auto-chain for laptop take uploads (U3).
// The chain (takes.transcribe → takes.plan → takes.join) runs automatically when takes are
// uploaded from the laptop (NOT the phone). Uses `chain: true` — no renderAsRecorded fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import {
  afterTranscribeChain,
  afterPlanChain,
  insertAiEditWaitingReport,
  clearAiEditWaitingReport,
  queueUploadChain,
  takeUploadStartsChain,
  UPLOAD_SETTLE_MS,
} from '../src/content/recording-route.js';
import { createHandlers } from '../src/jobs/handlers.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const NONE = { has: () => false, get: async () => null };

const jobs = (db, type) => db.all('SELECT * FROM jobs WHERE type = ? ORDER BY created_at', type)
  .map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) }));

/** A scripted video with a script version (no recording asset needed). */
function scriptedVideo(db, settings) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  return item.id;
}

// ── Which uploads start it ────────────────────────────────────────────────────

test('a take added on the laptop starts AI Edit by itself; from the phone, with the cloud off, on a locked video or not a take, it does not', () => {
  const db = freshDb();
  const on = settingsFor(db, { cloud: { enabled: true } });
  const contentId = scriptedVideo(db, on);
  const take = { kind: 'take_video', contentId, viaPhone: false };
  assert.equal(takeUploadStartsChain(db, on, KAGGLE, take), true);
  assert.equal(takeUploadStartsChain(db, on, KAGGLE, { ...take, viaPhone: true }), false, 'the phone never sends his recording to Kaggle');
  assert.equal(takeUploadStartsChain(db, on, NONE, take), false, 'no Kaggle token');
  assert.equal(takeUploadStartsChain(db, settingsFor(db, { cloud: { enabled: false } }), KAGGLE, take), false, 'the cloud off');
  assert.equal(takeUploadStartsChain(db, settingsFor(db, { cloud: { enabled: true }, aiEdit: { fromRecorder: false } }), KAGGLE, take), false, 'AI Edit by itself switched off');
  assert.equal(takeUploadStartsChain(db, on, KAGGLE, { ...take, kind: 'presenter_video' }), false, 'a camera clip goes its own way');
  assert.equal(takeUploadStartsChain(db, on, KAGGLE, { ...take, contentId: null }), false, 'a take for no video');
  assert.equal(takeUploadStartsChain(db, on, KAGGLE, { ...take, contentId: 'cnt_missing' }), false, 'a video that does not exist');
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", contentId);
  assert.equal(takeUploadStartsChain(db, on, KAGGLE, take), false, 'an approved video is not cut again');
});

// ── queueUploadChain ──────────────────────────────────────────────────────────

test('queueUploadChain: one transcription of the added take (chain:true, no auto), starting a settle time after the upload', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const now = Date.parse('2026-10-24T10:00:00.000Z');
  const job = queueUploadChain(db, contentId, { takeId: 'ast_a', now });
  assert.equal(job.type, 'takes.transcribe', 'wrong job type queued');
  const p = parseJson(job.payload_json, {});
  assert.equal(p.contentId, contentId);
  assert.equal(p.chain, true, 'payload must have chain:true');
  assert.equal(p.auto, undefined, 'payload must NOT have auto flag');
  assert.deepEqual(p.only, ['ast_a'], 'only the take added on the laptop goes up');
  assert.equal(job.run_after, new Date(now + UPLOAD_SETTLE_MS).toISOString(), 'waits for the rest of the files');
  assert.ok(UPLOAD_SETTLE_MS >= 120_000, 'time to mark a part never to use, or to press Not now');
});

test('queueUploadChain: files of one batch share one run, which takes them all and starts after the last', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const t0 = Date.parse('2026-10-24T10:00:00.000Z');
  const j1 = queueUploadChain(db, contentId, { takeId: 'ast_a', now: t0 });
  const j2 = queueUploadChain(db, contentId, { takeId: 'ast_b', now: t0 + 20_000 });
  assert.equal(j1.id, j2.id, 'second upload must return the already-queued job');
  assert.equal(jobs(db, 'takes.transcribe').length, 1, 'only one job must exist');
  assert.equal(j2.run_after, new Date(t0 + 20_000 + UPLOAD_SETTLE_MS).toISOString(), 'moved after the second file');
  assert.deepEqual(parseJson(j2.payload_json, {}).only, ['ast_a', 'ast_b']);
});

test('queueUploadChain: a take added while the run works gets its own run next; a later batch gets a new one', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const first = queueUploadChain(db, contentId, { takeId: 'ast_a' });
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", first.id);
  const during = queueUploadChain(db, contentId, { takeId: 'ast_b' });
  assert.notEqual(during.id, first.id, 'the running one did not see this take');
  assert.equal(during.status, 'queued');
  assert.deepEqual(parseJson(during.payload_json, {}).only, ['ast_b']);
  assert.equal(queueUploadChain(db, contentId, { takeId: 'ast_c' }).id, during.id, 'more files during the run join that next run');
  // Both done: takes added days later start a fresh chain (the key is used again, never stuck on an old job).
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'takes.transcribe'");
  const later = queueUploadChain(db, contentId, { takeId: 'ast_d' });
  assert.ok(![first.id, during.id].includes(later.id));
  assert.equal(later.status, 'queued');
  // "Not now" cancels the waiting run; the next file starts a new one.
  db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", later.id);
  assert.notEqual(queueUploadChain(db, contentId, { takeId: 'ast_e' }).id, later.id);
});

test('afterTranscribeChain: the plan waits while a run for takes that came meanwhile is still queued', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const first = queueUploadChain(db, contentId, { takeId: 'ast_a' });
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", first.id);
  queueUploadChain(db, contentId, { takeId: 'ast_b' }); // a take arrived during the run
  assert.deepEqual(afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }), { next: 'takes.transcribe' });
  assert.equal(jobs(db, 'takes.plan').length, 0, 'no plan yet: it would call lines of the new take "missing"');
});

test('any join (his own press included) ends the wait: the marker goes, and so does "AI Edit waits for you"', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  insertAiEditWaitingReport(db, contentId, 2);
  db.run("UPDATE content_items SET state_reason = 'AI Edit waits for you: point(s) 2 of the script are not in your recording' WHERE id = ?", contentId);
  const handlers = createHandlers({ db, secrets: NONE, getSettings: () => settings });
  // No plan to join here: the join fails, and the wait is over all the same.
  await Promise.resolve(handlers['takes.join']({ contentId }, { log: () => {}, job: { id: 'job_x' }, heartbeat: () => {} })).catch(() => {});
  assert.equal(db.get("SELECT COUNT(*) AS n FROM reports WHERE kind = 'aiedit_waiting'").n, 0);
  assert.equal(getItem(db, contentId).state_reason, null);
});

test('the wait clears only its own words: another reason on the video stays', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  db.run("UPDATE content_items SET state_reason = 'Waiting for your camera clip' WHERE id = ?", contentId);
  clearAiEditWaitingReport(db, contentId);
  assert.equal(getItem(db, contentId).state_reason, 'Waiting for your camera clip');
});

test('a join AI Edit started by itself that fails says why on the video (it never renders as recorded)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const contentId = scriptedVideo(db, settings);
  const handlers = createHandlers({ db, secrets: KAGGLE, getSettings: () => settings });
  await assert.rejects(Promise.resolve(handlers['takes.join']({ contentId, chain: true }, { log: () => {}, job: { id: 'job_y' }, heartbeat: () => {} })));
  assert.match(getItem(db, contentId).state_reason ?? '', /^AI Edit could not join the takes: .+Join to try again\)$/);
  assert.equal(jobs(db, 'content.render').length, 0);
});

test('afterTranscribeChain: Kaggle success queues takes.plan with chain:true (no auto)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const r = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  assert.deepEqual(r, { next: 'takes.plan' });
  const planJobs = jobs(db, 'takes.plan');
  assert.equal(planJobs.length, 1, 'must queue exactly one takes.plan job');
  assert.equal(planJobs[0].payload.chain, true, 'takes.plan payload must have chain:true');
  assert.equal(planJobs[0].payload.auto, undefined, 'takes.plan payload must NOT have auto');
  assert.equal(jobs(db, 'content.render').length, 0, 'no render queued');
});

test('afterTranscribeChain: Kaggle failure stops the chain — no renderAsRecorded, state_reason set', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const r = afterTranscribeChain(db, contentId, { transcribed: 0, where: 'pc', notKept: [] });
  assert.equal(r.chainStopped, 'kaggle_failed', 'must return chainStopped key');
  assert.equal(jobs(db, 'content.render').length, 0, 'must NOT queue a content.render job');
  assert.equal(jobs(db, 'takes.plan').length, 0, 'must NOT queue takes.plan');
  const reason = getItem(db, contentId).state_reason;
  assert.ok(reason, 'state_reason must be set to explain the stop');
});

test('afterTranscribeChain: a notKept take stops the chain without rendering', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const r = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: ['ast_take1'] });
  assert.equal(r.chainStopped, 'kaggle_failed');
  assert.equal(jobs(db, 'content.render').length, 0);
});

// ── afterPlanChain ────────────────────────────────────────────────────────────

test('afterPlanChain: missing lines stops chain — waitingForHim, no render, state_reason set', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const r = afterPlanChain(db, contentId, { versionNo: 2, missing: [], undecided: 2 });
  assert.deepEqual(r, { waitingForHim: true });
  assert.equal(jobs(db, 'content.render').length, 0, 'must NOT render when lines are missing');
  assert.equal(jobs(db, 'takes.join').length, 0, 'must NOT queue takes.join');
  assert.match(getItem(db, contentId).state_reason, /AI Edit waits/);
});

test('afterPlanChain: no missing lines queues takes.join with chain:true (no auto)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  const r = afterPlanChain(db, contentId, { versionNo: 2, missing: [], undecided: 0 });
  assert.deepEqual(r, { next: 'takes.join' });
  const joinJobs = jobs(db, 'takes.join');
  assert.equal(joinJobs.length, 1, 'must queue exactly one takes.join job');
  assert.equal(joinJobs[0].payload.chain, true, 'takes.join payload must have chain:true');
  assert.equal(joinJobs[0].payload.auto, undefined, 'takes.join payload must NOT have auto');
});

// ── insertAiEditWaitingReport / clearAiEditWaitingReport ──────────────────────

test('insertAiEditWaitingReport: inserts one report, second insert is ignored (idempotent)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  insertAiEditWaitingReport(db, contentId, 2);
  insertAiEditWaitingReport(db, contentId, 2); // second call on same video
  const rows = db.all("SELECT * FROM reports WHERE kind = 'aiedit_waiting'");
  assert.equal(rows.length, 1, 'must be exactly one report row (idempotent)');
  const d = parseJson(rows[0].data_json, {});
  assert.equal(d.contentId, contentId);
  assert.equal(d.missing, 2);
  assert.ok(d.title, 'title must be included in data_json');
});

test('clearAiEditWaitingReport: deletes the report so a future wait can notify again', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptedVideo(db, settings);
  insertAiEditWaitingReport(db, contentId, 1);
  clearAiEditWaitingReport(db, contentId);
  assert.equal(db.all("SELECT * FROM reports WHERE kind = 'aiedit_waiting'").length, 0);
  // After clearing, a new insert should work
  insertAiEditWaitingReport(db, contentId, 3);
  assert.equal(db.all("SELECT * FROM reports WHERE kind = 'aiedit_waiting'").length, 1);
});
