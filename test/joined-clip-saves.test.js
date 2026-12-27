// After his Edit cuts, every other save that makes a new version of the video must keep the joined clip: a save from a page
// (Captions, new words, a file on a line), another hook, the Comment → DM line, a rewritten line, AI clips. Made-up only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { planVideo, versionCount } from './plan-hold-helpers.js';
import { joinClip, madeAsset } from './joined-clip-helpers.js';
import { addVersion, getItem } from '../src/content/store.js';
import { applyPresenter } from '../src/content/presenter.js';
import { saveOwnerEdit } from '../src/content/finished-reel.js';
import { setPresenter } from '../src/content/presenter-actions.js';
import { chooseHookVersion } from '../src/content/hook-apply.js';
import { getEditorDraft, restoreEditorVersion } from '../src/content/edit-drafts.js';
import { captionLine } from '../src/community/keyword-dm.js';
import { applySceneRewrite } from '../src/scripting/variants.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { canReuseRender, renderFingerprints } from '../src/media/render.js';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';

/** A made-up video with his clip on screen. */
function cameraVideo() {
  const v = planVideo({ name: 'joined-saves' });
  const clip = madeAsset(v.db, v.id, `ast_cam_${v.id}`, 'presenter_video');
  addVersion(v.db, v.id, applyPresenter(v.pkg(), { mode: 'camera', assetId: clip, focusY: 0.4, background: 'original', look: 'original' }), { createdBy: 'test' });
  return { ...v, clip };
}
/** The same, with Edit's joined clip for the version on screen. */
function cutVideo(options) {
  const v = cameraVideo();
  return { ...v, joined: joinClip(v.db, v.id, v.version().id, options) };
}

const words = (pkg, i, narration) => ({ ...pkg, scenes: pkg.scenes.map((s, n) => (n === i ? { ...s, narration } : s)) });
const caption = (pkg) => ({ ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption: 'Another caption.' } } });
const lineFile = (pkg, assetId) => ({ ...pkg, scenes: pkg.scenes.map((s, n) => (n === 1 ? { ...s, visual: { type: 'media', assetId, label: 'Real screen recording' } } : s)) });
const ctx = (v) => ({ db: v.db, settings: v.settings, log: { info() {}, warn() {} } });
const nothingStored = (v, act) => {
  const before = versionCount(v.db, v.id);
  act();
  assert.equal(versionCount(v.db, v.id), before, 'nothing is stored');
};

test('a save from Captions, new words or a file on a line keeps the joined clip', () => {
  for (const change of [
    (v) => caption(v.pkg()),
    (v) => words(v.pkg(), 1, 'Other words for this line.'),
    (v) => lineFile(v.pkg(), madeAsset(v.db, v.id, `ast_line_${v.id}`, 'screen_recording')),
  ]) {
    const v = cutVideo();
    saveOwnerEdit(v.db, v.id, change(v), 'A save from a page');
    assert.equal(v.pkg().presenter.assetId, v.joined);
  }
});

test('another file he puts on the video in the same save stays', () => {
  const v = cutVideo();
  const other = madeAsset(v.db, v.id, `ast_other_${v.id}`, 'presenter_video');
  saveOwnerEdit(v.db, v.id, { ...v.pkg(), presenter: { ...v.pkg().presenter, assetId: other } }, 'Another clip');
  assert.equal(v.pkg().presenter.assetId, other);
});

test('while the join is unfinished a save is refused and nothing is stored; another file is still taken', () => {
  const v = cutVideo({ done: false });
  nothingStored(v, () => assert.throws(() => saveOwnerEdit(v.db, v.id, caption(v.pkg()), 'Captions'), /have not joined/));
  const other = madeAsset(v.db, v.id, `ast_other_${v.id}`, 'presenter_video');
  saveOwnerEdit(v.db, v.id, { ...v.pkg(), presenter: { ...v.pkg().presenter, assetId: other } }, 'Another clip');
  assert.equal(v.pkg().presenter.assetId, other);
});

test('a video without a join saves the package it was sent', () => {
  const v = cameraVideo();
  const sent = caption(v.pkg());
  saveOwnerEdit(v.db, v.id, sent, 'Captions');
  assert.deepStrictEqual(v.pkg(), sent);
});

test('a title-only save after his cuts needs no new render: the fingerprints stay and the earlier render is reused', () => {
  const v = cutVideo();
  const before = renderFingerprints(v.db, v.settings, v.id);
  assert.ok(before?.plain, 'the fingerprint of the video with the joined clip');
  const video = path.join(paths.uploads, `made-render-${v.id}.mp4`);
  fs.writeFileSync(video, 'made up');
  v.db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, video_path, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?)",
    `rnd_${v.id}`, v.id, v.version().id, before.measured, video, nowIso());
  assert.equal(canReuseRender(v.db, v.settings, v.id), true);
  const pkg = v.pkg();
  saveOwnerEdit(v.db, v.id, { ...pkg, topic: { ...pkg.topic, title: 'A new title' }, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, title: 'A new title' } } }, 'Title');
  assert.equal(getItem(v.db, v.id).title, 'A new title');
  assert.deepEqual(renderFingerprints(v.db, v.settings, v.id), before);
  assert.equal(canReuseRender(v.db, v.settings, v.id), true);
});

test('another hook keeps the joined clip', () => {
  const v = cutVideo();
  const other = v.pkg().recommendedHook === 1 ? 0 : 1;
  chooseHookVersion(ctx(v), v.id, other);
  assert.equal(v.pkg().presenter.assetId, v.joined);
  const waiting = cutVideo({ done: false });
  nothingStored(waiting, () => assert.throws(() => chooseHookVersion(ctx(waiting), waiting.id, other), /have not joined/));
});

test('the Comment → DM line keeps the joined clip; while the join runs it only says so', () => {
  const kdm = { captionCta: 'Comment TOKEN for the list.' };
  const v = cutVideo();
  captionLine(v.db, kdm, getItem(v.db, v.id), v.id);
  assert.equal(v.pkg().presenter.assetId, v.joined);
  assert.match(v.pkg().platforms.instagram.caption, /Comment TOKEN/);
  const waiting = cutVideo({ done: false });
  nothingStored(waiting, () => assert.match(captionLine(waiting.db, kdm, getItem(waiting.db, waiting.id), waiting.id).captionNote, /cuts from Edit/));
});

test('a rewritten line keeps the joined clip', () => {
  const v = cutVideo();
  applySceneRewrite(v.db, v.id, words(v.pkg(), 1, 'Rewritten words for this line.'), { createdBy: 'ai-scene:test', note: 'Scene 2 rewritten' });
  assert.equal(v.pkg().presenter.assetId, v.joined);
});

test('AI clips that come back keep the joined clip', () => {
  const v = cutVideo();
  const sceneId = v.pkg().scenes[1].id;
  const ai = madeAsset(v.db, v.id, `ast_ai_${v.id}`, 'ai_video', { origin: 'generated' });
  const done = attachClips({ db: v.db, settings: v.settings, run: { id: null, content_id: v.id, version_id: v.version().id }, engine: { label: 'Made-up' }, kept: [{ sceneId, assetId: ai, shot: 'A quiet desk.' }] });
  assert.deepEqual(done.attached, [sceneId]);
  assert.equal(v.pkg().presenter.assetId, v.joined);
});

test('guard (green before and after): restoring an earlier version brings back that version\'s own joined clip', () => {
  const v = cutVideo();
  const earlier = v.version().id;
  const other = madeAsset(v.db, v.id, `ast_other_${v.id}`, 'presenter_video');
  setPresenter(v.db, v.settings, v.id, { mode: 'camera', assetId: other });
  v.db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'content.render'"); // its render is over
  restoreEditorVersion(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, earlier);
  assert.equal(v.pkg().presenter.assetId, v.joined);
});
