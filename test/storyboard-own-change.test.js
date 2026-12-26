// Review of the picture plan (26 Dec): only his press on Approve starts work. A change ends the approval for good (the same
// plan reached again is not approved again), a press that changes nothing changes nothing, his picks are recorded as his, the
// words shown are the words of the picture, and Approve and "make again" do not cross a run.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { planApproved } from '../src/content/plan-approval.js';
import { takeBackRestored } from '../src/content/approval-step.js';
import { enqueue } from '../src/jobs/queue.js';
import { addVersion } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';
import { visualWords } from '../src/content/storyboard-view.js';
import { callRoute, planVideo, renderJobs, versionCount } from './plan-hold-helpers.js';

const CARD = { type: 'big', value: '4 letters', sub: 'about one token' };

function routed(name, opts = {}) {
  const v = planVideo({ name, fullAi: true, ...opts });
  const router = createRouter();
  const ctx = { db: v.db, secrets: { has: () => false }, getSettings: () => v.settings };
  registerStoryboard(router, ctx);
  registerPresenter(router, ctx);
  const call = (method, path, body) => callRoute(router, method, `/api/content/${v.id}${path}`, body);
  const ids = v.pkg().scenes.map((s) => s.id);
  const approve = async () => assert.equal((await call('POST', '/storyboard/approve', { versionId: v.version().id })).status, 200);
  const card = (i, motion = CARD) => call('POST', '/clips/motion', { sceneId: ids[i], motion, versionId: v.version().id });
  const counts = () => [versionCount(v.db, v.id), renderJobs(v.db, v.id).length];
  const recording = (id) => {
    v.db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, created_at) VALUES (?, 'screen_recording', ?, 'screen.mp4', 'own', 'own', ?, ?)", id, `${id}.mp4`, v.id, nowIso());
    return (i) => call('POST', '/clips', { sceneId: ids[i], kind: 'recording', assetId: id, versionId: v.version().id });
  };
  const entry = (i) => v.pkg().storyboard.scenes.find((s) => s.sceneId === ids[i]);
  return { ...v, ids, call, approve, card, counts, recording, entry };
}

test('saving the same card words on an approved plan changes nothing: no version, no render, still approved', async () => {
  const v = routed('same-card');
  assert.equal((await v.card(1)).status, 200);
  await v.approve();
  const before = v.counts();
  const r = await v.card(1);
  assert.equal(r.status, 200, r.error?.message);
  assert.equal(r.data.unchanged, true);
  assert.deepEqual(v.counts(), before);
  assert.equal(planApproved(v.pkg()), true);
});

test('pressing the recording a scene already uses changes nothing', async () => {
  const v = routed('same-recording');
  const use = v.recording('ast_same');
  assert.equal((await use(1)).status, 200);
  await v.approve();
  const before = v.counts();
  assert.equal((await use(1)).data.unchanged, true);
  assert.deepEqual(v.counts(), before);
});

test('Later and then Earlier ends where it began, but the approval stays over and nothing renders', async () => {
  const v = routed('there-and-back');
  await v.approve();
  const renders = renderJobs(v.db, v.id).length;
  for (const dir of ['down', 'up']) {
    assert.equal((await v.call('POST', `/points/${v.ids[1]}/move`, { dir, versionId: v.version().id })).status, 200, dir);
  }
  assert.deepEqual(v.pkg().scenes.map((s) => s.id), v.ids, 'the same order as approved');
  assert.equal(planApproved(v.pkg()), false);
  assert.equal(renderJobs(v.db, v.id).length, renders);
  const seen = (await v.call('GET', '/storyboard')).data;
  assert.deepEqual([seen.storyboard.approvedAt, seen.storyboard.outdated], [null, true]);
  await v.approve();
  assert.equal(planApproved(v.pkg()), true, 'his press approves it again');
});

test('another recording and then the first one again is not approved again', async () => {
  const v = routed('back-again');
  const first = v.recording('ast_first');
  const second = v.recording('ast_second');
  assert.equal((await first(1)).status, 200);
  await v.approve();
  const renders = renderJobs(v.db, v.id).length;
  assert.equal((await second(1)).status, 200);
  assert.equal((await first(1)).status, 200);
  assert.equal(planApproved(v.pkg()), false);
  assert.equal(renderJobs(v.db, v.id).length, renders);
});

test('an approval from before plans were hashed ends with the first change', async () => {
  const v = routed('old-approval', { approved: 'old' });
  assert.equal(planApproved(v.pkg()), true);
  assert.equal((await v.card(1)).status, 200);
  assert.equal(planApproved(v.pkg()), false);
  assert.equal(renderJobs(v.db, v.id).length, 0);
});

test('an older version of an approved plan saved again does not bring the approval back', async () => {
  const v = routed('restore-old');
  await v.approve();
  const approved = v.pkg();
  assert.equal((await v.card(1)).status, 200);
  addVersion(v.db, v.id, approved, { createdBy: 'owner' });
  assert.equal(planApproved(v.pkg()), false);
});

test('his picture and card words are recorded as his, so a new plan keeps them', async () => {
  const v = routed('owner-picks');
  assert.equal((await v.card(1)).status, 200);
  assert.deepEqual([v.entry(1).by, v.entry(1).kind], ['owner', 'big']);
  assert.equal((await v.recording('ast_own')(2)).status, 200);
  assert.equal(v.entry(2).by, 'owner');
  assert.equal((await v.call('POST', '/clips', { sceneId: v.ids[1], kind: 'visual', versionId: v.version().id })).status, 200);
  assert.deepEqual([v.entry(1).by, v.entry(1).kind], ['owner', 'face']);
});

test('the words on screen are the words of the picture that is shown', async () => {
  const v = routed('screen-words');
  assert.equal((await v.card(1)).status, 200);
  assert.equal((await v.recording('ast_words')(2)).status, 200);
  const { points } = (await v.call('GET', '/storyboard')).data;
  assert.deepEqual(points[1].onScreen, ['4 letters', 'about one token']);
  assert.deepEqual(points[2].onScreen, []);
  assert.equal(points[2].recordingId, 'ast_words');
  // the script's own card, for the sketch of the choice "The scene card"
  assert.deepEqual(points[1].cardWords, visualWords(v.pkg().scenes[1].visual));
  assert.ok(points[1].cardWords.length > 0);
});

test('no approve while a new plan is on its way; no new plan while the video is being made', async () => {
  const v = routed('cross-runs');
  const first = await v.call('POST', '/storyboard', {});
  assert.equal(first.status, 202);
  const refused = await v.call('POST', '/storyboard/approve', { versionId: v.version().id });
  assert.equal(refused.status, 409);
  assert.equal(refused.error.code, 'plan_being_made');
  assert.equal(renderJobs(v.db, v.id).length, 0);
  assert.equal((await v.call('POST', '/storyboard', {})).data.id, first.data.id, 'a second press is the same job');
  v.db.run("UPDATE jobs SET status = 'done' WHERE id = ?", first.data.id);
  enqueue(v.db, { type: 'content.render', payload: { contentId: v.id } });
  assert.equal((await v.call('POST', '/storyboard', {})).status, 409);
});

test('an older screen is told apart from every other refusal', async () => {
  const v = routed('outdated-code');
  const r = await v.call('POST', '/storyboard/approve', { versionId: 'ver_old' });
  assert.equal(r.error.code, 'plan_outdated');
});

test('after a restored copy only the run that was lost is called failed, and the reason is in the answer', async () => {
  const v = routed('restored');
  await v.approve();
  const pkg = v.pkg();
  addVersion(v.db, v.id, { ...pkg, storyboard: { ...pkg.storyboard, waiting: { kind: 'voice', runId: 'run_done' } } }, { createdBy: 'test' });
  assert.equal(takeBackRestored(v.db, v.id, { versionId: v.version().id }).step, 'failed');
  assert.notEqual(v.pkg().storyboard.waiting?.failed, true, 'the voice run did not fail');
  const seen = (await v.call('GET', '/storyboard')).data;
  assert.equal(seen.plan.failed, null);
  assert.match(seen.video.reason, /restored/);
});

test('an approved plan answers with why it waits, never with the note of the last version', async () => {
  const v = routed('reason-note');
  await v.approve();
  const seen = async () => (await v.call('GET', '/storyboard')).data.video.reason;
  assert.equal(await seen(), null, 'the note a version was saved with is not a reason');
  v.db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', 'Waiting for the new voice', v.id);
  assert.equal(await seen(), 'Waiting for the new voice');
});
