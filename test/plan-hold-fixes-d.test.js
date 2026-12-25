// Third re-review of the picture-plan hold: ONE rule for what approving starts (approval-step.js nextStep), used by the plan's words,
// the approve route and the runs that come back. Everything here goes through the real routes and the real fullai.next handler;
// only the Kaggle runs are fake (rows that "come back" by the same runBack call the real runs make).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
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

import { addRun, asset, attach, count, drain, fingerprint, get, kaggleSecrets, points, press, pressRaw, rig, settle, totals } from './plan-hold-rig.js';

// ---- the decision table: presenter x voice engine x clips engine x clip state, through the real routes ----
const STATES = ['none', 'previewAll', 'previewSome', 'realAll', 'failed', 'cancelled', 'handMadeRunning', 'previewRunning', 'earlierScript'];
const SEED = {
  none: () => {},
  previewAll: async (r, pts) => { await attach(r, pts); addRun(r, { status: 'done', preview: true, scenes: pts }); },
  previewSome: async (r, pts) => { await attach(r, [pts[0]]); addRun(r, { status: 'done', preview: true, scenes: [pts[0]] }); },
  realAll: async (r, pts) => { await attach(r, pts); addRun(r, { status: 'done', scenes: pts }); },
  failed: (r, pts) => addRun(r, { status: 'failed', scenes: [pts[0]] }),
  cancelled: (r, pts) => addRun(r, { status: 'cancelled', scenes: [pts[0]] }),
  // a run he or the app started that this approval did not: Approve is refused while it goes
  handMadeRunning: (r, pts) => addRun(r, { status: 'running', scenes: [pts[0]] }),
  previewRunning: (r, pts) => addRun(r, { status: 'running', preview: true, scenes: [pts[0]] }),
  // a finished real run for an EARLIER script: the new draft reuses the scene ids s1, s2 ... with other words
  earlierScript: (r, pts) => {
    addRun(r, { status: 'done', scenes: pts });
    addVersion(r.db, r.id, { ...r.pkg(), scenes: r.pkg().scenes.map((s) => ({ ...s, narration: `${s.narration} This is a new script.` })) }, { createdBy: 'test' });
  },
};
// What approving starts, written out per clip state: the step when the app makes an indicf5 voice that is not there yet, the step otherwise,
// and how many points are asked for a clip (all of them, none, or all but the one that has its clip).
const PLAIN = {
  none: { voice: 'voice', other: 'clips', asked: 'all' },
  previewAll: { voice: 'voice', other: 'render', asked: 'none' },
  previewSome: { voice: 'voice', other: 'clips', asked: 'rest' },
  realAll: { voice: 'voice', other: 'render', asked: 'none' },
  failed: { voice: 'voice', other: 'clips', asked: 'all' },
  cancelled: { voice: 'voice', other: 'clips', asked: 'all' },
  earlierScript: { voice: 'voice', other: 'clips', asked: 'all' },
};
function decide({ presenter, engine, clips, state, n }) {
  const voice = ['none', 'photo'].includes(presenter) && engine === 'indicf5';
  if (!clips) return { step: voice ? 'voice' : 'render', wanted: 0 };
  return { step: voice ? PLAIN[state].voice : PLAIN[state].other, wanted: { all: n, none: 0, rest: n - 1 }[PLAIN[state].asked] };
}

const ROWS = [];
for (const presenter of ['none', 'photo', 'camera', 'own']) {
  for (const engine of ['kokoro', 'indicf5']) {
    ROWS.push({ presenter, engine, clips: false, state: 'none' });
    for (const state of STATES) ROWS.push({ presenter, engine, clips: true, state });
  }
}

for (const base of ROWS) {
  test(`table: ${base.presenter} / voice ${base.engine} / clips ${base.clips ? base.state : 'off'}`, async () => {
    const row = { ...base };
    const r = rig({ name: 'tableD', ...row });
    const pts = row.clips ? points(r) : [];
    assert.ok(!row.clips || pts.length >= 3, 'the video has points to clip');
    await SEED[row.state](r, pts);
    r.db.run("DELETE FROM jobs WHERE type = 'content.render'");
    if (['handMadeRunning', 'previewRunning'].includes(row.state)) {
      // Approve is refused while a run it did not start goes: the words say which, nothing is saved or queued, before and after it ends
      const words = row.state === 'previewRunning' ? 'A preview is being made. Approve the plan when it is back.' : 'AI clips are being made. Approve the plan when they are back.';
      const before = totals(r);
      assert.equal((await get(r)).plan.blocked, words);
      for (let i = 0; i < 2; i += 1) {
        const refused = await pressRaw(r);
        assert.deepEqual([refused.status, refused.error?.message], [409, words]);
      }
      assert.deepEqual([totals(r), (await get(r)).storyboard.approvedAt], [before, null]);
      const foreign = r.db.get("SELECT id FROM ai_clip_runs WHERE id LIKE 'seed_%'").id;
      r.db.run("UPDATE ai_clip_runs SET status = 'cancelled' WHERE id = ?", foreign);
      runBack(r.db, { contentId: r.id, kind: 'clips', runId: foreign, ok: false });
      await drain(r);
      assert.deepEqual([totals(r), (await get(r)).storyboard.approvedAt, (await get(r)).plan.blocked], [before, null, null]);
      row.state = 'none'; // ended: the same video as one that never had a run
    }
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
