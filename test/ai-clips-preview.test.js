// P1D D5: an AI clip made for the Make screen is a PREVIEW run. It makes the clip and keeps its asset, but it attaches nothing:
// no new version, no render, no approval change (the looks go into the video only with Next: Check).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { dispatchClipRun, getClipRun, pollClipRun, queueAiClips } from '../src/cloud/ai-clips.js';

const clipsToken = { has: (n) => ['kaggle_api_token', 'kaggle_api_token_2'].includes(n), get: async (n) => ({ kaggle_api_token: 'KGAT_main', kaggle_api_token_2: 'KGAT_clips' })[n] ?? null };
const SHOT = 'Close-up of two hands moving paper cards along one fixed line on a wooden desk, step by step';
const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const quiet = () => {};
const step = (fn, db, settings, runId, kaggle) => fn({ db, secrets: clipsToken, settings, runId, log: quiet, client: kaggle });

function videoWith(db, settings, edit = (pkg) => pkg) {
  const item = createContentItem(db, { title: 'Workflow vs agent', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, edit(packageFromIdea(getIdea('agents-explained'), settings)), { createdBy: 'test' });
  return { contentId: item.id, versionId: v.id };
}

async function realClip(name) {
  const file = path.join(paths.data, `${name}-${Math.random().toString(36).slice(2, 8)}.mp4`);
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=448x832:rate=24:duration=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', file]);
  return file;
}

function fakeKaggle({ blobs }) {
  const items = new Set();
  const look = (slug) => {
    if (!items.has(slug)) throw Object.assign(new Error('Kaggle refused the request (403)'), { code: 'kaggle_auth' });
  };
  return {
    items,
    whoami: async () => 'testowner',
    uploadFile: async (file, name) => `tok-${name}`,
    createDataset: async (d) => { items.add(d.slug); },
    datasetStatus: async ({ slug }) => { look(slug); return 'READY'; },
    saveKernel: async (k) => { items.add(k.slug); return { ref: `${k.owner}/${k.slug}`, url: `https://www.kaggle.com/code/${k.owner}/${k.slug}`, versionNumber: 1 }; },
    kernelStatus: async ({ slug }) => { look(slug); return { status: 'COMPLETE', failureMessage: null }; },
    kernelOutput: async () => ({ files: Object.keys(blobs).map((url) => ({ fileName: path.posix.basename(url), url })), log: '' }),
    download: async (url, dest) => { fs.copyFileSync(blobs[url], dest); },
    deleteDataset: async ({ slug }) => { items.delete(slug); },
    deleteKernel: async ({ slug }) => { items.delete(slug); },
  };
}

const counts = (db, contentId) => ({
  versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId).n,
  renders: db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n,
  clips: db.get("SELECT COUNT(*) AS n FROM assets WHERE kind = 'ai_video' AND content_id = ?", contentId).n,
});

test('queueAiClips with preview writes preview on every task; a run without it has no such mark', () => {
  const db = freshDb('clip-preview-queue');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's1', shot: SHOT }], { preview: true });
    assert.deepEqual(run.tasks.map((t) => t.preview), [true]);
    db.run("UPDATE ai_clip_runs SET status = 'cancelled' WHERE id = ?", run.id);
    const plain = queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's1', shot: SHOT }]);
    assert.ok(plain.tasks.every((t) => !('preview' in t)), 'a normal run is written as before');
  } finally {
    db.close();
  }
});

test('a preview may be asked for a line that shows a text card now (the look is only a try); the opening still never takes a clip', () => {
  const db = freshDb('clip-preview-blocked');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId } = videoWith(db, settings, (pkg) => ({
      ...pkg, scenes: pkg.scenes.map((s) => (s.id === 's1' ? { ...s, broll: { kind: 'motion', motion: { type: 'big', value: '3 steps' } } } : s)),
    }));
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's1', shot: SHOT }]), /already has a/, 'a normal run still keeps the clip he chose');
    assert.throws(() => queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 'hook', shot: SHOT }], { preview: true }), /opening stays/);
    const run = queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's1', shot: SHOT }], { preview: true });
    assert.equal(run.status, 'queued');
  } finally {
    db.close();
  }
});

test('a preview run that comes home keeps the clip and attaches nothing: no version, no render, the script as it was', { skip: noFfmpeg }, async () => {
  const db = freshDb('clip-preview-run');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId, versionId } = videoWith(db, settings);
    const before = counts(db, contentId);
    const run = queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's1', shot: SHOT }], { preview: true });
    const kaggle = fakeKaggle({ blobs: { 'https://out/s1.mp4': await realClip('s1') } });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    await step(pollClipRun, db, settings, run.id, kaggle); // starts the notebook
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'done');
    const done = getClipRun(db, run.id);
    assert.deepEqual(done.result.attached, []);
    assert.equal(done.result.note, null, 'nothing to explain: a preview attaches nothing on purpose');
    assert.equal(currentVersion(db, contentId).id, versionId, 'no new version');
    assert.deepEqual(counts(db, contentId), { ...before, clips: before.clips + 1 }, 'only the clip asset is new');
    const asset = db.get("SELECT id FROM assets WHERE kind = 'ai_video' AND content_id = ?", contentId);
    assert.deepEqual(done.result.clips, [{ sceneId: 's1', assetId: asset.id }], 'the made clip is kept in the run');
    const pkg = currentVersion(db, contentId).package;
    assert.equal(pkg.scenes.find((s) => s.id === 's1').broll, undefined);
    assert.notEqual(pkg.disclosures.syntheticVideo, true, 'the video is not an AI video until the clip goes in');
  } finally {
    db.close();
  }
});

test('a preview that comes home after the video was approved leaves the approval alone and says nothing about it', { skip: noFfmpeg }, async () => {
  const db = freshDb('clip-preview-approved');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { contentId, versionId } = videoWith(db, settings);
    const run = queueAiClips(db, settings, clipsToken, contentId, [{ sceneId: 's1', shot: SHOT }], { preview: true });
    const kaggle = fakeKaggle({ blobs: { 'https://out/s1.mp4': await realClip('s1') } });
    await step(dispatchClipRun, db, settings, run.id, kaggle);
    await step(pollClipRun, db, settings, run.id, kaggle);
    db.run("UPDATE content_items SET state = 'approved', approved_version_id = ? WHERE id = ?", versionId, contentId);
    const r = await step(pollClipRun, db, settings, run.id, kaggle);
    assert.equal(r.status, 'done');
    const item = db.get('SELECT state, approved_version_id FROM content_items WHERE id = ?', contentId);
    assert.deepEqual({ ...item }, { state: 'approved', approved_version_id: versionId });
    assert.equal(getClipRun(db, run.id).result.note, null, 'no "approved meanwhile" note: nothing was to be attached');
    assert.equal(counts(db, contentId).clips, 1);
  } finally {
    db.close();
  }
});
