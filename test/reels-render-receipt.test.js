// Slice 1A B2: a native 3D render files a timing receipt (final MP4 sha256 + exact engine timeline sha256 + render identity) and
// the explicit segment -> package scene table, written at render time. Verified at filing; legacy renders (no engine timeline)
// file exactly as before. Real ffmpeg (tiny synthetic MP4s), a test database, no engine.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';
import { parseJson, sha256File } from '../src/core/util.js';
import { verifyRenderReceipt } from '../src/content/timing-receipt.js';
import { captionMatchCheck } from '../src/qc/checks.js';

const skip = !ffmpegVersion() && 'FFmpeg not installed';

function runInJob(fn) {
  const ctrl = new AbortController();
  let released = false;
  return withJobContext({ signal: ctrl.signal, active: true, ownsLease: () => !released }, fn).finally(() => { released = true; });
}

async function makeProject(dir) {
  const projectDir = path.join(dir, 'proj');
  fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
  const voice = path.join(projectDir, 'assets', 'vo.wav');
  await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=3', '-af', 'loudnorm=I=-14:TP=-1:LRA=11', '-ac', '1', '-c:a', 'pcm_s16le', voice], { timeoutMs: 20_000 }));
  return { projectDir, voice };
}

/** a renderer that writes a 3 s 1080x1920 30 fps picture (`color`) with the voice: two calls with other colours = two different cuts of the same length */
const renderer = (color = 'black') => async (projectDir) => {
  const outFile = path.join(projectDir, 'out', `render-${color}.mp4`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=1080x1920:r=30:d=3`, '-i', path.join(projectDir, 'assets', 'vo.wav'), '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-af', 'aformat=channel_layouts=mono,pan=stereo|c0=c0|c1=c0', '-c:a', 'aac', '-ar', '48000', '-shortest', outFile], { timeoutMs: 30_000 });
  return { outFile };
};

async function importSpec(db, settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  return { package: { ...pkg, scenes: [pkg.scenes[0], pkg.scenes[1], pkg.scenes[4]] }, ttsProvider: 'indicf5-clone', assets: [], coverAt: 0.5 }; // hook, s1, cta
}

/** three engine segments over 3 s; `cut` moves the boundaries (another cut of the same length) */
const timeline = (cut = 0, ids = ['one', 'two', 'three']) => ({
  fps: 30, durationS: 3,
  scenes: ids.map((id, i, all) => ({ segmentId: id, start: i === 0 ? 0 : (i * 3) / all.length + cut, end: i === all.length - 1 ? 3 : ((i + 1) * 3) / all.length + cut })),
  captions: [{ start: 0, end: 1, words: [{ start: 0.1, text: 'first' }] }],
});

async function file(t, { engineTimeline, color, logs = [] } = {}) {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube'] } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-receipt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const { projectDir, voice } = await makeProject(dir);
  const specFile = path.join(dir, 'spec.json');
  fs.writeFileSync(specFile, JSON.stringify(await importSpec(db, settings)));
  const filed = await runInJob(() => reelsRenderJob({
    db, settings, projectDir, voiceFile: voice, specFile, renderer: renderer(color), log: (m, _d, level) => logs.push([level ?? 'info', m]),
    _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }), _snapshotProject: (src) => src,
    ...(engineTimeline === undefined ? {} : { engineTimeline }),
  }));
  const render = db.get('SELECT * FROM renders WHERE id = ?', filed.renderId);
  return { db, filed, render, timings: parseJson(render.timings_json), logs };
}

test('native 3D: the filed render carries a receipt for its own MP4, its exact engine timeline and its render id; three segments map by position (table only, no scene times)', { skip }, async (t) => {
  const logs = [];
  const { render, timings, filed } = await file(t, { engineTimeline: timeline(), logs });
  const r = timings.timingReceipt;
  assert.equal(r.receiptVersion, 1);
  assert.equal(r.videoSha256, render.video_sha256);
  assert.equal(r.videoSha256, await sha256File(render.video_path));
  assert.equal(r.renderId, filed.renderId);
  assert.equal(r.fps, 30);
  assert.equal(r.range, null);
  assert.deepEqual(r.sceneIds, ['one', 'two', 'three']);
  assert.deepEqual(timings.sceneMap.by, 'position');
  // review fix (HIGH 1): position rows are a table for Review, not the render's scene times (the FB cut, retention, privacy and critic read timings.scenes)
  assert.deepEqual(timings.sceneMap.rows, [
    { segmentId: 'one', sceneId: 'hook', start: 0, end: 1 }, { segmentId: 'two', sceneId: 's1', start: 1, end: 2 }, { segmentId: 'three', sceneId: 'cta', start: 2, end: 3 }]);
  assert.deepEqual(timings.scenes, []);
  assert.ok(logs.some(([level, m]) => level === 'warn' && /matched by position only/.test(m)), JSON.stringify(logs));
  assert.deepEqual(timings.engineTimeline, timeline());
  assert.equal(verifyRenderReceipt(timings, render.video_sha256).ok, true);
});

test('native 3D: caption agreement stays a manual check (the on-screen words are not heard words)', { skip }, async (t) => {
  const { timings } = await file(t, { engineTimeline: timeline() });
  assert.equal(timings.timingMethod, 'estimated_from_word_count');
  assert.equal(captionMatchCheck(timings).status, 'manual');
});

test('native 3D: two cuts of the same length each verify with their own receipt; swapping their timelines fails; a byte-identical renamed MP4 still verifies', { skip }, async (t) => {
  const a = await file(t, { engineTimeline: timeline(0), color: 'black' });
  const b = await file(t, { engineTimeline: timeline(0.2), color: 'white' });
  assert.notEqual(a.render.video_sha256, b.render.video_sha256);
  assert.notEqual(a.timings.timingReceipt.timelineSha256, b.timings.timingReceipt.timelineSha256);
  assert.equal(verifyRenderReceipt(a.timings, a.render.video_sha256).ok, true);
  assert.equal(verifyRenderReceipt(b.timings, b.render.video_sha256).ok, true);
  const swapped = verifyRenderReceipt({ ...a.timings, engineTimeline: b.timings.engineTimeline }, a.render.video_sha256);
  assert.equal(swapped.ok, false);
  assert.match(swapped.why, /timeline differs/);
  assert.equal(verifyRenderReceipt(a.timings, b.render.video_sha256).ok, false, 'B\'s MP4 under A\'s receipt');
  const renamed = path.join(path.dirname(a.render.video_path), 'renamed-copy.mp4');
  fs.copyFileSync(a.render.video_path, renamed);
  assert.equal(verifyRenderReceipt(a.timings, await sha256File(renamed)).ok, true);
});

test('native 3D: segments that cannot be mapped keep scenes empty (no wrong scene) but the receipt still binds the cut', { skip }, async (t) => {
  const { timings, render } = await file(t, { engineTimeline: timeline(0, ['one', 'two']) });
  assert.deepEqual(timings.scenes, []);
  assert.equal(timings.sceneMap.by, null);
  assert.equal(timings.sceneMap.reason, 'count_mismatch');
  assert.deepEqual(timings.sceneMap.rows.map((x) => x.sceneId), [null, null]);
  assert.equal(verifyRenderReceipt(timings, render.video_sha256).ok, true);
});

test('native 3D: a timeline whose length is not the picture\'s files the old way (no receipt, no table) and says why', { skip }, async (t) => {
  const logs = [];
  const { timings } = await file(t, { engineTimeline: { ...timeline(), durationS: 5, scenes: [...timeline().scenes.slice(0, 2), { segmentId: 'three', start: 2, end: 5 }] }, logs });
  assert.equal(timings.timingReceipt, undefined);
  assert.equal(timings.sceneMap, undefined);
  assert.deepEqual(timings.scenes, []);
  assert.ok(logs.some(([level, m]) => level === 'warn' && /timeline/i.test(m)), JSON.stringify(logs));
});

test('legacy: without an engine timeline the timings are exactly the old shape', { skip }, async (t) => {
  const { timings } = await file(t, {});
  assert.deepEqual(Object.keys(timings), ['imported', 'scenes', 'lane', 'captionCues', 'slideIssues', 'captionIssues', 'timingMethod', 'timingNote', 'unheardScenes', 'unspokenScenes', 'captionSource']);
  assert.deepEqual(timings.scenes, []);
});
