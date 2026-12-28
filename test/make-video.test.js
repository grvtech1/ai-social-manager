// "Next: Check" makes the finished video: what the version he has now still needs is started, one thing at a time and never twice, and the
// finished video with its checks follows a join. Without `make` the older look gets exactly the jobs it always got.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { makeVideo } from '../src/content/make-video.js';
import { currentVersion, getItem, latestRender } from '../src/content/store.js';
import { enqueue } from '../src/jobs/queue.js';
import { PLAN_WAIT } from '../src/content/plan-approval.js';
import { WORKING_NOW } from '../src/content/working.js';
import { fakeRenderAndQc } from './helpers.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { finishedReel, withWords, runRenderJob } from './finished-reel-fixture.js';
import { saveOwnerEdit } from '../src/content/finished-reel.js';
import { planVideo } from './plan-hold-helpers.js';
import { handlersFor, jobsOf, kindsOf, runNext } from './make-video-helpers.js';

const FULL = { make: 'full' };
const OLDER = {}; // the older look sends no `make`
const version = (v) => currentVersion(v.db, v.id);
/** He cuts the second sentence, then presses "Next: Check". */
function applied(v, options = FULL) {
  const line = v.base.package.takePlan.lines.filter((l) => l.status === 'kept')[1];
  const { rev } = commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: line.id, decision: 'drop' });
  return applyEditorDraft(v.db, v.settings, v.id, rev, options);
}
const pressAgain = (v) => applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, FULL);
const said = ({ make, started }) => [make, started];
const setJob = (v, type, status) => v.db.run('UPDATE jobs SET status = ? WHERE type = ?', status, type);
const setState = (v, state) => v.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, v.id);

test('Next: Check joins his takes, and the finished video with its checks follows the join: no quick copy', async () => {
  const v = recordingVideo();
  const r = applied(v);
  assert.deepEqual([...said(r), r.job.type, r.rejoining], ['join', true, 'takes.join', true]);
  const { id } = version(v);
  const handlers = handlersFor(v);
  assert.deepEqual(jobsOf(v.db, v.id), [{ type: 'takes.join', status: 'queued', key: `editor-join:${id}`, tries: 1, payload: { contentId: v.id, editorVersionId: id, make: 'full' } }]);
  await runNext(v.db, handlers);
  assert.deepEqual(jobsOf(v.db, v.id).slice(1), [{ type: 'content.render', status: 'queued', key: `render:${id}`, tries: 2, payload: { contentId: v.id, chain: true } }]);
  await runNext(v.db, handlers);
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', 'content.render succeeded', 'content.qc queued']);
});

test('without make the older look keeps its quick copy: the same jobs, byte for byte', async () => {
  const v = recordingVideo();
  const r = applied(v, OLDER);
  assert.deepEqual(Object.keys(r).sort(), ['draft', 'job', 'rejoining', 'version']);
  const { id } = version(v);
  await runNext(v.db, handlersFor(v));
  assert.deepEqual(jobsOf(v.db, v.id), [
    { type: 'takes.join', status: 'succeeded', key: `editor-join:${id}`, tries: 1, payload: { contentId: v.id, editorVersionId: id } },
    { type: 'content.preview', status: 'queued', key: `editor-preview:${id}`, tries: 1, payload: { contentId: v.id } },
  ]);
  setJob(v, 'content.preview', 'succeeded');
  const again = applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev);
  assert.deepEqual([again.unchanged, again.job, again.make, jobsOf(v.db, v.id).length], [true, null, undefined, 2]);
});

test('the same press again starts nothing twice and says what runs, up to the finished video', async () => {
  const v = recordingVideo();
  const handlers = handlersFor(v);
  applied(v);
  assert.deepEqual(said(pressAgain(v)), ['join', false]);
  setJob(v, 'takes.join', 'running');
  assert.deepEqual(said(pressAgain(v)), ['join', false]);
  setJob(v, 'takes.join', 'queued');
  await runNext(v.db, handlers);
  assert.deepEqual(said(pressAgain(v)), ['video', false], 'the picture waits its turn');
  await runNext(v.db, handlers);
  assert.deepEqual(said(pressAgain(v)), ['video', false], 'its checks are part of it');
  setJob(v, 'content.qc', 'succeeded');
  assert.deepEqual(said(pressAgain(v)), ['ready', false]);
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', 'content.render succeeded', 'content.qc succeeded']);
});

test('a first edit he did not change is made too: the press alone starts it', () => {
  const v = recordingVideo();
  const r = pressAgain(v);
  assert.deepEqual([r.unchanged, ...said(r)], [true, 'join', true]);
  assert.deepEqual(jobsOf(v.db, v.id).map((j) => j.payload), [{ contentId: v.id, editorVersionId: version(v).id, make: 'full' }]);
});

test('a recording edited before, with only its quick copy: the finished video is started, also while that copy is made', async () => {
  for (const copy of ['succeeded', 'running', 'failed']) {
    const v = recordingVideo();
    applied(v, OLDER);
    await runNext(v.db, handlersFor(v));
    setJob(v, 'content.preview', copy);
    assert.deepEqual(said(pressAgain(v)), ['video', true], copy);
    assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', `content.preview ${copy}`, 'content.render queued']);
  }
});

test('a press while the join of the older look runs: that join is not started again, and the finished video follows it', async () => {
  const v = recordingVideo();
  applied(v, OLDER);
  assert.deepEqual(said(pressAgain(v)), ['join', false]);
  await runNext(v.db, handlersFor(v));
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', 'content.render queued']);
});

const noJoin = { _join: async () => { throw new Error('a take is gone'); } };

test('a join that failed: a new press joins again, and only then the video is made', async () => {
  const v = recordingVideo();
  const broken = handlersFor(v, noJoin);
  applied(v);
  await runNext(v.db, broken);
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join failed']);
  assert.equal(getItem(v.db, v.id).state, 'failed', 'Home and Videos say that it was not made, as when its picture stops');
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['join', true]);
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['join', false], 'pressed twice');
  await runNext(v.db, handlersFor(v));
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join failed', 'takes.join succeeded', 'content.render queued']);
});

test('a join of the older look that failed leaves the video as it was', async () => {
  const v = recordingVideo();
  applied(v, OLDER);
  await runNext(v.db, handlersFor(v, noJoin));
  assert.deepEqual([kindsOf(v.db, v.id), getItem(v.db, v.id).state], [['takes.join failed'], 'scripted']);
});

test('a video that failed while it was made, and one whose checks failed: a new press starts exactly that again', async () => {
  const v = recordingVideo();
  const broken = handlersFor(v, { _renderContent: async () => { throw new Error('no picture'); } });
  applied(v);
  await runNext(v.db, broken);
  await runNext(v.db, broken);
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['video', true]);
  await runNext(v.db, handlersFor(v));
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', 'content.render failed', 'content.render succeeded', 'content.qc queued']);
  setJob(v, 'content.qc', 'failed');
  v.db.run('DELETE FROM qc_reports');
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['video', true]);
  assert.deepEqual(kindsOf(v.db, v.id).slice(3), ['content.qc failed', 'content.qc queued'], 'only the checks: the picture is there');
});

test('work of an older version does not count as work on this one', async () => {
  const v = recordingVideo();
  applied(v);
  await runNext(v.db, handlersFor(v));
  v.db.run("UPDATE jobs SET status = 'running', started_at = '2020-01-01T00:00:00.000Z' WHERE type = 'content.render'");
  assert.deepEqual(said(makeVideo(v.db, v.settings, v.id)), ['video', true]);
});

test('other work on the video first: a plain refusal, nothing started; "Next: Check" with nothing changed goes on to Check, which says what the app does', () => {
  const v = recordingVideo();
  enqueue(v.db, { type: 'takes.plan', payload: { contentId: v.id } });
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && e.message === WORKING_NOW);
  assert.deepEqual([pressAgain(v).unchanged, pressAgain(v).make], [true, undefined]);
  assert.deepEqual(kindsOf(v.db, v.id), ['takes.plan queued']);
});

test('approved, scheduled, posted, turned down or stopped: refused as today, and an unchanged draft starts nothing', async () => {
  const v = recordingVideo();
  await fakeRenderAndQc(v.db, v.id, version(v).id);
  for (const state of ['approved', 'scheduled', 'uploading', 'published', 'rejected', 'expired', 'cancelled']) {
    setState(v, state);
    assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && e.message === `This video is ${state}`, state);
    assert.deepEqual(said(pressAgain(v)), ['ready', false], state);
  }
  v.db.run('DELETE FROM renders');
  setState(v, 'published');
  assert.deepEqual([pressAgain(v).make, jobsOf(v.db, v.id)], [undefined, []], 'a posted video whose file is gone is not made again');
});

test('a video that waits for his OK of the picture plan is not made by this', () => {
  const v = planVideo({ name: 'make-plan', fullAi: true });
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && e.message === `This video waits for ${PLAN_WAIT}`);
  assert.deepEqual(jobsOf(v.db, v.id), []);
  const ok = planVideo({ name: 'make-plan-ok', fullAi: true, approved: 'hash' });
  assert.deepEqual(said(makeVideo(ok.db, ok.settings, ok.id)), ['video', true]);
});

test('a video of the animated presenter is started on Make, not by this: a job that ends with nothing is never queued', () => {
  const v = recordingVideo();
  v.db.run("UPDATE content_versions SET package_json = json_set(package_json, '$.presenter', json('{\"mode\":\"animated\",\"assetId\":null}')) WHERE id = ?", version(v).id);
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && e.message === 'This video waits for a new animated video');
  assert.deepEqual(jobsOf(v.db, v.id), []);
});

test('no script yet, and a recording with no words yet: refused in one plain sentence', () => {
  const v = recordingVideo();
  v.db.run('UPDATE content_versions SET package_json = json_remove(package_json, \'$.takePlan\') WHERE id = ?', version(v).id);
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && /no recording with words yet/.test(e.message));
  v.db.run('UPDATE content_items SET current_version_id = NULL WHERE id = ?', v.id);
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && /no script yet/.test(e.message));
  assert.deepEqual(jobsOf(v.db, v.id), []);
});

test('a finished reel keeps its file: the copy that waits or stopped is that video, and nothing else is made', async () => {
  const w = finishedReel('import');
  assert.deepEqual(said(makeVideo(w.db, w.settings(), w.id)), ['video', true]);
  assert.deepEqual(kindsOf(w.db, w.id), ['content.qc queued'], 'it has no checks yet: only those');
  w.db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES ('qc_1', ?, ?, ?, 'pass', '[]', '2026-12-28')", w.id, w.v1.id, w.reel.id);
  setJob(w, 'content.qc', 'succeeded');
  assert.deepEqual(said(makeVideo(w.db, w.settings(), w.id)), ['ready', false]);
  saveOwnerEdit(w.db, w.id, withWords(w.v1.package, 'New'), 'words');
  assert.deepEqual(said(makeVideo(w.db, w.settings(), w.id)), ['video', false], 'its copy waits its turn');
  setJob(w, 'content.render', 'failed');
  const again = makeVideo(w.db, w.settings(), w.id);
  assert.deepEqual([...said(again), again.job.payload.keepRender], ['video', true, w.reel.id]);
  assert.equal((await runRenderJob(w)).reused, true);
  assert.ok(latestRender(w.db, version(w).id).video_path);
});
