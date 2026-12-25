// Fourth re-review of the picture-plan hold, points 2-6 (point 1 is the "earlierScript" row of plan-hold-fixes-d's table):
// every end of a run tells the approval, a cancelled preview is not a failure, a hand-made run does not render while the voice
// is made, a phone does not save an approval it cannot carry out, a next run that cannot start takes the approval back.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callRoute } from './plan-hold-helpers.js';
import { cancelClipRun, queueAiClips } from '../src/cloud/ai-clips.js';
import { cancelVoiceRun } from '../src/cloud/voice-runs.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { runBack } from '../src/jobs/run-back.js';
import { planHeld } from '../src/content/plan-approval.js';
import { drain, endVoiceRunForTest, restoreEndsRunsForTest, routerWith, attach, count, get, kaggleSecrets, points, press, rig, settle, totals } from './plan-hold-rig.js';

const SHOT = 'A quiet wooden desk with a small lamp and an open notebook, seen from above.';
const noSecrets = { has: () => false, get: async () => null };
const nextJobs = (r) => r.db.all("SELECT payload_json FROM jobs WHERE type = 'fullai.next'").map((j) => JSON.parse(j.payload_json));
const failedWith = async (r, kind) => {
  const plan = (await get(r)).plan;
  return [plan.approved, plan.failed, (await get(r)).storyboard.approvedAt];
};

test('3. he cancels a PREVIEW his approval met: that is not a failure; the approval goes on to the next step', async () => {
  const r = rig({ name: 'e3', clips: true });
  const pts = points(r);
  const preview = queueAiClips(r.db, r.settings, kaggleSecrets, r.id, [{ sceneId: pts[0], shot: SHOT }], { engine: 'ltx', preview: true });
  const first = await press(r);
  assert.deepEqual([first.queued, first.waitingFor], [null, 'the AI clips to come back']);
  cancelClipRun(r.db, preview.id);
  await drain(r);
  assert.deepEqual((await failedWith(r)).slice(0, 2), [true, null]);
  assert.equal((await get(r)).plan.approved, true, 'the approval stands');
  assert.equal(count(r, 'ai_clip_runs'), 2, 'one real run was asked for, by that one press');
  assert.equal(totals(r).renders, 0, 'the clips are made first');
});

test('4. a hand-made clips run that returns while the voice is made does not render; the one video comes when the voice is back', async () => {
  const r = rig({ name: 'e4', engine: 'indicf5', clips: true });
  const pts = points(r);
  assert.equal((await press(r)).queued, 'voice.run');
  const hand = queueAiClips(r.db, r.settings, kaggleSecrets, r.id, pts.map((sceneId) => ({ sceneId, shot: SHOT })), { engine: 'ltx' });
  await attach(r, pts, hand.id);
  assert.equal(totals(r).renders, 0, 'the voice is still being made: no video yet');
  r.db.run("UPDATE ai_clip_runs SET status = 'done' WHERE id = ?", hand.id);
  runBack(r.db, { contentId: r.id, kind: 'clips', runId: hand.id, ok: true });
  await settle(r);
  assert.equal(totals(r).renders, 1, 'one video, made after the voice came back');
  assert.equal(r.db.get("SELECT COUNT(*) AS n FROM voice_runs WHERE status = 'done'").n, 1);
});

test('5. the phone cannot start a new voice or AI clips: it says so plainly and saves no approval', async () => {
  const r = rig({ name: 'e5', engine: 'indicf5' });
  const answer = await callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId }, { viaPhone: true });
  assert.equal(answer.error?.message, 'This video needs a new voice or AI clips. Approve it on the laptop.');
  assert.deepEqual([(await get(r)).plan.approved, (await get(r)).storyboard.approvedAt, totals(r)], [false, null, { voice: 0, clips: 0, renders: 0 }]);
  const plain = rig({ name: 'e5b' });
  const ok = await callRoute(plain.router, 'POST', `/api/content/${plain.id}/storyboard/approve`, { versionId: (await get(plain)).versionId }, { viaPhone: true });
  assert.equal(ok.status, 200, 'a video that only renders can be approved from the phone');
  assert.equal(totals(plain).renders, 1);
});

test('6. the next run cannot start inside a continuation: the approval is taken back like a failed run, Approve is back', async () => {
  const r = rig({ name: 'e6', engine: 'indicf5', clips: true, handlerSecrets: noSecrets });
  assert.equal((await press(r)).queued, 'voice.run');
  await settle(r);
  assert.deepEqual([...(await failedWith(r))].slice(0, 2), [false, 'clips']);
  assert.deepEqual([(await get(r)).storyboard.approvedAt, totals(r).clips, totals(r).renders], [null, 0, 0]);
  assert.equal(planHeld(r.pkg()), true);
});

test('6b. a first press that cannot start its run does not leave an approval standing either', async () => {
  const r = rig({ name: 'e6b', engine: 'indicf5' });
  const bare = await callRoute(routerWith(r, noSecrets), 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId });
  assert.ok(bare.data.error, JSON.stringify(bare.data));
  assert.deepEqual([(await get(r)).plan.approved, (await get(r)).plan.failed], [false, 'voice']);
});

// ---- 2. every place that ends a run tells the approval ----
test('2. a voice run that ends in "kept for recovery" (an import failure after the notebook finished) tells the approval it failed', async () => {
  const r = rig({ name: 'e2', engine: 'indicf5' });
  await press(r);
  const run = r.db.get('SELECT id FROM voice_runs');
  await endVoiceRunForTest(r, run.id);
  assert.ok(nextJobs(r).some((p) => p.runId === run.id && p.ok === false), JSON.stringify(nextJobs(r)));
  await settle(r, { ok: false });
  assert.deepEqual((await failedWith(r)).slice(0, 2), [false, 'voice']);
});

test('2. cancelling a voice run or a clips run tells the approval at once', async () => {
  const r = rig({ name: 'e2c', engine: 'indicf5', clips: true });
  await press(r);
  const run = r.db.get('SELECT id FROM voice_runs');
  r.db.run("UPDATE voice_runs SET status = 'running', owner = 'tester' WHERE id = ?", run.id);
  cancelVoiceRun(r.db, run.id);
  assert.ok(nextJobs(r).some((p) => p.step === 'voice_done' && p.runId === run.id && p.ok === false));
});

test('2. no code sets a voice or clips run to a final status without telling the approval', () => {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => f.replaceAll('\\', '/'));
  const writes = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(src, f), 'utf8');
    for (const m of text.matchAll(/UPDATE (voice_runs|ai_clip_runs) SET ([^\n]*)/g)) if (/status/.test(m[2]) && !/\$\{cols/.test(m[2])) writes.push(`${f}: ${m[0].slice(0, 70)}`);
  }
  // the only raw status writes are the restore's, which queue the same message for every run it ends (tested below)
  assert.deepEqual(writes.map((w) => w.split(':')[0]).sort(), ['ops/after-restore.js', 'ops/after-restore.js'], writes.join('\n'));
  for (const f of ['cloud/voice-runs.js', 'cloud/ai-clips.js']) {
    const text = fs.readFileSync(path.join(src, f), 'utf8');
    assert.match(text, /endedRun\(/, `${f} tells the approval when a run ends`);
    assert.equal((text.match(/UPDATE (voice_runs|ai_clip_runs) SET \$\{cols/g) ?? []).length, 2, `${f}: only the two helpers write a run's fields`);
  }
});

test('2. a restore that ends the runs of a copy tells their approvals, so the approval is taken back', async () => {
  const r = rig({ name: 'e2r', engine: 'indicf5' });
  await press(r);
  const run = r.db.get('SELECT id FROM voice_runs');
  await restoreEndsRunsForTest(r);
  assert.equal(r.db.get('SELECT status FROM voice_runs WHERE id = ?', run.id).status, 'failed');
  assert.ok(nextJobs(r).some((p) => p.runId === run.id && p.ok === false && p.step === 'voice_done'), JSON.stringify(nextJobs(r)));
  await settle(r, { ok: false });
  assert.deepEqual((await failedWith(r)).slice(0, 2), [false, 'voice']);
});
