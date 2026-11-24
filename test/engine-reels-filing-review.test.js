// Slice 1A B2 pass condition: an offline 3D spec with TWO picture scenes and distinct audio cues (B1's range fixture: scene card
// 0-1.5 s with a 1 kHz beep at 0.9 s, scene num 1.5-3 s with a 2 kHz beep at 2.2 s; its chapters split into three so they map onto a
// valid three-scene package) goes through the ACTUAL engine.reels job (full) and the ACTUAL filing step (reelsRenderJob) into Review.
// Faked: only the engine child (it writes a real two-colour MP4 the way render.mjs would), the audio pre-check (pass-through) and the
// loudness finalizer (a plain mux: a beep-only mix would be distorted by -14 LUFS normalisation). Real: the spec sanitiser, the
// snapshot, the timeline + receipt + scene table, the files, the database, Review's player model, the decoded picture and sound.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { engineReelsJob } from '../src/jobs/engine-reels.js';
import { reelsRenderJob } from '../src/jobs/reels-render.js';
import { contentDetail } from '../src/content/store.js';
import { verifyRenderReceipt } from '../src/content/timing-receipt.js';
import { CUES, RATE, writeBeepWav, decodeAudio, onsets, frameRgb } from './engine/helpers/range-fixture.mjs';

const skip = !ffmpegVersion() && 'FFmpeg not installed';
const FX = path.join(import.meta.dirname, 'engine', 'fixtures');
const FRAME = 1 / 30;
const COLOR = { card: 'red', num: 'blue' };

async function threeScenePackage(settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  return { ...pkg, scenes: [pkg.scenes[0], pkg.scenes[1], pkg.scenes[4]] }; // hook (hook), s1 (explanation), cta (cta)
}

async function reelWorld(t) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-fr-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const reelsRoot = path.join(base, 'reels');
  const projectDir = path.join(reelsRoot, 'rangefx');
  fs.mkdirSync(path.join(projectDir, 'scenes'), { recursive: true });
  for (const f of ['scenes/card.js', 'scenes/num.js', 'mouth.json']) fs.copyFileSync(path.join(FX, f), path.join(projectDir, f));
  const raw = JSON.parse(fs.readFileSync(path.join(FX, 'range.spec.json'), 'utf8'));
  const spec = { ...raw, audio: { mix: 'mix.wav' }, chapters: [{ id: 'one', a: 0, b: 1.5 }, { id: 'two', a: 1.5, b: 2.5 }, { id: 'three', a: 2.5, b: 3 }] };
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify(spec));
  writeBeepWav(path.join(projectDir, 'mix.wav'), raw.duration, CUES);
  const db = freshDb();
  const settings = { ...settingsFor(db, { publishing: { platforms: ['youtube'] } }), engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5 } };
  fs.writeFileSync(path.join(projectDir, 'app-import.json'), JSON.stringify({ package: await threeScenePackage(settings), ttsProvider: 'indicf5-clone', assets: [], coverAt: 0.5 }));
  return { base, db, settings, reelsRoot, projectDir, scratch: path.join(base, 'scratch') };
}

// the engine child: a dry run says how many windows; the render writes the reel's picture (card red 0-1.5 s, num blue 1.5-3 s) to --out
async function fakeEngine(o) {
  if (o.options.dryRun) return { result: { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '', windows: { total: 1, cached: 0, rendered: 0 } }, exitCode: 0 };
  fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
  await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${COLOR.card}:s=1080x1920:r=30:d=1.5`, '-f', 'lavfi', '-i', `color=c=${COLOR.num}:s=1080x1920:r=30:d=1.5`,
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', o.options.out], { timeoutMs: 60_000 });
  const bytes = fs.statSync(o.options.out).size;
  return { result: { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '', windows: { total: 1, cached: 0, rendered: 1 }, outputs: [{ kind: 'video', path: o.options.out, bytes }] }, exitCode: 0 };
}

// the loudness step replaced by a plain mux of the engine's mix (picture copied, sound padded to the picture)
async function plainMux(raw, wav, out) {
  await ffmpeg(['-y', '-v', 'error', '-i', raw, '-i', wav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-af', 'apad', '-shortest', '-movflags', '+faststart', out], { timeoutMs: 60_000 });
  return { lufs: -14 };
}

async function fileReel(w, contentId) {
  return engineReelsJob({
    db: w.db, settings: w.settings, reelsRoot: w.reelsRoot, log: () => {},
    payload: { projectDir: w.projectDir, specFile: path.join(w.projectDir, 'reel.spec.json'), mode: 'full', importFile: path.join(w.projectDir, 'app-import.json'), ...(contentId && { contentId }) },
    _run: fakeEngine, _import: (opts) => reelsRenderJob({ ...opts, _finalize: plainMux }), _prepareAudio: async ({ wav }) => ({ file: wav, mastered: null }),
    _freeCommitMb: async () => 16_000, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(w.base, 'media'), systemDir: w.base }, _tools: { reelEngineScratchDir: w.scratch }, _env: {},
  });
}

/** Review: the content detail as GET /api/content/:id reads it, with one QC finding at 2.20 s made on this render */
async function review(w, contentId, renderId) {
  w.db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('qc'), contentId,
    w.db.get('SELECT version_id FROM renders WHERE id = ?', renderId).version_id, renderId, 'warn',
    JSON.stringify([{ id: 'audio.peak', label: 'A loud moment', group: 'Audio', status: 'warn', detail: 'A sharp sound at 2.20 s.' }]), nowIso());
  const d = { ...contentDetail(w.db, contentId), urls: { video: '/files/media/x/final.mp4' }, qcOverridable: [], costs: 0, next: { action: 'approve' } };
  globalThis.document ??= (await import('./v2-fake-dom.mjs')).createDocument();
  globalThis.window ??= globalThis;
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  const core = await import('../public/v2/shared/status-model.js');
  const api = await import('../public/v2/features/videos/videos.api.js');
  return { d, m: api.buildDetailModel(d, core.toVideo(d.item, { posts: [], jobs: [] })) };
}

const mean = (rgb) => { const s = [0, 0, 0]; for (let i = 0; i < rgb.length; i += 3) { s[0] += rgb[i]; s[1] += rgb[i + 1]; s[2] += rgb[i + 2]; } return s.map((v) => v / (rgb.length / 3)); };
const isRed = (f) => { const [r, , b] = mean(f); return r > 150 && b < 80; };
const isBlue = (f) => { const [r, , b] = mean(f); return b > 150 && r < 80; };

test('two mapped picture scenes with distinct sound cues: job -> filing -> Review; steps, findings and receipt match the picture and sound', { skip, timeout: 240_000 }, async (t) => {
  const w = await reelWorld(t);
  const filed = await fileReel(w);
  const render = w.db.get('SELECT * FROM renders WHERE id = ?', filed.renderId);
  const timings = JSON.parse(render.timings_json);

  // the receipt binds THIS file, the exact engine timeline and the render id; the scene table maps by position
  assert.equal(timings.timingReceipt.videoSha256, await sha256File(render.video_path));
  assert.equal(timings.timingReceipt.renderId, filed.renderId);
  assert.deepEqual(timings.timingReceipt.sceneIds, ['one', 'two', 'three']);
  assert.equal(verifyRenderReceipt(timings, render.video_sha256).ok, true);
  assert.equal(timings.sceneMap.by, 'position');
  assert.deepEqual(timings.sceneMap.rows.map((s) => [s.segmentId, s.sceneId, s.start, s.end]), [['one', 'hook', 0, 1.5], ['two', 's1', 1.5, 2.5], ['three', 'cta', 2.5, 3]]);
  assert.deepEqual(timings.scenes, [], 'review fix HIGH 1: a position table is not the render\'s scene times');

  // Review: steps at the exact starts; matched BY POSITION (the fixture's ids one/two/three are not package ids), so each is
  // "Part n (likely <role>)" and the finding at 2.20 s keeps its seek and the likely label but claims no scene (re-review fix)
  const { m } = await review(w, filed.contentId, filed.renderId);
  assert.deepEqual(m.player.chapters.map((c) => [c.at, c.label, c.sceneId]), [[0, 'Part 1 (likely Hook)', null], [1.5, 'Part 2 (likely Explanation)', null], [2.5, 'Part 3 (likely Call to action)', null]]);
  assert.equal(m.player.source, 'render.mp4');
  const [f] = m.player.warnings;
  assert.deepEqual({ at: f.at, renderId: f.renderId, videoSha256: f.videoSha256, timelineSha256: f.timelineSha256, sceneId: f.sceneId, sceneLabel: f.sceneLabel },
    { at: 2.2, renderId: filed.renderId, videoSha256: render.video_sha256, timelineSha256: timings.timingReceipt.timelineSha256, sceneId: null, sceneLabel: 'Part 2 (likely Explanation)' });
  // caption agreement stays manual: QC reads the same timings
  const { captionMatchCheck } = await import('../src/qc/checks.js');
  assert.equal(captionMatchCheck(timings).status, 'manual');

  // the seek points match the picture being watched: the step "Explanation" (1.5 s = frame 45) is the first frame of scene num;
  // frame 44 is still scene card
  assert.ok(isRed(frameRgb(render.video_path, 44)), 'frame 44 is scene card');
  assert.ok(isBlue(frameRgb(render.video_path, 45)), 'frame 45 (the step at 1.5 s) is scene num');
  // and the sound: each cue is heard within one frame of its reel time in the FILED file (the finding at 2.20 s seeks onto the 2 kHz cue)
  const heard = onsets(decodeAudio(render.video_path));
  assert.equal(heard.length, 2, JSON.stringify(heard));
  for (const [i, cue] of CUES.entries()) {
    assert.ok(Math.abs(heard[i].t - cue.t) <= FRAME, `cue ${cue.hz} Hz at ${cue.t} s heard at ${heard[i].t.toFixed(4)} s`);
    assert.ok(Math.abs(heard[i].hz - cue.hz) < cue.hz * 0.1, `cue ${i} pitch ${heard[i].hz}`);
  }
  t.diagnostic(`onset errors ms: ${heard.map((h, i) => ((h.t - CUES[i].t) * 1000).toFixed(2)).join(', ')} (sample rate ${RATE})`);
});

test('repeated: filing the same reel again on the same item gives the same item, segment ids, scene ids and timeline hash', { skip, timeout: 240_000 }, async (t) => {
  const w = await reelWorld(t);
  const a = await fileReel(w);
  const b = await fileReel(w, a.contentId);
  assert.equal(b.contentId, a.contentId);
  const ta = JSON.parse(w.db.get('SELECT timings_json FROM renders WHERE id = ?', a.renderId).timings_json);
  const tb = JSON.parse(w.db.get('SELECT timings_json FROM renders WHERE id = ?', b.renderId).timings_json);
  assert.deepEqual(tb.sceneMap, ta.sceneMap);
  assert.deepEqual(tb.timingReceipt.sceneIds, ta.timingReceipt.sceneIds);
  assert.equal(tb.timingReceipt.timelineSha256, ta.timingReceipt.timelineSha256);
  assert.notEqual(b.renderId, a.renderId, 'each filing is its own render row, with its own receipt');
  assert.equal(tb.timingReceipt.renderId, b.renderId);
});
