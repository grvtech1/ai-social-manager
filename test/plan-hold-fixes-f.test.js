// Review 6 of the picture plan: an approval waits only while its plan is the one he approved; a restore takes back only the approvals
// that really lose something; a preview or a hand-made run is not started while an approval waits; a stuck voice run can be stopped.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelVoiceRun } from '../src/cloud/voice-runs.js';
import { saveAndRender } from '../src/content/presenter-actions.js';
import { clip } from '../src/looks/adapters/clip.js';
import { registerAiClips } from '../src/web/api-aiclips.js';
import { runBack } from '../src/jobs/run-back.js';
import { callRoute, versionCount } from './plan-hold-helpers.js';
import { asset, drain, finishVideo, fingerprint, get, kaggleSecrets, points, press, pressRaw, publishState, restoreEndsRunsForTest, rig, settle, totals } from './plan-hold-rig.js';

const SHOT = 'A quiet wooden desk with a small lamp and an open notebook.';
const VOICE_GOING = 'The voice is being made. Approve the plan when it is back.';
const CLIPS_GOING = 'AI clips are being made. Approve the plan when they are back.';
const APPROVED_GOING = 'The video you approved is being made. Try again when it is ready.';
const layoutChange = (r) => saveAndRender(r.db, r.settings, r.id, { ...r.pkg(), scenes: r.pkg().scenes.map((s) => (s.id === 's2' ? { ...s, layout: s.layout === 'split' ? 'face' : 'split' } : s)) }, 'a point moved');
const withClipRoutes = (r) => { registerAiClips(r.router, { db: r.db, secrets: kaggleSecrets, getSettings: () => r.settings }); return r; };
const queuedJobs = (r, type) => r.db.all("SELECT * FROM jobs WHERE type = ? AND status = 'queued'", type);

// ---- 1. the run counts as the approval's own only while the plan is still the approved one ----
for (const [kind, opts, words] of [['voice', { engine: 'indicf5' }, VOICE_GOING], ['clips', { clips: true }, CLIPS_GOING]]) {
  test(`1. approve (${kind} run goes), edit the plan, approve again: refused with the words, nothing saved; when the run is back, one Approve starts the video`, async () => {
    const r = rig({ name: 'f1', ...opts });
    await press(r);
    assert.equal(r.pkg().storyboard.waiting.kind, kind);
    layoutChange(r);
    assert.equal((await get(r)).plan.blocked, words, 'the plan says it before he presses');
    const [versions, before] = [versionCount(r.db, r.id), totals(r)];
    const second = await pressRaw(r);
    assert.deepEqual([second.status, second.error?.code, second.error?.message], [409, 'run_going', words]);
    assert.equal(versionCount(r.db, r.id), versions, 'nothing is saved');
    await settle(r);
    assert.deepEqual(totals(r), before, 'the run that came back starts nothing for a plan he has not approved');
    assert.equal((await get(r)).plan.approved, false);
    const third = await press(r);
    assert.equal(third.step, 'render', 'with nothing going, Approve goes on');
    assert.equal(totals(r).renders, before.renders + 1);
  });
}

// ---- 2. a restore takes back only an approval that loses something ----
for (const trust of ['local', 'known', 'stranger']) {
  test(`2a. restore (${trust}): a finished, approved, scheduled video comes out with the same version, approval and post`, async () => {
    const r = rig({ name: 'f2a', engine: 'indicf5' });
    await press(r);
    await settle(r); // the voice is back, the render is queued
    const finished = finishVideo(r);
    assert.equal(finished.posts, 1);
    await restoreEndsRunsForTest(r, trust);
    await drain(r);
    assert.deepEqual(publishState(r), finished);
    assert.equal(queuedJobs(r, 'fullai.next').length, 0, 'nothing was told to this video');
  });

  test(`2b. restore (${trust}): the voice run is back and its continuation is queued: the approval is taken back, the continuation does not start anything`, async () => {
    const r = rig({ name: 'f2b', engine: 'indicf5' });
    await press(r);
    const run = r.db.get('SELECT * FROM voice_runs');
    asset(r, 'voice_narration', 'ast_back', JSON.stringify({ narrationFingerprint: fingerprint(r.pkg()) }));
    r.db.run("UPDATE voice_runs SET status = 'done' WHERE id = ?", run.id);
    runBack(r.db, { contentId: r.id, kind: 'voice', runId: run.id, ok: true });
    const before = totals(r);
    await restoreEndsRunsForTest(r, trust);
    await drain(r);
    assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed], [false, 'voice']);
    assert.deepEqual(totals(r), before);
  });

  test(`2c. restore (${trust}): the render of the approved plan was queued and not finished: ${trust === 'stranger' ? 'it is cancelled, so the approval is taken back' : 'the render stays queued, the approval stays'}`, async () => {
    const r = rig({ name: 'f2c', engine: 'indicf5' });
    await press(r);
    await settle(r);
    assert.equal(queuedJobs(r, 'content.render').length, 1);
    await restoreEndsRunsForTest(r, trust);
    await drain(r);
    const g = await get(r);
    if (trust === 'stranger') assert.deepEqual([g.plan.approved, r.db.get('SELECT state_reason AS s FROM content_items WHERE id = ?', r.id).s !== null], [false, true]);
    else assert.deepEqual([g.plan.approved, queuedJobs(r, 'content.render').length], [true, 1]);
  });
}

test('2d. restore: a run still going when the backup was made: the approval is taken back (every trust)', async () => {
  for (const trust of ['local', 'known', 'stranger']) {
    const r = rig({ name: 'f2d', engine: 'indicf5' });
    await press(r);
    await restoreEndsRunsForTest(r, trust);
    await drain(r);
    assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed], [false, 'voice'], trust);
  }
});

// ---- 3. a second restore works; a newer approval of his is never withdrawn ----
test('3. a second restore takes back the next approval too', async () => {
  const r = rig({ name: 'f3', engine: 'indicf5' });
  await press(r);
  await restoreEndsRunsForTest(r, 'local');
  await drain(r);
  assert.equal((await get(r)).plan.approved, false);
  await press(r); // a new voice run
  const second = r.pkg().storyboard.waiting;
  assert.equal(second.failed, undefined);
  await restoreEndsRunsForTest(r, 'local');
  await drain(r);
  assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed], [false, 'voice']);
  assert.equal(r.db.all("SELECT 1 FROM jobs WHERE type = 'fullai.next' AND json_extract(payload_json, '$.step') = 'restored'").length, 2, 'one message per approval');
});

test('3b. the restore message waits in the queue, he approves again, the message finds a newer approval and leaves it alone', async () => {
  const r = rig({ name: 'f3b', engine: 'indicf5' });
  await press(r);
  await restoreEndsRunsForTest(r, 'local');
  assert.equal(queuedJobs(r, 'fullai.next').length, 1);
  const second = await press(r);
  assert.equal(second.step, 'voice', 'a new run for the new approval');
  const versions = versionCount(r.db, r.id);
  await drain(r);
  assert.equal((await get(r)).plan.approved, true);
  assert.equal(versionCount(r.db, r.id), versions, 'nothing was taken back');
});

// ---- 4. a voice that comes back while another run goes ----
test('4. approve (voice), edit, start a clips run by hand: the voice comes back and starts nothing; Approve is refused until the clips are back, then goes on once', async () => {
  const r = withClipRoutes(rig({ name: 'f4', engine: 'indicf5', clips: true }));
  await press(r);
  layoutChange(r);
  const made = await callRoute(r.router, 'POST', `/api/content/${r.id}/ai-clips`, { points: [{ sceneId: points(r)[0], shot: SHOT }], engine: 'ltx' });
  assert.equal(made.status, 200, 'the approval is void after the edit: a run by hand may start');
  const voice = r.db.get('SELECT * FROM voice_runs');
  asset(r, 'voice_narration', 'ast_v', JSON.stringify({ narrationFingerprint: fingerprint(r.pkg()) }));
  r.db.run("UPDATE voice_runs SET status = 'done' WHERE id = ?", voice.id);
  runBack(r.db, { contentId: r.id, kind: 'voice', runId: voice.id, ok: true });
  const before = totals(r);
  await drain(r);
  assert.deepEqual(totals(r), before, 'the voice that came back starts nothing');
  assert.equal((await get(r)).plan.blocked, CLIPS_GOING);
  assert.equal((await pressRaw(r)).status, 409);
  const hand = r.db.get('SELECT * FROM ai_clip_runs');
  r.db.run("UPDATE ai_clip_runs SET status = 'failed' WHERE id = ?", hand.id);
  runBack(r.db, { contentId: r.id, kind: 'clips', runId: hand.id, ok: false });
  await drain(r);
  const after = totals(r);
  await press(r);
  const grown = totals(r);
  assert.ok(grown.voice + grown.clips + grown.renders - (after.voice + after.clips + after.renders) <= 1, 'one press starts one thing');
});

// ---- 5. while an approval waits for its run, no preview and no run by hand ----
test('5. an approval waits for its voice run: a preview, a run by hand and the phone get the same plain 409', async () => {
  const r = withClipRoutes(rig({ name: 'f5', engine: 'indicf5', clips: true }));
  await press(r);
  assert.equal(r.pkg().storyboard.waiting.kind, 'voice');
  const before = totals(r);
  assert.throws(() => clip.start({ db: r.db, settings: r.settings, secrets: kaggleSecrets }, { contentId: r.id, lineId: 's2' }, { written: SHOT }), (e) => e.status === 409 && e.message === APPROVED_GOING);
  for (const viaPhone of [false, true]) {
    const res = await callRoute(r.router, 'POST', `/api/content/${r.id}/ai-clips`, { points: [{ sceneId: 's2', shot: SHOT }], engine: 'ltx' }, { viaPhone });
    assert.deepEqual([res.status, res.error?.message], [409, APPROVED_GOING]);
  }
  assert.deepEqual(totals(r), before, 'nothing was started');
});

test('5b. once the approval no longer waits (taken back, or its plan edited), a preview may start', async () => {
  const r = rig({ name: 'f5b', engine: 'indicf5', clips: true });
  await press(r);
  layoutChange(r);
  const run = clip.start({ db: r.db, settings: r.settings, secrets: kaggleSecrets }, { contentId: r.id, lineId: 's2' }, { written: SHOT });
  assert.equal(run.state, 'queued');
});

// ---- 6. a voice run left in downloading with no job can be stopped ----
test('6. a voice run left in downloading: stopped when no job is polling for it, protected while one is', async () => {
  const r = rig({ name: 'f6', engine: 'indicf5' });
  await press(r);
  const run = r.db.get('SELECT * FROM voice_runs');
  r.db.run("UPDATE voice_runs SET status = 'downloading' WHERE id = ?", run.id);
  r.db.run("UPDATE jobs SET status = 'cancelled' WHERE type LIKE 'voice.%'");
  r.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, idempotency_key, created_at, updated_at) VALUES ('job_poll', 'voice.poll', ?, 'running', 0, 0, 1, ?, 'k_poll', ?, ?)", JSON.stringify({ runId: run.id }), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
  assert.throws(() => cancelVoiceRun(r.db, run.id), /cannot be cancelled/, 'a download that is really going is protected');
  r.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = 'job_poll'");
  assert.equal(cancelVoiceRun(r.db, run.id).status, 'cancelled');
  await drain(r);
  assert.equal((await get(r)).plan.blocked, null, 'Approve is not blocked for good');
});
