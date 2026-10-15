// The quick look: the current version made fast and small (540×960, fastest encodes, no cover) to
// check cuts, cards and captions — kept apart from the real render: never the video's render, never
// approved or published, and the video's state does not change. Only the latest preview is kept.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, contentDetail, createContentItem, getItem, latestRender } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { latestPreview, makePreview } from '../src/content/preview-job.js';
import { PREVIEW, previewSettings } from '../src/media/render.js';
import { ffmpegVersion, probe } from '../src/media/ffmpeg.js';

test('a preview never pays for a voice again: refused with a paid voice; free voices and his own recording are fine', async () => {
  const { previewAllowed } = await import('../src/content/preview-job.js');
  const voice = (provider) => ({ production: { voice: { provider } } });
  for (const paid of ['openai', 'elevenlabs']) assert.throws(() => previewAllowed(voice(paid)), /would pay for the voice again/);
  for (const free of ['upload', 'kokoro', 'piper', 'sapi']) assert.doesNotThrow(() => previewAllowed(voice(free)));
});

test('makePreview: a failed or cut-short preview leaves no files (its reason stays); the next good one replaces the last good one', async () => {
  const { paths } = await import('../src/config.js');
  const { newId, nowIso } = await import('../src/core/util.js');
  const db = freshDb();
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Preview cleanup', series: 'ai-in-30', pillar: 'news' });
  const versionId = getItem(db, item.id).current_version_id;
  // A stand-in for the render: makes its folder and row as the real one does, then succeeds or fails.
  const render = (status) => async () => {
    const id = newId('rnd');
    const dir = path.join(paths.media, item.id, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'final.mp4'), 'x');
    db.run('INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, item.id, versionId ?? 'v', status, dir, nowIso());
    if (status === 'preview_failed') throw new Error('the voice failed');
    return { renderId: id, durationSeconds: 10 };
  };
  const good = await makePreview({ db, secrets: null, settings, contentId: item.id, render: render('preview') });
  const goodDir = db.get('SELECT dir FROM renders WHERE id = ?', good.renderId).dir;
  await assert.rejects(makePreview({ db, secrets: null, settings, contentId: item.id, render: render('preview_failed') }), /the voice failed/);
  const failed = db.get("SELECT id, dir FROM renders WHERE content_id = ? AND status = 'preview_failed'", item.id);
  assert.ok(failed, 'the failed one is kept, so its reason shows');
  assert.ok(!fs.existsSync(failed.dir), 'but not its files');
  assert.ok(fs.existsSync(goodDir), 'the last good preview stays');
  // A crafted row naming another folder is never deleted.
  const elsewhere = path.join(paths.media, item.id, 'keep-me');
  fs.mkdirSync(elsewhere, { recursive: true });
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, ?, ?, 'previewing', ?, ?)", newId('rnd'), item.id, versionId ?? 'v', elsewhere, nowIso());
  const next = await makePreview({ db, secrets: null, settings, contentId: item.id, render: render('preview') });
  assert.equal(db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ? AND status IN ('preview', 'preview_failed', 'previewing')", item.id).n, 1, 'only the new preview is left');
  assert.ok(!fs.existsSync(goodDir), 'the earlier good one is gone');
  assert.ok(fs.existsSync(db.get('SELECT dir FROM renders WHERE id = ?', next.renderId).dir));
  assert.ok(fs.existsSync(elsewhere), 'a folder that is not the preview\'s own is never deleted');
});

test('previewSettings: the fastest encodes, nothing else changed', () => {
  const s = { hardware: { x264Preset: 'veryfast', threads: 2 }, production: { x: 1 } };
  assert.deepEqual(previewSettings(s), { hardware: { x264Preset: 'ultrafast', threads: 2 }, production: { x: 1 } });
  assert.equal(s.hardware.x264Preset, 'veryfast', 'the settings themselves are not changed');
});

test('makePreview: a 540×960 video kept as a preview — not the video\'s render, its state unchanged — and only the latest one kept', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 420_000 }, async () => {
  const db = freshDb();
  // A Windows voice is synthetic, so Human-only (default on) is switched off for this test.
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const versionId = getItem(db, item.id).current_version_id;
  assert.ok(versionId);
  const stateBefore = getItem(db, item.id).state;
  const first = await makePreview({ db, secrets: null, settings, contentId: item.id });
  const row = db.get('SELECT * FROM renders WHERE id = ?', first.renderId);
  assert.equal(row.status, 'preview');
  assert.equal(row.cover_path, null, 'no cover for a preview');
  const v = (await probe(row.video_path)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height], [PREVIEW.w, PREVIEW.h]);
  assert.equal(getItem(db, item.id).state, stateBefore, 'the video\'s state is unchanged');
  assert.equal(latestRender(db, versionId) ?? null, null, 'it is not the video\'s render');
  assert.equal(contentDetail(db, item.id).render, null, 'nor shown as one');
  const shown = latestPreview(db, item.id, versionId);
  assert.equal(shown.current, true);
  assert.ok(shown.file === row.video_path && shown.seconds > 3);
  // A second preview replaces the first (its folder too).
  const second = await makePreview({ db, secrets: null, settings, contentId: item.id });
  assert.notEqual(second.renderId, first.renderId);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM renders WHERE content_id = ? AND status = 'preview'", item.id).n, 1);
  assert.ok(!fs.existsSync(row.dir), 'the earlier preview\'s folder is gone');
});
