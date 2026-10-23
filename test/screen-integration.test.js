// Screen tutorial mode, end to end (docs/SCREEN-TUTORIAL.md): a render plays a screen recording's clean copy (never
// the original) and speeds through its loading; the cloud bundle carries the clean copy, never the original, and
// claims none when there is none. The scan itself is given (a valid stored scan), so no Windows OCR runs here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { renderContent } from '../src/media/render.js';
import { buildCloudBundle } from '../src/cloud/bundle.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { nowIso, sha256File } from '../src/core/util.js';
import { optsHash, SCREEN_ANALYSIS_VERSION } from '../src/media/screen-analyze.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const hasTar = spawnSync(TAR, ['--version'], { windowsHide: true }).status === 0;
const LABEL = 'g•••@gmail.com';

const clip = (file, color, seconds) => ffmpeg(['-f', 'lavfi', '-i', `color=c=${color}:s=540x960:r=30:d=${seconds}`, '-pix_fmt', 'yuv420p', file]);

/**
 * A screen recording with a stored, valid scan: an email found and blurred into a clean copy; half a second of action,
 * then 19 s of loading (so even a 1-second point reaches it and speeds it up), then the result.
 * `brokenOriginal`: the original is not a video at all, so any read of it fails the render.
 */
async function scannedRecording(db, settings, contentId, { brokenOriginal = false } = {}) {
  const id = `ast_scr${Math.random().toString(36).slice(2, 8)}`;
  const original = path.join(paths.uploads, `${id}.mp4`);
  if (brokenOriginal) fs.writeFileSync(original, 'not a video: only the clean copy may be read');
  else await clip(original, 'red', 20);
  const clean = path.join(paths.uploads, `${id}.clean-0000test.mp4`);
  await clip(clean, 'green', 20);
  const sha = await sha256File(original);
  const cleanSha = await sha256File(clean);
  const screen = {
    v: SCREEN_ANALYSIS_VERSION, sha, opts: optsHash(settings), at: nowIso(),
    video: { w: 540, h: 960, duration: 20, fps: 30 },
    activity: [[0, 0.5, 'active'], [0.5, 19.5, 'idle'], [19.5, 20, 'active']],
    camera: { score: 0, stabilized: false },
    privacy: { status: 'ok', frames: 40, items: [{ id: 'p1', kind: 'email', label: LABEL, t0: 1, t1: 4, keep: false, keys: [{ t: 1.5, box: { x: 40, y: 600, w: 300, h: 40 } }] }], blurs: [{ x: 30, y: 590, w: 330, h: 60, t0: 1, t1: 4, item: 'p1' }] },
    clean: { file: clean, sha: cleanSha, blurred: 1, stabilized: false, normalized: false },
  };
  db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, privacy_checked, content_id, created_at, meta_json) VALUES (?, 'screen_recording', ?, 'screen.mp4', ?, 'user_upload', 'owned', 0, ?, ?, ?)",
    id, original, sha, contentId, nowIso(), JSON.stringify({ screen })
  );
  return { id, original, clean, sha, cleanSha };
}

function tutorialItem(db, settings, title) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  return { item, pkg: packageFromIdea(getIdea('token-basics'), settings) };
}

test('a render plays the clean copy, speeds through its loading, and records what the scan did', { timeout: 240_000 }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
  const { item, pkg: base } = tutorialItem(db, settings, 'Screen tutorial');
  const camera = path.join(paths.uploads, `camera-screen-${Date.now()}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', camera]);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, privacy_checked, content_id, created_at) VALUES ('ast_cam_scr', 'presenter_video', ?, 'camera.mp4', ?, 'user_upload', 'owned', 1, 1, ?, ?)", camera, await sha256File(camera), item.id, nowIso());
  const rec = await scannedRecording(db, settings, item.id, { brokenOriginal: true });
  const pkg = applyPresenter({ ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, visual: { type: 'media', assetId: rec.id, label: 'Real screen recording' } } : s)) }, { mode: 'camera', assetId: 'ast_cam_scr', layout: 'split', background: 'original' });
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  // The original cannot be decoded: the render can only succeed by reading the clean copy everywhere.
  const result = await renderContent({ db, secrets: null, settings, contentId: item.id });
  const render = db.get('SELECT * FROM renders WHERE id = ?', result.renderId);
  assert.equal(render.status, 'succeeded');
  const timings = JSON.parse(render.timings_json);
  assert.equal(timings.screen.length, 1);
  const [s] = timings.screen;
  assert.equal(s.assetId, rec.id);
  assert.equal(s.status, 'ok');
  assert.equal(s.cleanSha, rec.cleanSha);
  assert.deepEqual(s.kinds, { email: 1 });
  assert.equal(s.blurred, 1);
  assert.ok(s.idleSaved > 0, `idle saved ${s.idleSaved}`);
  assert.ok(timings.recordingNotes.some((n) => /loading and waiting sped through/.test(n.note)), JSON.stringify(timings.recordingNotes));
  assert.ok(!render.timings_json.includes(rec.clean), 'no clean-copy path in the render records');

  // The fingerprint follows the clean copy: a new scan (another clean copy) does not reuse this render.
  const meta = JSON.parse(db.get('SELECT meta_json FROM assets WHERE id = ?', rec.id).meta_json);
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, screen: { ...meta.screen, clean: { ...meta.screen.clean, sha: 'another-clean-copy' } } }), rec.id);
  const { canReuseRender } = await import('../src/media/render.js');
  assert.equal(canReuseRender(db, settings, item.id), false, 'a changed clean copy renders again');
});

test('the cloud bundle carries the clean copy, never the original; with no clean copy it claims none', { skip: !hasTar && 'no tar program', timeout: 120_000 }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { screenTutorial: { alwaysBlur: ['Asha Secretname'] } } });
  const { item, pkg: base } = tutorialItem(db, settings, 'Screen tutorial cloud');
  const rec = await scannedRecording(db, settings, item.id);
  addVersion(db, item.id, { ...base, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, visual: { type: 'media', assetId: rec.id, label: 'Real screen recording' } } : s)) }, { createdBy: 'test' });

  const packedSha = async (label) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `asm-scr-${label}-`));
    const b = await buildCloudBundle({ db, settings, contentIds: [item.id], dir });
    const out = fs.mkdtempSync(path.join(os.tmpdir(), `asm-scr-${label}-x-`));
    assert.equal(spawnSync(TAR, ['-xf', b.file, '-C', out], { windowsHide: true }).status, 0);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
    const asset = manifest.jobs[0].assets.find((a) => a.id === rec.id);
    return { sha: await sha256File(path.join(out, 'files', `${rec.id}.mp4`)), screen: JSON.parse(asset.meta_json).screen, text: JSON.stringify(manifest) };
  };

  const withClean = await packedSha('clean');
  assert.equal(withClean.sha, rec.cleanSha, 'the clean copy is what leaves the PC');
  assert.equal(withClean.screen.clean.shipped, true);
  assert.ok(!withClean.text.includes(LABEL), 'no masked labels');
  assert.ok(!withClean.text.includes('Secretname'), 'never his always-blur words');
  assert.ok(!withClean.text.includes(rec.clean) && !withClean.text.includes(paths.uploads), 'no PC paths');

  // A scan that found nothing to hide (no clean copy): the original goes, and no clean copy is claimed.
  const meta = JSON.parse(db.get('SELECT meta_json FROM assets WHERE id = ?', rec.id).meta_json);
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, screen: { ...meta.screen, privacy: { status: 'ok', frames: 40, items: [], blurs: [] }, clean: null } }), rec.id);
  const plain = await packedSha('plain');
  assert.equal(plain.sha, rec.sha);
  assert.equal(plain.screen.clean, null);
});
