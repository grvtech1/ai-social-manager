// What Check says while the finished video is not there yet: the steps of this version with their state, where it is made, what comes first, how long about
// (only from this laptop's own finished runs), what failed and why, or what he must do first.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { makingOf } from '../src/content/making.js';
import { makeVideo } from '../src/content/make-video.js';
import { createRecording } from '../src/content/recording-start.js';
import { createContentItem, currentVersion } from '../src/content/store.js';
import { cancelJob, enqueue } from '../src/jobs/queue.js';
import { updateOps } from '../src/core/settings.js';
import { WORKING_NOW } from '../src/content/working.js';
import { registerContent } from '../src/web/api-content.js';
import { createRouter } from '../src/web/http.js';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { callRoute, planVideo } from './plan-hold-helpers.js';
import { handlersFor, runNext } from './make-video-helpers.js';

const NOW = Date.now();
const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString();
const version = (v) => currentVersion(v.db, v.id);
const CLOCK = { seconds: 41.6, scenes: {} }; // how long his takes make it (video-clock.js)
const making = (v, now = Date.now()) => makingOf(v.db, v.settings, v.id, { now, clock: CLOCK });
const states = (m) => m.steps.map((s) => `${s.id} ${s.state}`);
const setJob = (v, type, fields) => v.db.run(`UPDATE jobs SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')} WHERE type = ?`, ...Object.values(fields), type);
const press = (v) => applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, { make: 'full' });

/** A finished run of an older video of `length` s whose step took `spent` s. */
function ran(v, step, spent, length, { at = 1000, reused = false } = {}) {
  const id = `old_${step}_${spent}_${length}_${at}`;
  const type = { join: 'takes.join', video: 'content.render', check: 'content.qc' }[step];
  const render = `rnd_${id}`;
  if (step !== 'join') v.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, duration_s, created_at) VALUES (?, ?, ?, 'succeeded', '', ?, ?)", render, v.id, version(v).id, length, ago(at * 9));
  if (step === 'check') v.db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, 'older', ?, 'pass', '[]', ?)", `qc_${id}`, v.id, render, ago(at * 9));
  const result = { join: { seconds: length }, video: { renderId: render, ...(reused ? { reused } : {}) }, check: { qcId: `qc_${id}` } }[step];
  v.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at, started_at, finished_at, result_json) VALUES (?, ?, '{\"contentId\":\"cnt_other\"}', 'succeeded', 0, 1, 1, ?, ?, ?, ?, ?, ?)",
    id, type, ago(at), ago(at), ago(at), ago(at + spent), ago(at), JSON.stringify(result));
  if (step !== 'join') v.db.run('UPDATE renders SET version_id = ? WHERE id = ?', version(v).id, render), v.db.run("UPDATE renders SET status = 'pruned' WHERE id = ?", render); // not a video of this version
}

test('right after Next: Check: his edit is saved, the join waits, the picture and the checks come later; what comes first is counted', () => {
  const v = recordingVideo();
  enqueue(v.db, { type: 'ops.backup' });
  enqueue(v.db, { type: 'publish.post', payload: { postId: 'post_1' } });
  const { job } = press(v);
  const m = making(v);
  assert.deepEqual([m.state, states(m), m.where, m.ahead, m.stop, m.paused], ['making', ['edit done', 'join waiting', 'video later', 'check later'], 'laptop', 1, job.id, false], 'a post goes out beside it, so it is not before it');
  assert.equal(m.seconds, 42, 'as long as his takes make it');
  assert.ok(m.steps.every((s) => s.about === undefined || s.about === null), 'no finished run here yet: no number');
});

test('each step as it goes: running since when, done, the next one, and the finished video at the end', async () => {
  const v = recordingVideo();
  const handlers = handlersFor(v);
  press(v);
  setJob(v, 'takes.join', { status: 'running', started_at: ago(40) });
  v.db.run('UPDATE content_versions SET created_at = ?', ago(60));
  let m = making(v, NOW);
  assert.deepEqual([states(m), m.steps[1].seconds, m.ahead, m.stop], [['edit done', 'join running', 'video later', 'check later'], 40, 0, null], 'what runs cannot be stopped from here');
  setJob(v, 'takes.join', { status: 'queued', started_at: null });
  await runNext(v.db, handlers);
  assert.deepEqual(states(making(v)), ['edit done', 'join done', 'video waiting', 'check later']);
  await runNext(v.db, handlers);
  setJob(v, 'content.qc', { status: 'running', started_at: new Date().toISOString() });
  v.db.run('DELETE FROM qc_reports');
  m = making(v);
  assert.deepEqual([m.state, states(m)], ['making', ['edit done', 'join done', 'video done', 'check running']]);
  setJob(v, 'content.qc', { status: 'succeeded' });
  v.db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) SELECT 'qc_x', content_id, version_id, id, 'pass', '[]', created_at FROM renders WHERE status = 'succeeded'");
  assert.deepEqual([making(v).state, states(making(v))], ['made', ['edit done', 'join done', 'video done', 'check done']]);
});

test('how long about: the middle of the last five finished runs here, for each second of video, times this video', () => {
  const v = recordingVideo();
  press(v);
  const { seconds } = making(v, NOW);
  // 1, 2, 3, 4 and 50 s of work for a second of video; an older, much slower one no longer counts.
  for (const [k, spent] of [30, 60, 90, 120, 1500].entries()) ran(v, 'join', spent, 30, { at: 1000 + k });
  ran(v, 'join', 9000, 30, { at: 90_000 });
  for (const spent of [200, 600]) ran(v, 'video', spent, 100, { at: spent });
  ran(v, 'video', 1, 100, { at: 5, reused: true }); // the same file taken again: nothing was made
  const about = Object.fromEntries(making(v, NOW).steps.map((s) => [s.id, s.about ?? null]));
  assert.deepEqual(about, { edit: null, join: 3 * seconds, video: 4 * seconds, check: null });
});

test('it failed: which step and why, with no path in it; what was done stays done', async () => {
  const v = recordingVideo();
  press(v);
  await runNext(v.db, handlersFor(v, { _join: async () => { throw new Error('Could not read C:\\somewhere\\private\\take one.mp4: no such file'); } }));
  let m = making(v);
  assert.deepEqual([m.state, states(m)], ['failed', ['edit done', 'join failed', 'video later', 'check later']]);
  assert.match(m.steps[1].why, /^Could not read <path>/);
  makeVideo(v.db, v.settings, v.id);
  assert.deepEqual(making(v).state, 'making', 'a new try');
  await runNext(v.db, handlersFor(v));
  await runNext(v.db, handlersFor(v, { _renderContent: async () => { throw new Error('no picture'); } }));
  m = making(v);
  assert.deepEqual([m.state, states(m), m.steps[2].why], ['failed', ['edit done', 'join done', 'video failed', 'check later'], 'no picture']);
});

test('"Make the video again" stopped: the older file is still there, and a new press makes it again', async () => {
  const v = recordingVideo();
  press(v);
  await runNext(v.db, handlersFor(v));
  await runNext(v.db, handlersFor(v));
  setJob(v, 'content.qc', { status: 'succeeded' });
  assert.equal(making(v).state, 'made');
  enqueue(v.db, { type: 'content.render', payload: { contentId: v.id, force: true, chain: true } });
  assert.deepEqual([making(v).state, states(making(v))], ['making', ['edit done', 'join done', 'video waiting', 'check later']]);
  await runNext(v.db, handlersFor(v, { _renderContent: async () => { throw new Error('no picture'); } }));
  assert.deepEqual([making(v).state, states(making(v))], ['failed', ['edit done', 'join done', 'video failed', 'check later']]);
  const again = makeVideo(v.db, v.settings, v.id);
  assert.deepEqual([again.make, again.started, again.job?.type], ['video', true, 'content.render']);
});

test('the picture is there and its checks never ran: that step is what is missing', async () => {
  const v = recordingVideo();
  press(v);
  await runNext(v.db, handlersFor(v));
  await runNext(v.db, handlersFor(v));
  v.db.run('DELETE FROM qc_reports');
  v.db.run("DELETE FROM jobs WHERE type = 'content.qc'");
  assert.deepEqual([making(v).state, states(making(v)).at(-1)], ['failed', 'check failed']);
});

test('nothing was made and nothing runs: every recording he edited before, and one he stopped', async () => {
  const v = recordingVideo();
  assert.deepEqual([making(v).state, states(making(v))], ['notMade', ['edit done', 'join later', 'video later', 'check later']]);
  applyEditorDraft(v.db, v.settings, v.id, commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: v.base.package.takePlan.lines[1].id, decision: 'drop' }).rev); // the older look
  await runNext(v.db, handlersFor(v));
  assert.deepEqual([making(v).state, states(making(v))], ['notMade', ['edit done', 'join done', 'video later', 'check later']], 'its quick copy is not the video');
  makeVideo(v.db, v.settings, v.id);
  cancelJob(v.db, making(v).stop);
  assert.equal(making(v).state, 'notMade');
});

test('a job that waits for its second try, one that is paused, and background work that he paused', () => {
  const v = recordingVideo();
  press(v);
  setJob(v, 'takes.join', { attempts: 1, last_error: 'busy', run_after: '2999-01-01T00:00:00.000Z' });
  assert.deepEqual([states(making(v))[1], making(v).steps[1].again, making(v).steps[1].againAt], ['join waiting', true, '2999-01-01T00:00:00.000Z']);
  setJob(v, 'takes.join', { attempts: 1, last_error: 'busy', run_after: '2020-01-01T00:00:00.000Z' });
  assert.equal('againAt' in making(v).steps[1], false, 'its time is over: it starts now');
  setJob(v, 'takes.join', { status: 'paused', last_error: 'This laptop has no room left on the disk.' });
  assert.deepEqual([making(v).state, states(making(v))[1], making(v).steps[1].why], ['making', 'join held', 'This laptop has no room left on the disk.']);
  updateOps(v.db, { paused: { worker: true } }, 'test');
  assert.equal(making(v).paused, true);
});

test('in the cloud: made on Kaggle, with the time so far and no guess how long', () => {
  const v = recordingVideo();
  const { id } = version(v);
  v.db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES ('cb_1', 'kaggle', 'collecting', ?, ?, ?)", JSON.stringify([v.id]), ago(90), ago(90));
  ran(v, 'video', 200, 100);
  let m = making(v, NOW);
  assert.deepEqual([m.state, m.where, m.steps.find((s) => s.id === 'video').state], ['making', 'kaggle', 'waiting']);
  v.db.run("UPDATE cloud_batches SET status = 'running', submitted_at = ?, sent_json = ?", ago(30), JSON.stringify([{ contentId: v.id, versionId: id }]));
  m = making(v, NOW);
  const step = m.steps.find((s) => s.id === 'video');
  assert.deepEqual([step.state, step.seconds, step.about, m.stop], ['running', 30, null, null]);
});

test('what he must do first is named: a script, a recording, his OK of the picture plan, a new voice, the animated presenter', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const need = (id, set = settings) => { const m = makingOf(db, set, id); return [m.state, m.needs]; };
  assert.deepEqual(need(createContentItem(db, { title: 'An idea', series: 'ai-in-30', pillar: 'tutorial' }).id), ['needs', 'script']);
  const { contentId } = createRecording(db, settings, { title: 'New' });
  assert.deepEqual(need(contentId), ['needs', 'recording']);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_1', 'take_video', 'x.mp4', 'x.mp4', 'x', 'user_upload', 'owned', ?, ?)", contentId, ago(1));
  assert.deepEqual(need(contentId), ['needs', 'words']);
  assert.equal(makingOf(db, settings, contentId).paused, false);
  updateOps(db, { paused: { worker: true } }, 'owner');
  assert.equal(makingOf(db, settings, contentId).paused, true, 'Edit asks it too: his first edit may wait in the line then');
  updateOps(db, { paused: { worker: false } }, 'owner');
  const plan = planVideo({ name: 'making-plan', fullAi: true });
  assert.deepEqual([making(plan).state, making(plan).needs], ['needs', 'plan']);
  const ok = planVideo({ name: 'making-ok', fullAi: true, approved: 'hash' });
  assert.deepEqual([making(ok).state, states(making(ok))], ['notMade', ['script done', 'video later', 'check later']]);
  const stored = planVideo({ name: 'making-voice', fullAi: true, approved: 'hash', voice: { engine: 'zonos' } });
  assert.deepEqual([making(stored).state, making(stored).needs], ['needs', 'voice'], 'a voice of this kind is made before the video, and there is none');
  assert.throws(() => makeVideo(stored.db, stored.settings, stored.id), (e) => e.status === 409 && e.message === 'This video waits for a new AI voice');
  ok.db.run("UPDATE content_versions SET package_json = json_set(package_json, '$.presenter', json('{\"mode\":\"animated\",\"assetId\":null}'))");
  assert.deepEqual(making(ok).needs, 'animated');
  ok.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_n', 'audio_narration', 'x.wav', 'x.wav', 'x', 'user_upload', 'owned', ?, ?)", ok.id, ago(1));
  assert.deepEqual(making(ok).needs, 'animated', 'also with a voice he recorded himself: the app has no render for it either');
  const reel = enqueue(ok.db, { type: 'reels.render', payload: { contentId: ok.id } });
  assert.deepEqual([making(ok).state, making(ok).doing], ['busy', 'reels.render'], 'he has started it: it is being made');
  cancelJob(ok.db, reel.id);
  ok.db.run("DELETE FROM assets WHERE id = 'ast_n'");
  ok.db.run("UPDATE content_versions SET package_json = json_set(package_json, '$.presenter', json('{\"mode\":\"camera\",\"assetId\":null}'))");
  assert.deepEqual(making(ok).needs, 'recording');
  ok.db.run("UPDATE content_versions SET package_json = json_set(package_json, '$.presenter', json('{\"mode\":\"avatar\",\"assetId\":null}'))");
  assert.deepEqual(making(ok).needs, 'clip');
});

test('the app is at work on what comes before the video: that is said, and nothing is asked of him', () => {
  const v = recordingVideo();
  for (const type of ['takes.from_recording', 'content.script', 'content.storyboard']) {
    const job = enqueue(v.db, { type, payload: { contentId: v.id } });
    assert.deepEqual([making(v).state, making(v).doing], ['busy', type]);
    cancelJob(v.db, job.id);
  }
  enqueue(v.db, { type: 'takes.transcribe', payload: { contentId: v.id } });
  assert.equal(making(v).state, 'notMade', 'another take is heard while the words of this edit are there: the video can be made');
  v.db.run("UPDATE content_versions SET package_json = json_remove(package_json, '$.takePlan')");
  assert.deepEqual([making(v).state, making(v).doing], ['busy', 'takes.transcribe']);
});

test('a voice or AI clips are on the way from the cloud: the video is made after them, never beside them', () => {
  const v = planVideo({ name: 'making-runs', fullAi: true, approved: 'hash' });
  const run = (table, fields) => v.db.run(`INSERT INTO ${table} (id, content_id, version_id, status, created_at, updated_at, ${Object.keys(fields).join(', ')}) VALUES ('run_1', ?, ?, 'running', ?, ?, ${Object.keys(fields).map(() => '?').join(', ')})`, v.id, version(v).id, ago(9), ago(9), ...Object.values(fields));
  run('ai_clip_runs', { engine: 'ltx', model: 'm', tasks_json: '[{"sceneId":"s1","preview":true}]' });
  assert.equal(making(v).state, 'notMade', 'a clip that he only looks at changes nothing');
  v.db.run("UPDATE ai_clip_runs SET tasks_json = '[{\"sceneId\":\"s1\"}]'");
  assert.deepEqual([making(v).state, making(v).doing, making(v).work.state], ['busy', 'aiclips.run', 'running']);
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.status === 409 && e.message === WORKING_NOW);
  v.db.run("UPDATE ai_clip_runs SET status = 'done'");
  run('voice_runs', { units_json: '[]' });
  assert.deepEqual([making(v).state, making(v).doing], ['busy', 'voice.run']);
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (e) => e.message === WORKING_NOW);
  v.db.run("UPDATE voice_runs SET status = 'done'");
  enqueue(v.db, { type: 'fullai.next', payload: { contentId: v.id, step: 'voice_done' } });
  assert.equal(making(v).state, 'busy', 'the step after a run goes on by itself');
});

test('a join of the older look: only its quick copy follows, so no finished video is promised until he asks for it', () => {
  const v = recordingVideo();
  const line = v.base.package.takePlan.lines.filter((l) => l.status === 'kept')[1];
  const { rev } = commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: line.id, decision: 'drop' });
  applyEditorDraft(v.db, v.settings, v.id, rev);
  assert.deepEqual([making(v).state, making(v).doing, making(v).work.state], ['busy', 'takes.join', 'waiting']);
  press(v);
  assert.equal(making(v).state, 'making');
  v.db.run('DELETE FROM jobs');
  enqueue(v.db, { type: 'voice.candidates.join', payload: { contentId: v.id } });
  assert.equal(making(v).state, 'busy');
  v.db.run('DELETE FROM jobs');
  enqueue(v.db, { type: 'takes.join', payload: { contentId: v.id, chain: true } });
  assert.equal(making(v).state, 'making', 'the join of a first recording is followed by the video itself');
});

test('what comes first stands still: a pause of all background work, or of that one job with its reason', () => {
  const v = recordingVideo();
  enqueue(v.db, { type: 'takes.plan', payload: { contentId: v.id } });
  enqueue(v.db, { type: 'ops.backup', priority: 9 });
  assert.deepEqual([making(v).work.state, making(v).ahead, making(v).paused], ['waiting', 1, false]);
  updateOps(v.db, { paused: { worker: true } }, 'test');
  assert.deepEqual([making(v).work.state, making(v).paused], ['waiting', true]);
  setJob(v, 'takes.plan', { status: 'paused', last_error: 'the limit of today is used up' });
  assert.deepEqual(making(v).work, { state: 'held', why: 'the limit of today is used up' });
  v.db.run('DELETE FROM jobs');
  v.db.run("INSERT INTO voice_runs (id, content_id, version_id, status, units_json, created_at, updated_at) VALUES ('vr_1', ?, ?, 'running', '[]', ?, ?)", v.id, version(v).id, ago(9), ago(9));
  assert.deepEqual(making(v).work, { state: 'waiting' }, 'nobody fetches it while background work is paused');
});

test('Kaggle could not make it and this laptop does not take over: that is a video that failed, with the reason', () => {
  const v = recordingVideo();
  const sent = enqueue(v.db, { type: 'content.render', payload: { contentId: v.id, chain: true } });
  v.db.run("UPDATE jobs SET status = 'succeeded', started_at = ?, result_json = ? WHERE id = ?", new Date().toISOString(), JSON.stringify({ cloud: true, batchId: 'cb_1' }), sent.id);
  v.db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, error, created_at, updated_at) VALUES ('cb_1', 'kaggle', 'failed', ?, 'the computer in the cloud stopped', ?, ?)", JSON.stringify([v.id]), ago(90), ago(90));
  const step = () => making(v).steps.find((s) => s.state === 'failed');
  assert.deepEqual([making(v).state, step()?.id, step()?.why], ['failed', 'video', 'the computer in the cloud stopped']);
  v.db.run("UPDATE cloud_batches SET status = 'done', result_json = ?", JSON.stringify({ outcomes: [{ contentId: 'cnt_other', status: 'failed', error: 'not his' }, { contentId: v.id, status: 'missing', error: 'no result came back for this video' }] }));
  assert.deepEqual([making(v).state, step()?.why], ['failed', 'no result came back for this video']);
  assert.equal(makeVideo(v.db, v.settings, v.id).started, true, 'and a press is a new try');
});

test('a finished video stays on Check while the app works on a newer one', async () => {
  const v = recordingVideo();
  await fakeRenderAndQc(v.db, v.id, version(v).id);
  enqueue(v.db, { type: 'content.script', payload: { contentId: v.id } });
  assert.equal(making(v).state, 'made');
  assert.equal(makeVideo(v.db, v.settings, v.id).make, 'ready', 'so Next: Check opens it');
});

test('the page gets it with the video, on the laptop and on the phone', async () => {
  const v = recordingVideo();
  press(v);
  const router = createRouter();
  registerContent(router, { db: v.db, getSettings: () => v.settings, secrets: { has: () => false, get: async () => null } });
  for (const viaPhone of [false, true]) {
    const { status, data } = await callRoute(router, 'GET', `/api/content/${v.id}`, undefined, { viaPhone });
    assert.deepEqual([status, data.making.state, states(data.making)[1]], [200, 'making', 'join waiting']);
  }
});

test('a video in review is made; an approved, posted or stopped one is not asked about', async () => {
  const v = recordingVideo();
  await fakeRenderAndQc(v.db, v.id, version(v).id);
  assert.equal(making(v).state, 'made');
  for (const state of ['approved', 'scheduled', 'published', 'rejected', 'cancelled', 'expired']) {
    v.db.run('UPDATE content_items SET state = ?', state);
    assert.equal(making(v), null, state);
  }
});
