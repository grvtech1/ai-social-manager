// Re-review fixes A-H of the picture-plan hold: which clip run counts, the paths that lose the AI-voice flag, the voice for new
// words, a preview run that returns, Home's list, a batch checked again, the batch list, and the next step of a rendered video.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { aiClipChoices } from '../src/cloud/ai-clips.js';
import { runBack } from '../src/jobs/run-back.js';
import { dispatchBatch, queueCloudRender } from '../src/cloud/batches.js';
import { fullAiNext, onStoryboardApproved, startFullAi } from '../src/content/full-ai.js';
import { PLAN_WAIT, planHeld } from '../src/content/plan-approval.js';
import { saveAndRender, setPresenter } from '../src/content/presenter-actions.js';
import { nextStep } from '../src/content/next-step.js';
import { applyScriptPick } from '../src/scripting/compare-script.js';
import { draftContext, finishPackage, scriptContent } from '../src/scripting/generate.js';
import { skeletonPackage } from '../src/scripting/template.js';
import { speechText } from '../src/media/tts.js';
import { readyToRecord } from '../src/web/api-core.js';
import { nowIso } from '../src/core/util.js';
import { callRoute, planVideo, renderJobs } from './plan-hold-helpers.js';

const noSecrets = { has: () => false, get: async () => null };
const kaggleSecrets = { has: (k) => k === 'kaggle_api_token', get: async () => 'x' };
const layoutChange = (v) => ({ ...v.pkg(), scenes: v.pkg().scenes.map((s) => (s.id === 's2' ? { ...s, layout: s.layout === 'split' ? 'face' : 'split' } : s)) });
const words = (v) => ({ ...v.pkg(), scenes: v.pkg().scenes.map((s) => (s.id === 's2' ? { ...s, narration: `${s.narration} Once more.` } : s)) });
const asset = (v, kind, id, meta = '{}') => v.db.run(
  `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
   VALUES (?, ?, ?, 'x.bin', 'x.bin', ?, 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`, id, v.id, kind, id, nowIso(), meta);
const jobsOf = (v, type) => v.db.all('SELECT * FROM jobs WHERE type = ?', type);
const planGet = async (v) => {
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: noSecrets, getSettings: () => v.settings });
  return (await callRoute(router, 'GET', `/api/content/${v.id}/storyboard`)).data;
};

// ---- A. only a finished, real run for this script counts; the plan and the action say the same ----
const ltx = (name) => planVideo({ name, fullAi: true, aiClipsEngine: 'ltx', approved: 'hash', noFacts: true });
const suggested = (v) => aiClipChoices(v.db, v.settings, v.id).points.filter((p) => p.suggested && !p.blocked).map((p) => p.sceneId);
const addRun = (v, { status, preview = false, scenes }) => v.db.run(
  "INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, ?, ?, 'ltx', 'm', ?, ?, ?, ?)",
  `run_${status}_${preview}_${scenes.join('')}`, v.id, v.version().id, status, JSON.stringify(scenes.map((sceneId, i) => ({ sceneId, n: i + 1, ...(preview ? { preview: true } : {}) }))), nowIso(), nowIso());

const CASES = [
  ['a preview-only run', (v, [first]) => addRun(v, { status: 'done', preview: true, scenes: [first] }), 'ask'],
  ['a failed run', (v, [first]) => addRun(v, { status: 'failed', scenes: [first] }), 'ask'],
  ['a cancelled run', (v, [first]) => addRun(v, { status: 'cancelled', scenes: [first] }), 'ask'],
  ['a finished run for an older script (its points are not in this one)', (v) => addRun(v, { status: 'done', scenes: ['gone1'] }), 'ask'],
];
for (const [name, setup, expected] of CASES) {
  test(`A. ${name}: the plan says the clips are asked for again, and approving does ask`, async () => {
    const v = ltx('fixA');
    const points = suggested(v);
    assert.ok(points.length >= 2);
    setup(v, points);
    const after = (await planGet(v)).plan.afterApprove;
    assert.deepEqual([after.renders, after.aiClips?.count], [false, points.length], JSON.stringify(after));
    const r = await onStoryboardApproved(v.db, v.settings, kaggleSecrets, v.id);
    assert.equal(r.queued, 'aiclips.dispatch', `${expected}: ${JSON.stringify(r)}`);
    assert.equal(renderJobs(v.db, v.id).length, 0, 'no video is made without the clips');
  });
}

test('A. a finished real run whose clips are in this script: the plan says the video is made, and approving makes it', async () => {
  const v = ltx('fixA-done');
  const points = suggested(v);
  await attachClips({ db: v.db, settings: v.settings, run: { content_id: v.id, version_id: v.version().id }, engine: { label: 'LTX' }, kept: [{ sceneId: points[0], assetId: 'ast_a', shot: 'A quiet desk.' }] });
  addRun(v, { status: 'done', scenes: points }); // the run asked for every point; one clip came out
  saveAndRender(v.db, v.settings, v.id, layoutChange(v), 'a point moved');
  const after = (await planGet(v)).plan.afterApprove;
  assert.deepEqual([after.renders, after.aiClips, after.withoutClips], [true, null, suggested(v).length], JSON.stringify(after));
  assert.ok(after.withoutClips > 0);
  const { approveStoryboard } = await import('../src/content/storyboard-job.js');
  approveStoryboard(v.db, v.settings, v.id, { skipRender: true });
  const r = await onStoryboardApproved(v.db, v.settings, kaggleSecrets, v.id);
  assert.deepEqual([r.queued, r.withoutClips], ['content.render', after.withoutClips]);
});

// ---- B. a new script, a picked draft: the AI-voice flag stays while the app's voice speaks ----
test('B1. a photo presenter is still the app\'s voice: a new script stays held; a camera clip is not', async () => {
  const v = planVideo({ name: 'fixB1', fullAi: true, approved: 'hash' });
  asset(v, 'presenter_photo', 'ast_photo');
  setPresenter(v.db, v.settings, v.id, { mode: 'photo', assetId: 'ast_photo' });
  assert.equal(v.pkg().presenter.mode, 'photo');
  assert.ok(v.pkg().fullAi, 'the video is still AI-voice with a photo');
  await scriptContent({ db: v.db, secrets: noSecrets, settings: v.settings, contentId: v.id });
  assert.ok(v.pkg().fullAi, 'the new script kept the flag');
  assert.equal(planHeld(v.pkg()), true);
  const cam = planVideo({ name: 'fixB1-cam', fullAi: true, approved: 'hash' });
  asset(cam, 'presenter_video', 'ast_cam');
  setPresenter(cam.db, cam.settings, cam.id, { mode: 'camera', assetId: 'ast_cam' });
  await scriptContent({ db: cam.db, secrets: noSecrets, settings: cam.settings, contentId: cam.id });
  assert.equal(cam.pkg().fullAi, undefined, 'his own camera is the voice: not an AI-voice video');
});

test('B2. a draft made before "start full AI" and picked after it is an AI-voice video held for the plan', async () => {
  const v = planVideo({ name: 'fixB2' });
  const ctx = draftContext(v.db, v.settings, v.id);
  const payload = finishPackage(v.db, v.settings, ctx, skeletonPackage(ctx.item.title, v.settings, ctx.seriesId));
  assert.equal(payload.fullAi, undefined);
  await startFullAi(v.db, v.settings, noSecrets, v.id, { voiceEngine: 'kokoro', aiClipsEngine: null });
  const r = applyScriptPick({ db: v.db, settings: v.settings, run: { content_id: v.id, entries: [] }, entry: { label: 'A', provider: 'x', model: 'y', output: { payload } } });
  assert.equal(r.waitingFor, PLAN_WAIT);
  assert.ok(v.pkg().fullAi && v.pkg().voice?.engine === 'kokoro');
  assert.equal(renderJobs(v.db, v.id).length, 0);
});

test('B2. a draft made for an AI-voice video and picked after he gave his own narration renders as his own voice', () => {
  const v = planVideo({ name: 'fixB2-own', fullAi: true, approved: 'hash' });
  const ctx = draftContext(v.db, v.settings, v.id);
  const payload = finishPackage(v.db, v.settings, ctx, skeletonPackage(ctx.item.title, v.settings, ctx.seriesId));
  assert.ok(payload.fullAi);
  asset(v, 'audio_narration', 'ast_own');
  const r = applyScriptPick({ db: v.db, settings: v.settings, run: { content_id: v.id, entries: [] }, entry: { label: 'A', provider: 'x', model: 'y', output: { payload } } });
  assert.equal(r.waitingFor, null);
  assert.equal(v.pkg().fullAi, undefined);
});

// ---- C. the voice of a new script: engine only, never a pin to the old sound; a voice run waits for his OK ----
test('C1. a new script keeps the voice engine and settings, not the pin to an old sound file', async () => {
  const v = planVideo({ name: 'fixC1', fullAi: true, approved: 'hash', voice: { engine: 'kokoro', narrationAssetId: 'ast_old_voice' } });
  assert.equal(v.pkg().voice.narrationAssetId, 'ast_old_voice');
  await scriptContent({ db: v.db, secrets: noSecrets, settings: v.settings, contentId: v.id });
  assert.deepEqual(v.pkg().voice, { engine: 'kokoro' });
});

const fingerprint = (pkg) => crypto.createHash('sha256').update(pkg.scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n')).digest('hex');

test('C2. a voice made on Kaggle for the old words: the plan says approving makes a new voice first; nothing starts before his OK; the video follows the voice', async () => {
  const v = planVideo({ name: 'fixC2', fullAi: true, approved: 'none', voice: { engine: 'indicf5' } });
  const before = await planGet(v);
  assert.equal(before.plan.afterApprove.voice?.leavesPc, true, JSON.stringify(before.plan.afterApprove));
  assert.equal(v.db.get('SELECT COUNT(*) AS n FROM voice_runs').n, 0, 'nothing is started by reading the plan');
  const { approveStoryboard } = await import('../src/content/storyboard-job.js');
  approveStoryboard(v.db, v.settings, v.id, { skipRender: true });
  const r = await onStoryboardApproved(v.db, v.settings, kaggleSecrets, v.id);
  assert.equal(r.queued, 'voice.run', JSON.stringify(r));
  assert.equal(v.db.get('SELECT COUNT(*) AS n FROM voice_runs').n, 1);
  assert.equal(renderJobs(v.db, v.id).length, 0);
  // the voice comes back for these words: the approval goes on by itself
  asset(v, 'voice_narration', 'ast_new', JSON.stringify({ narrationFingerprint: fingerprint(v.pkg()) }));
  const next = await fullAiNext({ db: v.db, secrets: kaggleSecrets, settings: v.settings, contentId: v.id, step: 'voice_done', runId: v.db.get('SELECT id FROM voice_runs').id, ok: true });
  assert.equal(next.queued, 'content.render', JSON.stringify(next));
  assert.equal(jobsOf(v, 'content.storyboard').length, 0, 'the approved plan is not made again');
});

// ---- D. a run that returns (preview, failed) while the plan is approved and unrendered ----
test('D. approving while a preview run goes waits; when the preview ends the approval goes on once', async () => {
  const v = ltx('fixD');
  const points = suggested(v);
  addRun(v, { status: 'running', preview: true, scenes: [points[0]] });
  const wait = await onStoryboardApproved(v.db, v.settings, kaggleSecrets, v.id);
  assert.deepEqual([wait.queued, typeof wait.waitingFor], [null, 'string']);
  const runId = 'run_running_true_' + points[0];
  v.db.run("UPDATE ai_clip_runs SET status = 'done'");
  runBack(v.db, { contentId: v.id, kind: 'clips', runId, ok: true }); // the preview ends
  const back = jobsOf(v, 'fullai.next').filter((j) => JSON.parse(j.payload_json).step === 'clips_back');
  assert.equal(back.length, 1, 'one continuation for the run that returned');
  const r = await fullAiNext({ db: v.db, secrets: kaggleSecrets, settings: v.settings, contentId: v.id, step: 'clips_back', runId, ok: true });
  assert.equal(r.queued, 'aiclips.dispatch', JSON.stringify(r));
});

// ---- E. Home's "ready to record" ----
test('E. a video held for its picture plan is not a video to record; one waiting for a recording still is', () => {
  const v = planVideo({ name: 'fixE', fullAi: true });
  saveAndRender(v.db, v.settings, v.id, v.pkg(), 'x');
  assert.equal(v.db.get('SELECT state_reason FROM content_items WHERE id = ?', v.id).state_reason, `Waiting for ${PLAN_WAIT}`);
  assert.equal(readyToRecord(v.db).count, 0);
  v.db.run("UPDATE content_items SET state_reason = 'Waiting for your voice recording' WHERE id = ?", v.id);
  assert.equal(readyToRecord(v.db).count, 1);
});

// ---- F, G. a batch checks again after its awaits; a video left out leaves the batch's list ----
const CLOUD = { cloud: { enabled: true, batchDelayMinutes: 0, maxWaitMinutes: 30, fallbackToLaptop: false }, production: { timing: { method: 'deepgram' } } };
const client = () => ({ calls: [], whoami: async () => 'tester', uploadFile: async () => 'tok', createDataset: async () => {}, deleteDataset: async () => {}, deleteKernel: async () => {} });

test('F. a change made while the batch waits on its first awaits still keeps the video out', async () => {
  const v = planVideo({ name: 'fixF', fullAi: true, approved: 'hash', settingsPatch: CLOUD });
  const batchId = queueCloudRender(v.db, v.settings, v.id);
  let changed = false;
  const secrets = { has: (k) => { if (k === 'deepgram_api_key' && !changed) { changed = true; saveAndRender(v.db, v.settings, v.id, words(v), 'He changed words while the batch was being sent'); } return false; }, get: async () => null };
  const c = client();
  const r = await dispatchBatch({ db: v.db, secrets, settings: v.settings, batchId, client: c });
  assert.equal(changed, true, 'the change happened inside the await');
  assert.deepEqual(r, { empty: true });
});

test('G. a video left out of a batch is not in the batch\'s list (the list must not show it as being made)', async () => {
  const v = planVideo({ name: 'fixG', fullAi: true, approved: 'hash', settingsPatch: CLOUD });
  const batchId = queueCloudRender(v.db, v.settings, v.id);
  saveAndRender(v.db, v.settings, v.id, words(v), 'changed');
  await dispatchBatch({ db: v.db, secrets: noSecrets, settings: v.settings, batchId, client: client() });
  assert.deepEqual(JSON.parse(v.db.get('SELECT content_ids_json FROM cloud_batches WHERE id = ?', batchId).content_ids_json), []);
});

// ---- H. a rendered video under review is told to review, not to look at the plan ----
test('H. the next step of a video in review is the review even when its plan was never approved', () => {
  const item = { state: 'review_required', state_reason: null };
  const next = nextStep({ item, recordingNeeded: null, planHeld: true, render: { id: 'r1' }, qc: null });
  assert.notEqual(next.action, 'plan', JSON.stringify(next));
  assert.equal(nextStep({ item: { state: 'scripted' }, recordingNeeded: null, planHeld: true }).action, 'plan');
});

