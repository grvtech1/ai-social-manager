// The two ways to the finished video over HTTP: "Next: Check" (editor/apply with make: 'full') and the button on Check (make-video), which needs
// no draft. And what stays true on both: a recording promised "stays on this laptop" is not sent to Kaggle, whoever queued the video.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerEditor } from '../src/web/api-editor.js';
import { registerContent } from '../src/web/api-content.js';
import { LAPTOP_ONLY_JOBS, phoneBlocked } from '../src/web/phone.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { currentVersion } from '../src/content/store.js';
import { renderAssets } from '../src/cloud/bundle.js';
import { settingsFor } from './helpers.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { callRoute } from './plan-hold-helpers.js';
import { handlersFor, joined, jobsOf, kindsOf, runNext } from './make-video-helpers.js';

const NONE = { has: () => false, get: async () => null };
const routerOf = ({ db, settings }) => {
  const router = createRouter();
  for (const register of [registerEditor, registerContent]) register(router, { db, getSettings: () => settings, secrets: NONE });
  return router;
};
const post = (v, where, body) => callRoute(routerOf(v), 'POST', `/api/content/${v.id}/${where}`, body);
const revOf = (v) => getEditorDraft(v.db, v.id).rev;

test('editor/apply takes make: "full" beside rev, and refuses any other value or key as before', async () => {
  const v = recordingVideo();
  for (const body of [{ rev: revOf(v), make: 'quick' }, { rev: revOf(v), make: true }, { rev: revOf(v), make: null }, { rev: revOf(v), full: true }]) {
    const { status, error } = await post(v, 'editor/apply', body);
    assert.deepEqual([status, error?.message], [422, 'The editor request has unknown fields'], JSON.stringify(body));
  }
  assert.deepEqual(jobsOf(v.db, v.id), []);
  const older = await post(v, 'editor/apply', { rev: revOf(v) });
  assert.deepEqual([older.data.unchanged, older.data.make, jobsOf(v.db, v.id).length], [true, undefined, 0], 'without it nothing is started');
  const { status, data } = await post(v, 'editor/apply', { rev: revOf(v), make: 'full' });
  assert.deepEqual([status, data.unchanged, data.make, data.started, data.job.type], [200, true, 'join', true, 'takes.join']);
});

test('make-video needs no draft: it makes the version that is saved and leaves a change he has not applied as it is', async () => {
  const v = recordingVideo();
  const line = v.base.package.takePlan.lines.filter((l) => l.status === 'kept')[1];
  const draft = commandEditorDraft(v.db, v.id, v.draft.rev, { type: 'line.decision', lineId: line.id, decision: 'drop' });
  const version = currentVersion(v.db, v.id).id;
  const { status, data } = await post(v, 'make-video');
  assert.deepEqual([status, data.make, data.started, data.job.payload.editorVersionId], [200, 'join', true, version]);
  assert.deepEqual([getEditorDraft(v.db, v.id).rev, getEditorDraft(v.db, v.id).dirty, currentVersion(v.db, v.id).id], [draft.rev, true, version]);
  assert.deepEqual((({ make, started }) => [make, started])((await post(v, 'make-video')).data), ['join', false]);
  v.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", v.id);
  assert.equal((await post(v, 'make-video')).status, 409);
  assert.equal((await callRoute(routerOf(v), 'POST', '/api/content/nope/make-video')).status, 404);
});

test('the phone may press it as it may press "Make the video again"', () => {
  const blocked = (where) => phoneBlocked('POST', `/api/content/cnt_1/${where}`);
  assert.deepEqual([blocked('regenerate'), blocked('make-video')], [false, false]);
  for (const type of ['takes.join', 'voice.candidates.join', 'content.render', 'content.qc']) assert.ok(!LAPTOP_ONLY_JOBS.has(type), type);
});

test('a recording promised "stays on this laptop" is made here also when cloud rendering is on; one that may go, goes with his joined clip', async () => {
  const token = { has: (name) => name === 'kaggle_api_token', get: async () => 'KGAT_test' }; // no test reaches Kaggle: a batch is only collected
  for (const [promise, cloud] of [['kaggle|false', 0], ['nowhere|true', 0], ['kaggle|true', 1]]) {
    const v = recordingVideo();
    const settings = settingsFor(v.db, { cloud: { enabled: true } });
    v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.promise', ?) WHERE id = ?", promise, v.takeId);
    await post({ ...v, settings }, 'editor/apply', { rev: revOf(v), make: 'full' });
    const handlers = handlersFor({ db: v.db, settings }, { secrets: token, _join: (args) => joined({ ...args, takeIds: [v.takeId] }) });
    await runNext(v.db, handlers);
    assert.deepEqual(kindsOf(v.db, v.id), ['takes.join succeeded', 'content.render queued']);
    await runNext(v.db, handlers);
    assert.equal(v.db.get('SELECT COUNT(*) AS n FROM cloud_batches').n, cloud, promise);
    assert.equal(jobsOf(v.db, v.id).some((j) => j.type === 'content.qc'), !cloud, `${promise}: made here`);
    const version = currentVersion(v.db, v.id);
    assert.ok(renderAssets(v.db, settings, v.id, version.package).some((a) => a.id === `ast_join_${version.id}`), 'the clip with his cuts is among the files of the video');
  }
});
