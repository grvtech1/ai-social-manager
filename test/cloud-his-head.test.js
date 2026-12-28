// A video that is rendered in the cloud stands where it stands on this PC: his own clip travels with the three numbers
// of his head, looked at once and here (`scanOwnClip`, src/media/his-place.js), never with the scan itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { buildCloudBundle } from '../src/cloud/bundle.js';
import { splitFrameOf } from '../src/media/render.js';
import { splitFrame } from '../src/media/slides.js';
import { scanTakeFace } from '../src/media/take-face.js';

/** A video told by his own clip (no real picture needed to pack it: the scan is made up). */
function contentWithOwnClip(db, settings) {
  const idea = getIdea('counter-arguments');
  const { id: contentId } = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const assetId = newId('ast');
  const file = path.join(paths.uploads, `${assetId}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'made-up clip');
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at) VALUES (?, 'presenter_video', ?, 'clip.mp4', 'x', 'user_upload', 'owned', 1, ?, ?)`, assetId, file, contentId, nowIso());
  addVersion(db, contentId, { ...packageFromIdea(idea, settings), presenter: { mode: 'camera', assetId } }, { createdBy: 'test' });
  return { contentId, assetId };
}

test('his own clip goes to the cloud with where his head is in it, looked at once and on this PC; a clip on another computer is not opened for that', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, assetId } = contentWithOwnClip(db, settings);
  let looked = 0;
  const scan = async () => { looked += 1; return { fps: 2, width: 360, height: 640, rows: Array.from({ length: 20 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, 0.42, 0.18, 1]) }; };
  const dir = path.join(paths.data, 'bundle-head');
  const sent = async () => {
    await buildCloudBundle({ db, settings, contentIds: [contentId], dir, scan });
    return JSON.parse(JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8')).jobs[0].assets.find((a) => a.id === assetId).meta_json);
  };
  assert.deepEqual(await sent(), { head: { faceY: 0.42, headTop: 0.267, neck: 0.519 }, size: { width: 360, height: 640 } }, 'three numbers and the size of the picture, never the scan');
  await sent();
  assert.equal(looked, 1);
  db.run('UPDATE assets SET path = ?, meta_json = NULL WHERE id = ?', '\\\\another-host\\share\\clip.mp4', assetId);
  await assert.rejects(sent, /points to another computer/);
  assert.equal(looked, 1);
});

test('the clip on top: the seam over a wide clip and over an upright one is the same in the cloud as on this PC', async () => {
  const seamOf = async (width, height) => {
    const db = freshDb();
    const settings = settingsFor(db);
    const { contentId, assetId } = contentWithOwnClip(db, settings);
    const rows = Array.from({ length: 20 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, 0.42, 0.3, 1]);
    // the scan as it comes from the script, read by the app's own scanTakeFace
    const scan = (file, options) => scanTakeFace(file, { ...options, run: async () => ({ stdout: JSON.stringify({ fps: 0.5, width, height, rows }) }) });
    const dir = path.join(paths.data, `bundle-seam-${width}`);
    await buildCloudBundle({ db, settings, contentIds: [contentId], dir, scan });
    const sent = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8')).jobs[0].assets.find((a) => a.id === assetId);
    const pkg = { presenter: { layout: 'split', splitOrder: 'clipTop', assetId }, scenes: [] };
    const here = splitFrameOf(db, settings, pkg);
    assert.deepEqual(splitFrameOf({ get: () => sent }, settings, pkg), here, `${width} x ${height}`);
    assert.doesNotMatch(sent.meta_json, /rows|takeFace/);
    return [here.seamY, splitFrame(settings, 'clipTop').seamY];
  };
  const [wide, plain] = await seamOf(1920, 1080);
  assert.equal(wide, plain, 'a wide picture is cut to the height of his part: the seam stays');
  const [upright] = await seamOf(1080, 1920);
  assert.ok(upright < plain, 'an upright one leaves room for his head');
});
