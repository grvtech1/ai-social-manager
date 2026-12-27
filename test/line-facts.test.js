// A file put on a line brings its honest words: the AI sentence, the platform AI flags and the Pexels credit. Made-up files only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { sha256File } from '../src/core/util.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { setSceneClip } from '../src/content/presenter-actions.js';
import { setBroll, withDisclosures } from '../src/content/presenter.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft, prepareEditorCommand } from '../src/content/edit-drafts.js';
import { runQc } from '../src/qc/run.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { packageWith } from '../public/v5/features/make/line-file.model.js';
import { asFiled, fileRender, finishedReel, serve, video } from './finished-reel-fixture.js';

const CLIPS = 'Some video clips are AI-generated and labelled on screen.';
const PICTURES = 'Some images are AI-generated and labelled on screen.';
const CREDIT = 'Pexels (pexels.com) — Jane';

function addAsset(w, id, kind, origin, { attribution = '', file = path.join(paths.uploads, `${id}.bin`), hash = 'h' } = {}) {
  w.db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, attribution, usage_rights, content_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'owned', ?, datetime('now'))",
    id, kind, file, hash, origin, attribution, w.id,
  );
  return id;
}

/** The body the "Your own file" screen sends for line 2. */
const onLine = (w, assetId, name, of = currentVersion(w.db, w.id).package) =>
  packageWith(of, { scene: { id: of.scenes[1].id, role: of.scenes[1].role, index: 1 }, file: { id: assetId, video: false }, name, fit: 'speed', start: '', end: '' });

const facts = (w) => {
  const p = currentVersion(w.db, w.id).package;
  return {
    d: p.disclosures,
    youtube: p.platforms.youtube.containsSyntheticMedia,
    instagram: p.platforms.instagram.isAiGenerated,
    says: (line) => [p.platforms.youtube.description, p.platforms.instagram.caption].map((t) => t.split('\n').includes(line)),
  };
};

const saved = async (t, w, body) => {
  const answer = await (await serve(t, w)).put(body);
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return facts(w);
};

test('an AI video put on a line is declared as a video: the sentence and both platform flags', async (t) => {
  const w = video('import');
  addAsset(w, 'ast_veo', 'ai_video', 'google-cloud');
  const got = await saved(t, w, onLine(w, 'ast_veo', 'AI-generated illustration'));
  assert.equal(got.d.syntheticVideo, true);
  assert.equal(got.youtube, true);
  assert.equal(got.instagram, true);
  assert.deepEqual(got.says(CLIPS), [true, true]);
});

test('what the file is decides, not what the browser says: an AI picture under another name is still declared', async (t) => {
  const w = video('import', { change: asFiled });
  addAsset(w, 'ast_pic', 'generated_image', 'generated');
  const got = await saved(t, w, onLine(w, 'ast_pic', 'Illustration'));
  assert.equal(got.d.aiGeneratedVisuals, true);
  assert.equal(got.instagram, true);
  assert.equal(got.youtube, false, 'a still picture is not a synthetic video');
  assert.deepEqual(got.says(PICTURES), [true, true]);
});

test('a file he names AI-generated brings the sentence, also a plain upload', async (t) => {
  const w = video('import', { change: asFiled });
  addAsset(w, 'ast_own', 'image', 'user_upload');
  const got = await saved(t, w, onLine(w, 'ast_own', 'AI-generated illustration'));
  assert.deepEqual(got.says(PICTURES), [true, true]);
  assert.equal(got.d.syntheticVideo, false);
});

test('a video file he names AI-generated is declared as AI video', async (t) => {
  const w = video('import');
  addAsset(w, 'ast_rec', 'screen_recording', 'user_upload');
  const got = await saved(t, w, onLine(w, 'ast_rec', 'AI-generated illustration'));
  assert.equal(got.d.syntheticVideo, true);
  assert.equal(got.youtube, true);
});

test('a Pexels clip put on a line is credited in both texts', async (t) => {
  const w = video('import');
  addAsset(w, 'ast_px', 'stock_video', 'pexels', { attribution: 'Video by Jane on Pexels' });
  const got = await saved(t, w, onLine(w, 'ast_px', 'Illustration'));
  assert.equal(got.d.stockFootage, CREDIT);
  assert.deepEqual(got.says(`Stock video: ${CREDIT}`), [true, true]);
});

test('his own screenshot brings nothing, and a fact set by hand stays on', async (t) => {
  const w = video('import', { change: asFiled });
  addAsset(w, 'ast_shot', 'screenshot', 'user_upload');
  const before = currentVersion(w.db, w.id).package;
  const body = onLine(w, 'ast_shot', 'Real screenshot');
  const got = await saved(t, w, { ...body, platforms: { ...body.platforms, youtube: { ...body.platforms.youtube, containsSyntheticMedia: true } } });
  assert.equal(got.youtube, true);
  assert.equal(currentVersion(w.db, w.id).package.platforms.youtube.description, before.platforms.youtube.description);
});

test('a malformed body with a file on a line is refused as before and nothing is stored', async (t) => {
  const w = video('import');
  addAsset(w, 'ast_veo', 'ai_video', 'generated');
  const { platforms: _gone, ...broken } = onLine(w, 'ast_veo', 'AI-generated illustration');
  const answer = await (await serve(t, w)).put(broken);
  assert.equal(answer.status, 422, JSON.stringify(answer.json));
  assert.equal(answer.json.error.message, 'The content package is invalid');
  assert.equal(currentVersion(w.db, w.id).id, w.v1.id);
});

test('a finished video gains the missing words on a save of its words, and keeps its file', async (t) => {
  const w = finishedReel('import', { change: (pkg) => asFiled(pkg) });
  addAsset(w, 'ast_veo', 'ai_video', 'generated');
  // A version filed before this repair: the AI clip is on a line, nothing says so.
  const old = onLine(w, 'ast_veo', 'Illustration');
  w.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(old), w.v1.id);
  const got = await saved(t, w, old);
  assert.equal(got.d.syntheticVideo, true);
  assert.deepEqual(got.says(CLIPS), [true, true]);
});

test('a later clip change on another line keeps what the file on a line brought', async (t) => {
  const w = video('import');
  addAsset(w, 'ast_veo', 'ai_video', 'generated');
  addAsset(w, 'ast_px', 'stock_video', 'pexels', { attribution: 'Video by Jane on Pexels' });
  addAsset(w, 'ast_rec', 'screen_recording', 'user_upload');
  await saved(t, w, onLine(w, 'ast_veo', 'AI-generated illustration'));
  const two = currentVersion(w.db, w.id).package;
  const both = { ...two, scenes: two.scenes.map((s, i) => (i === 2 ? { ...s, visual: { type: 'media', assetId: 'ast_px', label: 'Illustration' } } : s)) };
  await saved(t, w, both);
  setSceneClip(w.db, w.settings(), w.id, { sceneId: two.scenes[3].id, kind: 'recording', assetId: 'ast_rec' });
  const got = facts(w);
  assert.equal(got.d.syntheticVideo, true);
  assert.equal(got.youtube, true);
  assert.equal(got.d.stockFootage, CREDIT);
  assert.deepEqual(got.says(CLIPS), [true, true]);
});

test('the check fails for an AI video on a line that is not declared', async () => {
  const w = video('import');
  addAsset(w, 'ast_veo', 'ai_video', 'generated');
  const version = addVersion(w.db, w.id, onLine(w, 'ast_veo', 'Illustration'), { createdBy: 'user' });
  const render = fileRender(w.db, { contentId: w.id, versionId: version.id, pkg: version.package });
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x8899aa:s=180x320:r=25:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-pix_fmt', 'yuv420p', '-shortest', render.video_path]);
  const report = await runQc({ db: w.db, settings: w.settings(), contentId: w.id, recheck: false });
  const checks = JSON.parse(w.db.get('SELECT checks_json FROM qc_reports WHERE id = ?', report.qcId).checks_json);
  assert.equal(checks.find((c) => c.id === 'disclosure.ai').status, 'fail');
  assert.ok(checks.some((c) => c.id === 'presenter.review'), 'he is asked to watch the AI clip');
});

/** A line plays a stock clip whose file is gone, and the texts credit its author. */
async function lostClip(replacementKind, replacementOrigin, attribution) {
  const w = video('import');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${w.id}-new.mp4`);
  fs.writeFileSync(file, `made-up clip ${w.id}`);
  addAsset(w, `${w.id}_old`, 'stock_video', 'pexels', { attribution: 'Video by Jane on Pexels', file: path.join(paths.uploads, `${w.id}-lost.mp4`) });
  addAsset(w, `${w.id}_new`, replacementKind, replacementOrigin, { attribution, file, hash: await sha256File(file) });
  const pkg = currentVersion(w.db, w.id).package;
  addVersion(w.db, w.id, withDisclosures(setBroll(pkg, pkg.scenes[1].id, { kind: 'stock', assetId: `${w.id}_old` }), { stockFootage: CREDIT }), { createdBy: 'user' });
  const command = { type: 'asset.relink', assetId: `${w.id}_old`, replacementAssetId: `${w.id}_new` };
  const prepared = await prepareEditorCommand(w.db, w.id, command, { probeMedia: async () => ({ format: { duration: '5' } }) });
  const draft = commandEditorDraft(w.db, w.id, getEditorDraft(w.db, w.id).rev, command, prepared);
  applyEditorDraft(w.db, w.settings(), w.id, draft.rev);
  return facts(w);
}

test('a replaced stock clip is credited to its own author', async () => {
  const got = await lostClip('stock_video', 'pexels', 'Video by Ravi on Pexels');
  assert.equal(got.d.stockFootage, 'Pexels (pexels.com) — Ravi');
  assert.deepEqual(got.says(`Stock video: ${CREDIT}`), [false, false]);
  assert.deepEqual(got.says('Stock video: Pexels (pexels.com) — Ravi'), [true, true]);
});
