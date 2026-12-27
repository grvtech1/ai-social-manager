// UI3, a file of his own on a line: POST /api/content/:id/clips takes where the clip starts and ends, once, with the file.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { getEditorDraft, resetEditorDraft } from '../src/content/edit-drafts.js';
import { nowIso } from '../src/core/util.js';
import { callRoute, planVideo, versionCount } from './plan-hold-helpers.js';

function routed(name) {
  const v = planVideo({ name, fullAi: true });
  const router = createRouter();
  registerPresenter(router, { db: v.db, secrets: { has: () => false }, getSettings: () => v.settings });
  const ids = v.pkg().scenes.map((s) => s.id);
  v.db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, created_at) VALUES ('ast_rec', 'screen_recording', 'ast_rec.mp4', 'screen.mp4', 'own', 'own', ?, ?)", v.id, nowIso());
  const send = (extra) => callRoute(router, 'POST', `/api/content/${v.id}/clips`, { sceneId: ids[1], kind: 'recording', assetId: 'ast_rec', versionId: v.version().id, ...extra });
  const broll = () => v.pkg().scenes[1].broll;
  return { ...v, send, broll };
}

test('the start and end of his clip go into the video with the file', async () => {
  const v = routed('line-file-ends');
  assert.equal((await v.send({ clipStart: 2.5, clipEnd: 9 })).status, 200);
  assert.deepEqual({ ...v.broll() }, { kind: 'recording', assetId: 'ast_rec', clipStart: 2.5, clipEnd: 9 });
});

test('the same file with another start is a change, the same start again is not', async () => {
  const v = routed('line-file-again');
  await v.send({ clipStart: 1 });
  const made = versionCount(v.db, v.id);
  await v.send({ clipStart: 4 });
  assert.equal(versionCount(v.db, v.id), made + 1);
  assert.equal(v.broll().clipStart, 4);
  await v.send({ clipStart: 4 });
  assert.equal(versionCount(v.db, v.id), made + 1);
});

test('no start and no end leaves the clip as before', async () => {
  const v = routed('line-file-plain');
  assert.equal((await v.send({})).status, 200);
  assert.deepEqual({ ...v.broll() }, { kind: 'recording', assetId: 'ast_rec' });
});

test('an end before the start is refused and nothing is saved', async () => {
  const v = routed('line-file-bad');
  const made = versionCount(v.db, v.id);
  const answer = await v.send({ clipStart: 8, clipEnd: 3 });
  assert.ok(answer.status >= 400 && answer.status < 500, `status ${answer.status}`);
  assert.equal(versionCount(v.db, v.id), made);
});

test('a start that is not a number is refused, never read as zero', async () => {
  const v = routed('line-file-words');
  const made = versionCount(v.db, v.id);
  const answer = await v.send({ clipStart: 'soon' });
  assert.ok(answer.status >= 400 && answer.status < 500, `status ${answer.status}`);
  assert.equal(versionCount(v.db, v.id), made);
});

test('changes in Edit that are not saved refuse the file, as they refuse a try of the voice', async () => {
  const v = routed('line-file-draft');
  getEditorDraft(v.db, v.id);
  const { project_json: saved } = v.db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', v.id);
  const project = JSON.parse(saved);
  project.package.scenes[0].narration = 'Words changed in Edit and not saved.';
  v.db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify(project), v.id);
  const made = versionCount(v.db, v.id);
  assert.equal((await v.send({})).status, 409);
  assert.equal(versionCount(v.db, v.id), made);
  resetEditorDraft(v.db, v.id, getEditorDraft(v.db, v.id).rev);
  assert.equal((await v.send({})).status, 200);
});
