// What one press of "How it looks" must never do without him: cancel a planned post or end his OK, render the clip from
// before his Edit cuts, take a file of another video, or send the phone a path on this PC. Made-up videos only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { planVideo, renderJobs, versionCount, callRoute } from './plan-hold-helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { applyPresenter } from '../src/content/presenter.js';
import { checkHow, saveHow } from '../src/content/how-save.js';
import { editablePackage, setLook, setPresenter } from '../src/content/presenter-actions.js';
import { createRouter } from '../src/web/http.js';
import { registerHow } from '../src/web/api-how.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';

function asset(db, contentId, id, kind, { meta = {}, file = `made-up/${id}` } = {}) {
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, meta_json, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', ?, ?, ?)",
    id, kind, file, `${id}.mp4`, contentId, JSON.stringify(meta), nowIso());
  return id;
}

/** A made-up video with his clip on screen. */
function cameraVideo(options = {}) {
  const v = planVideo({ name: 'how-safe', ...options });
  const clip = asset(v.db, v.id, `ast_cam_${v.id}`, 'presenter_video');
  addVersion(v.db, v.id, applyPresenter(v.pkg(), { mode: 'camera', assetId: clip, focusY: 0.4, background: 'original', look: 'original' }), { createdBy: 'test' });
  return { ...v, clip };
}

/** His OK on the version on screen and a YouTube post still planned, after Instagram failed for good. */
function plannedThenFailed(v) {
  const version = v.version();
  v.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_how', ?, ?, 'h', 'approved', 'owner', ?)", v.id, version.id, nowIso());
  v.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('pst_how', ?, 'youtube', ?, 'apr_how', 'scheduled', 'api', ?, ?)", v.id, version.id, nowIso(), nowIso());
  v.db.run("UPDATE content_items SET state = 'failed', approved_version_id = ? WHERE id = ?", version.id, v.id);
}

const postState = (v) => v.db.get("SELECT state FROM posts WHERE id = 'pst_how'").state;
const choice = (v, extra) => ({ versionId: v.version().id, ...extra });
const nothingSaved = (v, act) => {
  const before = [versionCount(v.db, v.id), renderJobs(v.db, v.id).length];
  act();
  assert.deepEqual([versionCount(v.db, v.id), renderJobs(v.db, v.id).length], before, 'no version and no render');
};
const changedSince = (e) => e.status === 409 && e.code === 'approval_changed';

function router(v) {
  const made = createRouter();
  const ctx = { db: v.db, getSettings: () => v.settings, secrets: { has: () => false }, log: { info() {}, warn() {} } };
  registerHow(made, ctx);
  registerPresenter(made, ctx);
  return made;
}

test('an OK and a planned post are never ended by a press that does not name them', () => {
  const v = cameraVideo();
  plannedThenFailed(v);
  nothingSaved(v, () => {
    assert.throws(() => saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink' })), changedSince);
    assert.throws(() => saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink', expectedApprovalId: 'apr_how', expectedWaitingPostIds: [] })), changedSince);
    assert.throws(() => saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink', expectedApprovalId: 'apr_old', expectedWaitingPostIds: ['pst_how'] })), changedSince);
  });
  assert.equal(postState(v), 'scheduled');
});

test('the check names the OK and the waiting post, and a press that names them saves', () => {
  const v = cameraVideo();
  plannedThenFailed(v);
  const said = checkHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink' }));
  assert.deepEqual([said.approvalId, said.waitingPostIds], ['apr_how', ['pst_how']]);
  const saved = saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink', expectedApprovalId: said.approvalId, expectedWaitingPostIds: said.waitingPostIds }));
  assert.equal(saved.queued, true);
  assert.equal(postState(v), 'cancelled');
});

test('a press that names an OK that was taken back meanwhile is refused too', () => {
  const v = cameraVideo();
  nothingSaved(v, () => assert.throws(() => saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink', expectedApprovalId: 'apr_how', expectedWaitingPostIds: [] })), changedSince));
});

test('the route answers approval_changed and takes the OK and the posts the page names', async () => {
  const v = cameraVideo();
  plannedThenFailed(v);
  const url = `/api/content/${v.id}/how`;
  const body = choice(v, { cardStyle: 'pink' });
  const refused = await callRoute(router(v), 'PUT', url, body);
  assert.deepEqual([refused.status, refused.error?.code], [409, 'approval_changed']);
  for (const wrong of [{ expectedApprovalId: 7 }, { expectedWaitingPostIds: 'pst_how' }, { expectedWaitingPostIds: [7] }]) {
    assert.equal((await callRoute(router(v), 'PUT', url, { ...body, ...wrong })).status, 422, JSON.stringify(wrong));
  }
  const saved = await callRoute(router(v), 'PUT', url, { ...body, expectedApprovalId: 'apr_how', expectedWaitingPostIds: ['pst_how'] });
  assert.equal(saved.status, 200);
});

/** Edit joined his cuts into a new clip for the version on screen; `done` false: the join has not finished. */
function joined(v, { done = true } = {}) {
  const versionId = v.version().id;
  v.db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES (?, 'takes.join', ?, ?, ?, ?, ?)",
    `job_${versionId}`, JSON.stringify({ contentId: v.id, editorVersionId: versionId }), done ? 'succeeded' : 'running', nowIso(), nowIso(), nowIso());
  if (!done) return null;
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `joined-${versionId}.mp4`);
  fs.writeFileSync(file, 'made up');
  return asset(v.db, v.id, `ast_join_${versionId}`, 'presenter_video', { file, meta: { editorVersionId: versionId, joinedFrom: { engine: 'points', segments: [] } } });
}

test('after his Edit cuts the new version keeps the joined clip', () => {
  const v = cameraVideo();
  const clip = joined(v);
  saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink' }));
  assert.equal(v.pkg().presenter.assetId, clip);
});

test('the older one-choice buttons keep the joined clip too', () => {
  for (const press of [
    (v) => setLook(v.db, v.settings, v.id, 'polish'),
    (v) => setPresenter(v.db, v.settings, v.id, { mode: 'camera', assetId: v.clip, focusY: 0.55 }),
  ]) {
    const v = cameraVideo();
    const clip = joined(v);
    press(v);
    assert.equal(v.pkg().presenter.assetId, clip);
  }
});

test('while the join is unfinished nothing new is made from the old clip', () => {
  const v = cameraVideo();
  joined(v, { done: false });
  nothingSaved(v, () => {
    assert.throws(() => saveHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink' })), /have not joined/);
    assert.throws(() => checkHow(v.db, v.settings, v.id, choice(v, { cardStyle: 'pink' })), /have not joined/);
    assert.throws(() => setLook(v.db, v.settings, v.id, 'polish'), /have not joined/);
    assert.throws(() => setPresenter(v.db, v.settings, v.id, { mode: 'camera', assetId: v.clip, focusY: 0.55 }), /have not joined/);
  });
  assert.equal(editablePackage(v.db, v.id, { asStored: true }).presenter.assetId, v.clip, 'the join itself still reads the version');
});

test('another file replaces the clip also while a join is unfinished', () => {
  const v = cameraVideo();
  joined(v, { done: false });
  const other = asset(v.db, v.id, `ast_new_${v.id}`, 'presenter_video');
  setPresenter(v.db, v.settings, v.id, { mode: 'camera', assetId: other });
  assert.equal(v.pkg().presenter.assetId, other);
});

test('a video without a join gives the same package as before', () => {
  const v = cameraVideo();
  assert.deepStrictEqual(editablePackage(v.db, v.id), currentVersion(v.db, v.id).package);
});

test('GET presenter names the clip the render would use', async () => {
  const v = cameraVideo();
  const clip = joined(v);
  const got = await callRoute(router(v), 'GET', `/api/content/${v.id}/presenter`);
  assert.equal(got.data.presenter.assetId, clip);
  const waiting = cameraVideo();
  joined(waiting, { done: false });
  const stored = await callRoute(router(waiting), 'GET', `/api/content/${waiting.id}/presenter`);
  assert.deepEqual([stored.status, stored.data.presenter.assetId], [200, waiting.clip], 'the page still opens while the join runs');
});

test('the check says when the new video may post itself or cost credits', () => {
  const warned = (v, extra) => { const said = checkHow(v.db, v.settings, v.id, choice(v, extra)); return [said.autoPost, said.paidVoice]; };
  const publishing = { mode: 'auto', auto: { enabled: true } };
  const paid = cameraVideo({ settingsPatch: { publishing, production: { voice: { provider: 'elevenlabs' } } } });
  assert.deepEqual(warned(paid, { cardStyle: 'pink' }), [true, false], 'his own voice from the clip costs nothing');
  assert.deepEqual(warned(paid, { presenter: { mode: 'none' } }), [true, true]);
  assert.deepEqual(warned(cameraVideo(), { cardStyle: 'pink' }), [false, false]);
  const waits = cameraVideo({ settingsPatch: { publishing, production: { voice: { provider: 'upload' } } } });
  assert.deepEqual(warned(waits, { presenter: { mode: 'none' } }), [false, false], 'nothing is made now: it waits for his recording');
});

test('a file of another video is refused; one of his library is taken', () => {
  const v = cameraVideo();
  const other = createContentItem(v.db, { title: 'Another', series: 'ai-in-30', pillar: 'tutorial' });
  const theirs = asset(v.db, other.id, 'ast_theirs', 'presenter_video');
  const library = asset(v.db, null, 'ast_library', 'presenter_video');
  nothingSaved(v, () => {
    assert.throws(() => setPresenter(v.db, v.settings, v.id, { mode: 'camera', assetId: theirs }), /another video/);
    assert.throws(() => saveHow(v.db, v.settings, v.id, choice(v, { presenter: { mode: 'camera', assetId: theirs } })), /another video/);
  });
  setPresenter(v.db, v.settings, v.id, { mode: 'camera', assetId: library });
  assert.equal(v.pkg().presenter.assetId, library);
});

test('GET presenter sends no path of this PC', async () => {
  const v = cameraVideo();
  const got = await callRoute(router(v), 'GET', `/api/content/${v.id}/presenter`);
  assert.equal(got.data.files.camera.length, 1);
  assert.doesNotMatch(JSON.stringify(got.data), /"path"|made-up\/ast_cam/);
});
