// Third re-review of the picture-plan hold: ONE rule for what approving starts (approval-step.js nextStep), used by the plan's words,
// the approve route and the runs that come back. Everything here goes through the real routes and the real fullai.next handler;
// only the Kaggle runs are fake (rows that "come back" by the same runBack call the real runs make).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { runBack } from '../src/jobs/run-back.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { aiClipChoices, cancelClipRun, queueAiClips } from '../src/cloud/ai-clips.js';
import { dispatchBatch, queueCloudRender } from '../src/cloud/batches.js';
import { CLIPS_WAIT, planHeld } from '../src/content/plan-approval.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { setPresenter } from '../src/content/presenter-actions.js';
import { applyScriptPick } from '../src/scripting/compare-script.js';
import { draftContext, finishPackage } from '../src/scripting/generate.js';
import { skeletonPackage } from '../src/scripting/template.js';
import { speechText } from '../src/media/tts.js';
import { nowIso } from '../src/core/util.js';
import { callRoute, planVideo, renderJobs } from './plan-hold-helpers.js';

const kaggleSecrets = { has: (k) => k === 'kaggle_api_token', get: async () => 'x' };
const fingerprint = (pkg) => crypto.createHash('sha256').update(pkg.scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n')).digest('hex');
const count = (v, table) => v.db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
const asset = (v, kind, id, meta = '{}') => v.db.run(
  `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
   VALUES (?, ?, ?, 'x.bin', 'x.bin', ?, 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`, id, v.id, kind, id, nowIso(), meta);
const addRun = (v, { status, preview = false, scenes }) => v.db.run(
  "INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, ?, ?, 'ltx', 'm', ?, ?, ?, ?)",
  `seed_${status}_${preview}_${scenes.join('')}`, v.id, v.version().id, status, JSON.stringify(scenes.map((sceneId, i) => ({ sceneId, n: i + 1, ...(preview ? { preview: true } : {}) }))), nowIso(), nowIso());
const attach = (v, scenes, id = 'run_none') => attachClips({ db: v.db, settings: v.settings, run: { id, content_id: v.id, version_id: v.version().id }, engine: { label: 'LTX' }, kept: scenes.map((sceneId) => ({ sceneId, assetId: `ast_${sceneId}`, shot: 'A quiet wooden desk with a small lamp and an open notebook, seen from above.' })) });

/** A video, its real routes and its real job handlers. `presenter`: none | photo | camera | own (his own narration). */
function rig({ name, presenter = 'none', engine = 'kokoro', clips = false, approved = 'none' }) {
  const v = planVideo({ name, fullAi: true, aiClipsEngine: clips ? 'ltx' : null, approved, voice: { engine }, noFacts: true });
  if (presenter === 'photo' || presenter === 'camera') {
    addVersion(v.db, v.id, { ...v.pkg(), presenter: { mode: presenter, assetId: 'ast_presenter' } }, { createdBy: 'test' });
  }
  if (presenter === 'own') asset(v, 'audio_narration', 'ast_own');
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: kaggleSecrets, getSettings: () => v.settings });
  const handlers = createHandlers({ db: v.db, secrets: kaggleSecrets, getSettings: () => v.settings });
  return { ...v, router, handlers };
}
const get = async (r) => (await callRoute(r.router, 'GET', `/api/content/${r.id}/storyboard`)).data;
const press = async (r) => (await callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId })).data;
const totals = (r) => ({ voice: count(r, 'voice_runs'), clips: count(r, 'ai_clip_runs'), renders: renderJobs(r.db, r.id).length });
const points = (r) => aiClipChoices(r.db, r.settings, r.id).points.filter((p) => p.suggested && !p.blocked).map((p) => p.sceneId);

/** Runs the press started "come back" (made, or failed) and the fullai.next jobs they leave are run by the real handler, until nothing moves. */
async function settle(r, { ok = true } = {}) {
  for (let round = 0; round < 8; round += 1) {
    let moved = false;
    for (const run of r.db.all("SELECT * FROM voice_runs WHERE status = 'queued'")) {
      if (ok) asset(r, 'voice_narration', `ast_voice_${run.id}`, JSON.stringify({ narrationFingerprint: fingerprint(r.pkg()) }));
      r.db.run('UPDATE voice_runs SET status = ? WHERE id = ?', ok ? 'done' : 'failed', run.id);
      runBack(r.db, { contentId: r.id, kind: 'voice', runId: run.id, ok });
      moved = true;
    }
    for (const run of r.db.all("SELECT * FROM ai_clip_runs WHERE status IN ('queued', 'running')")) {
      if (ok) await attach(r, JSON.parse(run.tasks_json).map((t) => t.sceneId).filter((id) => !r.pkg().scenes.find((s) => s.id === id)?.broll), run.id);
      r.db.run('UPDATE ai_clip_runs SET status = ? WHERE id = ?', ok ? 'done' : 'failed', run.id);
      runBack(r.db, { contentId: r.id, kind: 'clips', runId: run.id, ok });
      moved = true;
    }
    for (const job of r.db.all("SELECT * FROM jobs WHERE type = 'fullai.next' AND status = 'queued'")) {
      await r.handlers['fullai.next'](JSON.parse(job.payload_json), { log() {} });
      r.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
      moved = true;
    }
    if (!moved) return;
  }
}

// ---- the decision table: presenter x voice engine x clips engine x clip state, through the real routes ----
const STATES = ['none', 'previewAll', 'previewSome', 'realAll', 'failed', 'cancelled', 'running'];
const SEED = {
  none: () => {},
  previewAll: async (r, pts) => { await attach(r, pts); addRun(r, { status: 'done', preview: true, scenes: pts }); },
  previewSome: async (r, pts) => { await attach(r, [pts[0]]); addRun(r, { status: 'done', preview: true, scenes: [pts[0]] }); },
  realAll: async (r, pts) => { await attach(r, pts); addRun(r, { status: 'done', scenes: pts }); },
  failed: (r, pts) => addRun(r, { status: 'failed', scenes: [pts[0]] }),
  cancelled: (r, pts) => addRun(r, { status: 'cancelled', scenes: [pts[0]] }),
  running: (r, pts) => addRun(r, { status: 'running', scenes: [pts[0]] }),
};
/** The answer, written from the review's rules and not from the code: what approving starts first, and how many points it asks a clip for. */
function decide({ presenter, engine, clips, state, n }) {
  const appVoice = presenter === 'none' || presenter === 'photo';
  const wanted = !clips ? 0 : { none: n, previewAll: 0, previewSome: n - 1, realAll: 0, failed: n, cancelled: n, running: n }[state];
  if (clips && state === 'running') return { step: 'wait', wanted };
  if (appVoice && engine === 'indicf5') return { step: 'voice', wanted };
  return { step: clips && wanted > 0 ? 'clips' : 'render', wanted };
}

const ROWS = [];
for (const presenter of ['none', 'photo', 'camera', 'own']) {
  for (const engine of ['kokoro', 'indicf5']) {
    ROWS.push({ presenter, engine, clips: false, state: 'none' });
    for (const state of STATES) ROWS.push({ presenter, engine, clips: true, state });
  }
}

for (const row of ROWS) {
  test(`table: ${row.presenter} / voice ${row.engine} / clips ${row.clips ? row.state : 'off'}`, async () => {
    const r = rig({ name: 'tableD', ...row });
    const pts = row.clips ? points(r) : [];
    assert.ok(!row.clips || pts.length >= 3, 'the video has points to clip');
    await SEED[row.state](r, pts);
    r.db.run("DELETE FROM jobs WHERE type = 'content.render'");
    const want = decide({ ...row, n: pts.length });
    const seeded = totals(r);

    // 1. the words the plan says
    const after = (await get(r)).plan.afterApprove;
    const said = JSON.stringify(after);
    // a new voice is said whenever the video will need one: first, or after the run it waits for
    if (['none', 'photo'].includes(row.presenter) && row.engine === 'indicf5') assert.equal(after.voice?.leavesPc, true, said);
    else assert.equal(after.voice, undefined, said);
    if (want.step === 'wait') assert.deepEqual([after.renders, after.waitsFor], [false, CLIPS_WAIT], said);
    else if (want.step === 'render') assert.deepEqual([after.renders, after.aiClips, after.waitsFor], [true, null, null], said);
    else assert.deepEqual([after.renders, after.waitsFor], [false, null], said);
    if (want.step === 'clips' || (want.step === 'voice' && want.wanted > 0)) assert.equal(after.aiClips?.count, want.wanted, said);
    if (want.step === 'render' && row.clips) assert.equal(after.withoutClips, 0, said);

    // 2. the first press starts the one thing, and nothing else
    const first = await press(r);
    const t1 = totals(r);
    assert.deepEqual([t1.voice - seeded.voice, t1.clips - seeded.clips, t1.renders], [want.step === 'voice' ? 1 : 0, want.step === 'clips' ? 1 : 0, want.step === 'render' ? 1 : 0], `${want.step}: ${JSON.stringify(first)}`);
    if (want.step === 'clips') {
      const asked = JSON.parse(r.db.get("SELECT tasks_json FROM ai_clip_runs WHERE id NOT LIKE 'seed_%'").tasks_json).map((t) => t.sceneId);
      assert.deepEqual(asked.sort(), points(r).sort(), 'only the points that have no clip are asked for');
    }

    // 3. a second press starts nothing more (and says what it waits for, no error)
    const second = await press(r);
    assert.deepEqual(totals(r), t1, JSON.stringify(second));
    assert.equal(second.error, undefined, JSON.stringify(second));

    // 4. the runs come back: one chain, one press, exactly one video
    await settle(r);
    const end = totals(r);
    assert.equal(end.renders, 1, `one video made: ${JSON.stringify(end)}`);
    assert.equal(end.voice - seeded.voice, ['none', 'photo'].includes(row.presenter) && row.engine === 'indicf5' ? 1 : 0, `one voice run for one press: ${JSON.stringify(end)}`);
    assert.ok(end.clips - seeded.clips <= 1, `one press asked Kaggle at most once for clips: ${JSON.stringify(end)}`);
    assert.equal(planHeld(r.pkg()), false);
  });
}

// ---- the eight sequences of the review, by name ----
test('1. a voice made on Kaggle, no AI clips engine: GET says a new voice first, and approving starts exactly that voice run (no render)', async () => {
  const r = rig({ name: 'seq1', engine: 'indicf5' });
  assert.equal((await get(r)).plan.afterApprove.voice?.engine, 'indicf5');
  const answer = await press(r);
  assert.deepEqual([answer.queued, totals(r)], ['voice.run', { voice: 1, clips: 0, renders: 0 }]);
});

test('2. full AI, compare drafts, switch to a camera clip, pick a draft: the camera clip stays, nothing is held or made as an AI video', async () => {
  const r = rig({ name: 'seq2', approved: 'hash' });
  const ctx = draftContext(r.db, r.settings, r.id);
  const payload = finishPackage(r.db, r.settings, ctx, skeletonPackage(ctx.item.title, r.settings, ctx.seriesId));
  assert.ok(payload.fullAi && payload.presenter.mode === 'none');
  asset(r, 'presenter_video', 'ast_cam');
  setPresenter(r.db, r.settings, r.id, { mode: 'camera', assetId: 'ast_cam' });
  applyScriptPick({ db: r.db, settings: r.settings, run: { content_id: r.id, entries: [] }, entry: { label: 'A', provider: 'x', model: 'y', output: { payload } } });
  assert.deepEqual([r.pkg().presenter.mode, r.pkg().presenter.assetId, r.pkg().fullAi], ['camera', 'ast_cam', undefined]);
});

test('3. an approved video whose real clip run failed: a preview queued and cancelled later starts NO new Kaggle run', async () => {
  const r = rig({ name: 'seq3', clips: true });
  const pts = points(r);
  assert.equal((await press(r)).queued, 'aiclips.dispatch');
  await settle(r, { ok: false });
  assert.equal((await get(r)).plan.failed, 'clips');
  const before = count(r, 'ai_clip_runs');
  const preview = queueAiClips(r.db, r.settings, kaggleSecrets, r.id, [{ sceneId: pts[0], shot: 'A quiet wooden desk with a small lamp and an open notebook, seen from above.' }], { engine: 'ltx', preview: true });
  cancelClipRun(r.db, preview.id);
  await settle(r);
  assert.equal(count(r, 'ai_clip_runs'), before + 1, 'only the preview run exists');
  assert.equal(renderJobs(r.db, r.id).length, 0);
});

test('3b. an approval that waits for no run: a cancelled preview run does not ask for clips by itself', async () => {
  const r = rig({ name: 'seq3b', clips: true, approved: 'hash' });
  addRun(r, { status: 'failed', scenes: [points(r)[0]] });
  const preview = queueAiClips(r.db, r.settings, kaggleSecrets, r.id, [{ sceneId: points(r)[1], shot: 'A quiet wooden desk with a small lamp and an open notebook, seen from above.' }], { engine: 'ltx', preview: true });
  cancelClipRun(r.db, preview.id);
  await settle(r);
  assert.deepEqual([count(r, 'ai_clip_runs'), renderJobs(r.db, r.id).length], [2, 0]);
});

test('4. previews on every point, then approve: the video is made (not "waiting for visuals"); previews on one point: the rest are asked for, and the words say so', async () => {
  const all = rig({ name: 'seq4a', clips: true });
  await SEED.previewAll(all, points(all));
  const a = await press(all);
  assert.deepEqual([a.queued, a.waitingFor], ['content.render', undefined], JSON.stringify(a));
  const some = rig({ name: 'seq4b', clips: true });
  const pts = points(some);
  await SEED.previewSome(some, pts);
  assert.equal((await get(some)).plan.afterApprove.aiClips.count, pts.length - 1);
  assert.equal((await get(some)).plan.afterApprove.aiClips.again, undefined, 'a preview is not "asked before and none came out"');
});

test('5. the words change while the voice is made: the voice coming back does not make a new plan, nothing renders, no clips are asked', async () => {
  const r = rig({ name: 'seq5', engine: 'indicf5', clips: true });
  assert.equal((await press(r)).queued, 'voice.run');
  const changed = r.pkg().scenes.map((s, i) => (i === 1 ? { ...s, narration: `${s.narration} And one more thing.` } : s));
  addVersion(r.db, r.id, { ...r.pkg(), scenes: changed }, { createdBy: 'test' });
  await settle(r);
  const sb = r.db.all("SELECT * FROM jobs WHERE type = 'content.storyboard'");
  assert.deepEqual([sb.length, totals(r)], [0, { voice: 1, clips: 0, renders: 0 }]);
  assert.equal(planHeld(r.pkg()), true);
});

test('6. a former AI video now on his camera clip: approving starts no voice run', async () => {
  const r = rig({ name: 'seq6', presenter: 'camera', engine: 'indicf5' });
  await press(r);
  assert.equal(count(r, 'voice_runs'), 0);
});

test('7. the voice run fails: the approval is taken back, the plan says so, Approve is back, nothing is retried by itself, and a new press tries once more', async () => {
  const r = rig({ name: 'seq7', engine: 'indicf5' });
  await press(r);
  await settle(r, { ok: false });
  const plan = (await get(r)).plan;
  assert.deepEqual([plan.approved, plan.failed, (await get(r)).storyboard.approvedAt], [false, 'voice', null]);
  assert.equal(count(r, 'voice_runs'), 1, 'no second try by itself');
  assert.equal((await press(r)).queued, 'voice.run');
  assert.equal(count(r, 'voice_runs'), 2);
  assert.equal((await get(r)).plan.failed, null);
});

test('8. a second press while the voice run is active answers that it waits (no "already active" error), and starts nothing', async () => {
  const r = rig({ name: 'seq8', engine: 'indicf5' });
  await press(r);
  const again = await press(r);
  assert.deepEqual([again.queued, again.waitingFor, again.error, count(r, 'voice_runs')], [null, 'the new voice', undefined, 1]);
});

test('F. the plan changes while the job file is being made: that video is left out of the file and nothing is uploaded', async () => {
  const CLOUD = { cloud: { enabled: true, batchDelayMinutes: 0, maxWaitMinutes: 30, fallbackToLaptop: false }, production: { timing: { method: 'deepgram' } } };
  const v = planVideo({ name: 'seqF', fullAi: true, approved: 'hash', settingsPatch: CLOUD });
  const batchId = queueCloudRender(v.db, v.settings, v.id);
  let passes = 0; // the batch looks at its videos twice before the job file is made; the change comes after that, while the file is made
  let armed = true;
  const db = new Proxy(v.db, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      return (...args) => {
        if (prop === 'get' && /^SELECT state, current_version_id FROM content_items/.test(args[0])) passes += 1;
        if (passes >= 2 && armed && prop === 'get' && /FROM assets/.test(args[0])) {
          armed = false;
          addVersion(target, v.id, { ...currentVersion(target, v.id).package, scenes: v.pkg().scenes.map((s, i) => (i === 1 ? { ...s, narration: `${s.narration} Once more.` } : s)) }, { createdBy: 'test' });
        }
        return value.apply(target, args);
      };
    },
  });
  let uploads = 0;
  const client = { whoami: async () => 'tester', uploadFile: async () => { uploads += 1; return 'tok'; }, createDataset: async () => {}, deleteDataset: async () => {}, deleteKernel: async () => {} };
  const r = await dispatchBatch({ db, secrets: { has: () => false, get: async () => null }, settings: v.settings, batchId, client });
  assert.equal(armed, false, 'the change happened while the file was being made');
  assert.deepEqual([r, uploads], [{ empty: true }, 0]);
});

test('chain: approve -> the voice run returns -> the clips run returns -> exactly one video, one voice run, one clips run', async () => {
  const r = rig({ name: 'chain', engine: 'indicf5', clips: true });
  assert.equal((await press(r)).queued, 'voice.run');
  assert.deepEqual(totals(r), { voice: 1, clips: 0, renders: 0 });
  await settle(r);
  assert.deepEqual(totals(r), { voice: 1, clips: 1, renders: 1 });
  assert.equal(r.pkg().storyboard.waiting.kind, 'clips');
});

test('9. a run that is still closing down when its fullai.next job runs is not a run to wait for: the approval goes on', async () => {
  const r = rig({ name: 'seq9', engine: 'indicf5' });
  await press(r);
  const run = r.db.get('SELECT id FROM voice_runs');
  asset(r, 'voice_narration', 'ast_voice_late', JSON.stringify({ narrationFingerprint: fingerprint(r.pkg()) }));
  runBack(r.db, { contentId: r.id, kind: 'voice', runId: run.id, ok: true }); // the run's status is still 'queued' (its clean-up is not over)
  await settle(r);
  assert.deepEqual(totals(r), { voice: 1, clips: 0, renders: 1 });
});
