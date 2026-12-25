// Review fixes 1, 2, 3, 7 of the picture-plan hold: a cloud batch, an AI-clips video that came back, a video that is not
// AI-voice any more, and a video switched to the AI-voice flow after an older approval.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { paths } from '../src/config.js';
import { dispatchBatch, getBatch, queueCloudRender } from '../src/cloud/batches.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { aiClipChoices } from '../src/cloud/ai-clips.js';
import { approveStoryboard } from '../src/content/storyboard-job.js';
import { onStoryboardApproved, startFullAi } from '../src/content/full-ai.js';
import { planApproved, planHeld } from '../src/content/plan-approval.js';
import { saveAndRender, setPresenter } from '../src/content/presenter-actions.js';
import { nowIso } from '../src/core/util.js';
import { planVideo, renderJobs } from './plan-hold-helpers.js';

const noSecrets = { has: () => false, get: async () => null };
const CLOUD = { cloud: { enabled: true, batchDelayMinutes: 0, maxWaitMinutes: 30, fallbackToLaptop: false } };
const layoutChange = (v) => ({ ...v.pkg(), scenes: v.pkg().scenes.map((s) => (s.id === 's2' ? { ...s, layout: s.layout === 'split' ? 'face' : 'split' } : s)) });
const words = (v) => ({ ...v.pkg(), scenes: v.pkg().scenes.map((s) => (s.id === 's2' ? { ...s, narration: `${s.narration} Once more.` } : s)) });

const kaggle = () => {
  const calls = [];
  const fake = { calls, whoami: async () => 'tester', uploadFile: async () => { calls.push('upload'); return 'tok'; }, createDataset: async () => {}, deleteDataset: async () => {}, deleteKernel: async () => {} };
  return fake;
};

// ---- 1. a cloud batch never sends a plan he did not approve ----
test('1. a batch leaves out an AI-voice video whose plan changed while it waited (nothing is uploaded for it)', async () => {
  const v = planVideo({ name: 'fix1-held', fullAi: true, approved: 'hash', settingsPatch: CLOUD });
  const batchId = queueCloudRender(v.db, v.settings, v.id);
  saveAndRender(v.db, v.settings, v.id, words(v), 'He changed words during the delay'); // held: the plan is no longer the approved one
  assert.equal(planApproved(v.pkg()), false);
  const client = kaggle();
  const r = await dispatchBatch({ db: v.db, secrets: noSecrets, settings: v.settings, batchId, client });
  assert.deepEqual(r, { empty: true });
  assert.deepEqual(client.calls, [], 'nothing was uploaded');
  assert.equal(getBatch(v.db, batchId).status, 'done');
  // it is not lost: his OK on the new plan queues the render again
  approveStoryboard(v.db, v.settings, v.id);
  assert.equal(renderJobs(v.db, v.id).filter((j) => j.idempotency_key === `render:${v.version().id}`).length, 1);
});

test('1. a batch keeps an AI-voice video whose approved plan is unchanged (it goes on to the job file)', async () => {
  const v = planVideo({ name: 'fix1-ok', fullAi: true, approved: 'hash', settingsPatch: CLOUD });
  const batchId = queueCloudRender(v.db, v.settings, v.id);
  fs.mkdirSync(`${paths.data}/cloud/${batchId}`, { recursive: true });
  const r = await dispatchBatch({ db: v.db, secrets: noSecrets, settings: v.settings, batchId, client: kaggle() }).catch((err) => ({ threw: err.message }));
  assert.notDeepEqual(r, { empty: true }, 'it was not skipped as held');
});

// ---- 2. an AI-clips video that came back and was changed can be approved again ----
const ltx = (name, approved = 'hash') => planVideo({ name, fullAi: true, aiClipsEngine: 'ltx', approved, noFacts: true });
const suggested = (v) => aiClipChoices(v.db, v.settings, v.id).points.filter((p) => p.suggested && !p.blocked);
const attach = (v, sceneIds) => attachClips({ db: v.db, settings: v.settings, run: { content_id: v.id, version_id: v.version().id }, engine: { label: 'LTX' }, kept: sceneIds.map((sceneId) => ({ sceneId, assetId: `ast_${sceneId}`, shot: 'A quiet desk with a lamp.' })) });
const runRow = (v, status, sceneIds = []) => v.db.run("INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, ?, ?, 'ltx', 'm', ?, ?, ?, ?)", `run_${status}`, v.id, v.version().id, status, JSON.stringify(sceneIds.map((sceneId, i) => ({ sceneId, n: i + 1 }))), nowIso(), nowIso());
const reapprove = async (v) => {
  approveStoryboard(v.db, v.settings, v.id, { skipRender: true });
  return onStoryboardApproved(v.db, v.settings, noSecrets, v.id);
};
const jobsOf = (v, type) => v.db.all('SELECT * FROM jobs WHERE type = ?', type);

test('2. every chosen clip is attached, a word changes, he approves again: the video is made', async () => {
  const v = ltx('fix2-all');
  const first = suggested(v).map((p) => p.sceneId);
  assert.ok(first.length > 0);
  await attach(v, first);
  assert.equal(suggested(v).length, 0, 'every suggested point has its clip');
  runRow(v, 'done', first);
  saveAndRender(v.db, v.settings, v.id, words(v), 'words changed');
  assert.equal(planHeld(v.pkg()), true);
  const r = await reapprove(v);
  assert.equal(r.queued, 'content.render', JSON.stringify(r));
  assert.equal(renderJobs(v.db, v.id).filter((j) => j.idempotency_key === `render:${v.version().id}`).length, 1);
  assert.equal(jobsOf(v, 'aiclips.dispatch').length, 0, 'no new clips asked for');
});

test('2. the run asked for every point but only some came out: approving again renders what is there and does not ask for more', async () => {
  const v = ltx('fix2-some');
  const points = suggested(v).map((p) => p.sceneId);
  assert.ok(points.length >= 2, 'the fixture has two points that may take a clip');
  await attach(v, [points[0]]);
  runRow(v, 'done', points);
  saveAndRender(v.db, v.settings, v.id, layoutChange(v), 'a point moved');
  const r = await reapprove(v);
  assert.equal(r.queued, 'content.render', JSON.stringify(r));
  assert.equal(r.withoutClips, suggested(v).length, 'the answer says how many points have no clip');
  assert.ok(r.withoutClips > 0);
  assert.equal(jobsOf(v, 'aiclips.dispatch').length, 0, 'Kaggle is not asked again without his choice');
});

test('2. clips are still being made: approving waits for them, queues nothing', async () => {
  const v = ltx('fix2-busy');
  runRow(v, 'running');
  saveAndRender(v.db, v.settings, v.id, words(v), 'words changed');
  const r = await reapprove(v);
  assert.equal(r.queued, null);
  assert.ok(r.waitingFor, JSON.stringify(r));
  assert.equal(renderJobs(v.db, v.id).length, 0);
  assert.equal(jobsOf(v, 'aiclips.dispatch').length, 0);
});

test('2. the first approval (no clips asked yet) still asks for the clips', async () => {
  const v = ltx('fix2-first', 'none');
  const r = await reapprove(v).catch((err) => ({ threw: err.message }));
  assert.ok(r.queued === 'aiclips.dispatch' || /Kaggle token/.test(r.error ?? r.threw ?? ''), `it went on to ask for the clips: ${JSON.stringify(r)}`);
  assert.equal(renderJobs(v.db, v.id).length, 0);
});

// ---- 3. held only while the app's own AI voice is what the video uses ----
const asset = (v, kind, id) => v.db.run(
  `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
   VALUES (?, ?, ?, 'x.bin', 'x.bin', ?, 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`, id, v.id, kind, id, nowIso());

test('3. a plan nobody approved holds an AI-voice video, not one that uses his own camera clip', () => {
  const held = planVideo({ name: 'fix3-held', fullAi: true });
  assert.equal(saveAndRender(held.db, held.settings, held.id, held.pkg(), 'x').heldForPlan, true);
  const cam = planVideo({ name: 'fix3-cam', fullAi: true });
  asset(cam, 'presenter_video', 'ast_cam');
  const r = setPresenter(cam.db, cam.settings, cam.id, { mode: 'camera', assetId: 'ast_cam' });
  assert.equal(r.heldForPlan, undefined, JSON.stringify(r));
  assert.equal(renderJobs(cam.db, cam.id).length, 1, 'his own clip is the sound: no approval of a picture plan is asked');
});

test('3. his own narration is not held either (the package cannot name an upload voice: the narration asset is the fact)', () => {
  const own = planVideo({ name: 'fix3-own', fullAi: true });
  asset(own, 'audio_narration', 'ast_voice');
  assert.equal(saveAndRender(own.db, own.settings, own.id, own.pkg(), 'x').heldForPlan, undefined);
  assert.equal(renderJobs(own.db, own.id).length, 1);
});

test('3. the render job itself does not refuse a video that is not AI-voice any more', async () => {
  const { createHandlers } = await import('../src/jobs/handlers.js');
  const own = planVideo({ name: 'fix3-job', fullAi: true });
  asset(own, 'audio_narration', 'ast_voice');
  const handlers = createHandlers({ db: own.db, secrets: noSecrets, getSettings: () => own.settings });
  const r = await handlers['content.render']({ contentId: own.id, force: true }, { job: { id: 'job_x' }, log: () => {} }).catch((err) => ({ threw: err.message }));
  assert.notDeepEqual(r, { held: 'plan' });
});

// ---- 7. starting the AI-voice flow takes an older approval back ----
test('7. starting the AI-voice flow on a video with an older approved plan clears the approval', async () => {
  const v = planVideo({ name: 'fix7', approved: 'old' });
  assert.equal(planApproved(v.pkg()), true, 'it was approved before');
  await startFullAi(v.db, v.settings, noSecrets, v.id, { voiceEngine: 'kokoro', aiClipsEngine: null });
  const after = v.pkg();
  assert.ok(after.fullAi);
  assert.equal(after.storyboard?.approvedAt ?? null, null);
  assert.equal(after.storyboard?.approvedHash, undefined);
  assert.equal(planApproved(after), false);
  assert.equal(planHeld(after), true);
});
