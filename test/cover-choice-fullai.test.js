// A6: Covers for full-AI videos. cover-choice.js:53 threw when presenter mode has no camera/avatar.
// After the fix: use render.video_path as the source clip for those videos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { sourceForCover } from '../src/media/cover-choice.js';

// Build the DB rows a cover test needs: content item, version with a given presenter mode, render.
async function insertFakeRenderForCover(db, settings, { mode = 'camera', assetId = null } = {}) {
  ensureDataDirs();
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');

  const renderId = newId('rnd');
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const basePkg = packageFromIdea(idea, settings);
  const pkg = { ...basePkg, presenter: mode === 'none' ? { mode: 'none' } : { mode, ...(assetId ? { assetId } : {}) } };
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });

  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const videoPath = path.join(dir, 'final.mp4');
  fs.writeFileSync(videoPath, Buffer.from('fake video'));

  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', ?, ?, 30, 'upload', datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, dir, videoPath,
  );
  return { contentId: item.id, versionId: v.id, renderId, dir, videoPath };
}

// ── sourceForCover unit tests ─────────────────────────────────────────────────

test('sourceForCover: full-AI video (mode none) uses render.video_path as the take', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { renderId, videoPath } = await insertFakeRenderForCover(db, settings, { mode: 'none' });
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  const source = sourceForCover(db, render);
  assert.equal(source.take, videoPath, 'take must be the render video_path');
  assert.equal(source.avatar, false, 'avatar must be false for a full-AI video');
  assert.ok(source.name, 'name must be set');
  assert.equal(source.fullAi, true, 'fullAi flag must be set');
});

test('sourceForCover: camera mode returns the presenter clip path (not fullAi)', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  // A camera take: register the asset with a real file
  const assetId = newId('ast');
  const clipPath = path.join(paths.uploads, `cam-${assetId}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(clipPath, Buffer.from('fake cam'));

  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, usage_rights, content_id, created_at)
     VALUES (?, 'presenter_video', ?, 'cam.mp4', 'sha', 'upload', '', 'owned', 'dummy', datetime('now'))`,
    assetId, clipPath,
  );
  const { renderId } = await insertFakeRenderForCover(db, settings, { mode: 'camera', assetId });
  // Update the content_id on the asset to match what was created
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  db.run('UPDATE assets SET content_id = ? WHERE id = ?', render.content_id, assetId);

  const source = sourceForCover(db, render);
  assert.equal(source.take, clipPath, 'take must be the camera clip path');
  assert.equal(source.avatar, false);
  assert.equal(source.fullAi, undefined, 'fullAi must NOT be set for camera mode');
});

test('sourceForCover: camera mode with missing asset file throws conflict', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const assetId = newId('ast');
  const { renderId, contentId } = await insertFakeRenderForCover(db, settings, { mode: 'camera', assetId });
  // Register asset pointing at a non-existent file
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, usage_rights, content_id, created_at)
     VALUES (?, 'presenter_video', ?, 'cam.mp4', 'sha', 'upload', '', 'owned', ?, datetime('now'))`,
    assetId, path.join(paths.uploads, 'gone.mp4'), contentId,
  );
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  assert.throws(
    () => sourceForCover(db, render),
    (err) => err.code === 'conflict' && /missing|clip/i.test(err.message),
  );
});

test('sourceForCover: full-AI video with missing render video_path throws conflict', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { renderId } = await insertFakeRenderForCover(db, settings, { mode: 'none' });
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  // Remove the video file
  if (fs.existsSync(render.video_path)) fs.rmSync(render.video_path);
  assert.throws(
    () => sourceForCover(db, render),
    (err) => err.code === 'conflict',
  );
});

// ── coverJob integration: mode none no longer throws "no camera/avatar take" ──

test('coverJob: full-AI video (mode none) does not throw the "no camera/avatar take" conflict', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { renderId } = await insertFakeRenderForCover(db, settings, { mode: 'none' });
  const { coverJob } = await import('../src/media/cover-choice.js');
  // The job will fail at makeCovers (no python/ffmpeg in tests), but NOT with the old "no take" error
  await assert.rejects(
    () => coverJob({ db, renderId, request: { line: 'AI kya hai' }, log: () => {} }),
    (err) => {
      assert.notEqual(err.message, 'Covers are made from a clip of you, and this video has none.', 'must not throw the old presenter-required error');
      return true;
    },
  );
});
