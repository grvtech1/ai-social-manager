// R3 fix (6 Nov 2026): the premixed audio of a full 3D engine render is checked BEFORE any window is rendered.
// Found by the real-data acceptance run: the Bijli mix.wav is -11.3 LUFS, the job rendered all 11 windows for 13.6 minutes
// and only then refused the file (hf_loudness). Now: inside -14 +/-0.5 the file is used as it is (no re-encode); outside it is
// mastered into the job's own snapshot folder (loudnorm two-pass, linear); a mix that linear mastering cannot reach (the peak
// would go over the ceiling) or that is still outside after mastering ends the job early, with the numbers, before any window.
// Real ffmpeg (on PATH) on short synthetic wavs made here; the engine runner and the importer are fakes.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/reels-engine-audio.test.js
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from '../src/core/errors.js';
import { stripAbsPaths } from '../src/core/strip-paths.js';
import { audioStats, ffmpeg } from '../src/media/ffmpeg.js';
import { finalizeHfAudio } from '../src/media/hf-loudness.js';
import { MASTERED_NAME, prepareEngineAudio } from '../src/reels/engine-audio.js';
import { engineReelsJob, SNAPSHOT_FOLDER } from '../src/jobs/engine-reels.js';
import { reelsRenderJob } from '../src/jobs/reels-render.js';
import { KNOWN_ENGINE_CODES } from '../src/web/engine-reels-support.js';
import { freshDb, settingsFor } from './helpers.js';

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const tmpDir = (t, prefix) => {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
};

// A 4 s stereo wav from one expression of t (the same signal in both channels, as a finished mix would be).
async function tone(file, expr) {
  await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=48000:d=4`, '-ac', '2', '-c:a', 'pcm_s16le', file], { timeoutMs: 60_000 });
  return audioStats(file);
}
// A smooth 440 Hz tone at `lufs` (measured, then the amplitude corrected once: the level is linear in the amplitude).
async function toneAt(file, lufs) {
  const first = await tone(file, '0.1*sin(2*PI*440*t)');
  const amp = 0.1 * 10 ** ((lufs - first.integratedLufs) / 20);
  const got = await tone(file, `${amp.toFixed(6)}*sin(2*PI*440*t)`);
  assert.ok(Math.abs(got.integratedLufs - lufs) < 0.2, `fixture at ${lufs}: ${got.integratedLufs}`);
  return got;
}
// About -30 LUFS with a near full-scale click every second: linear mastering to -14 would push the peak far over the ceiling.
async function quietWithPeaks(file) {
  const got = await tone(file, '0.03*sin(2*PI*440*t)+0.99*lt(mod(t,1),0.0001)');
  assert.ok(got.integratedLufs < -25 && got.truePeakDbfs > -3, `fixture: ${got.integratedLufs} LUFS, ${got.truePeakDbfs} dBTP`);
  return got;
}

// ---- the preflight on its own ----

test('in the window (-14 LUFS): the file is used as it is - same path, same bytes, nothing written, nothing extra to say', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  await toneAt(wav, -14);
  const before = sha(wav);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const r = await prepareEngineAudio({ wav, workDir: work });
  assert.equal(r.file, wav);
  assert.equal(r.mastered, null);
  assert.equal(sha(wav), before);
  assert.deepEqual(fs.readdirSync(work), [], 'no re-encode');
});

test('-11 LUFS: mastered to -14 +/-0.5 with true peak <= -1 dBTP into the work folder only; the source bytes are unchanged', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  const src = await toneAt(wav, -11);
  const before = sha(wav);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const r = await prepareEngineAudio({ wav, workDir: work });
  assert.equal(r.file, path.join(work, MASTERED_NAME));
  assert.deepEqual(fs.readdirSync(work), [MASTERED_NAME]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['mix.wav', 'work'], 'nothing else next to the source');
  assert.equal(sha(wav), before, 'the source is never modified');
  const out = await audioStats(r.file);
  assert.ok(Math.abs(out.integratedLufs + 14) <= 0.5, `mastered: ${out.integratedLufs}`);
  assert.ok(out.truePeakDbfs <= -1, `true peak ${out.truePeakDbfs}`);
  assert.equal(r.mastered.fromLufs, Math.round(src.integratedLufs * 10) / 10);
  assert.ok(Math.abs(r.mastered.toLufs + 14) <= 0.5);
  assert.ok(Number.isFinite(r.mastered.fromTruePeak) && r.mastered.toTruePeak <= -1);
  assert.deepEqual(Object.keys(r.mastered).sort(), ['fromLufs', 'fromTruePeak', 'toLufs', 'toTruePeak']);
});

test('-30 LUFS smooth tone: linear mastering can reach -14 (the peak stays under the ceiling), so it is mastered', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  await toneAt(wav, -30);
  const r = await prepareEngineAudio({ wav, workDir: dir });
  const out = await audioStats(r.file);
  assert.ok(Math.abs(out.integratedLufs + 14) <= 0.5 && out.truePeakDbfs <= -1, `${out.integratedLufs} / ${out.truePeakDbfs}`);
});

test('-30 LUFS with loud peaks: linear mastering cannot reach -14, so it fails early naming the numbers; no file is left, no host path', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  const src = await quietWithPeaks(wav);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const err = await prepareEngineAudio({ wav, workDir: work }).then(() => null, (e) => e);
  assert.ok(err instanceof AppError, String(err));
  assert.equal(err.code, 'engine_audio_loudness');
  assert.equal(err.retryable, false);
  assert.ok(err.message.includes(`${Math.round(src.integratedLufs * 10) / 10} LUFS`), err.message);
  assert.match(err.message, /dBTP/);
  assert.match(err.message, /-14 LUFS/);
  assert.match(err.hint, /audio\.mix/, 'says which file to fix (by its spec field, never a path)');
  assert.deepEqual(fs.readdirSync(work), []);
  for (const text of [err.message, err.hint]) {
    assert.equal(stripAbsPaths(text), text, 'no absolute path');
    assert.ok(!text.includes(dir) && !text.includes('\\'), text);
  }
  assert.ok(KNOWN_ENGINE_CODES.includes('engine_audio_loudness'), 'the status route has plain words for the new code');
});

test('a file that is not sound: fails early in plain words without the path of this PC', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  fs.writeFileSync(wav, 'RIFF-not-a-wav');
  const err = await prepareEngineAudio({ wav, workDir: dir }).then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'engine_audio_loudness', String(err?.code));
  assert.ok(!err.message.includes(dir) && stripAbsPaths(err.message) === err.message, err.message);
});

// ---- inside the engine.reels job ----

const SPEC = {
  version: 1, title: 'T', fps: 30, duration: 24, size: [1080, 1920], scratch: 'C:/tmp/bijli-scratch-full',
  timeline: 'stage/timeline.json', sources: 'research/sources.md',
  audio: { voice: 'voice/vo.wav', mix: 'audio/mix.wav' },
  mouth: { vo: 'voice/vo.wav', schedule: 'audio/mouth-sched.json' },
  scenes: { A: 'scenes/a.js' },
  beats: [{ id: 'b1', a: 0, b: 24, scene: 'A' }],
};
const FILES = {
  'stage/timeline.json': '{"dur":24}', 'research/sources.md': '# s', 'voice/vo.wav': 'RIFF-voice', 'audio/mouth-sched.json': '{"cues":[1]}',
  'scenes/a.js': "export default { id: 'A' };\n", 'app-import.json': '{"package":{}}',
};
const GOOD = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '' };

async function world(t, makeMix) {
  const base = tmpDir(t, 'eng-aud-job-');
  const reelsRoot = path.join(base, 'reels');
  const projectDir = path.join(reelsRoot, 'bijli');
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  for (const [name, body] of Object.entries(FILES)) {
    const file = path.join(projectDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  const mix = path.join(projectDir, 'audio', 'mix.wav');
  const src = await makeMix(mix);
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify(SPEC));
  const w = { base, scratch, mix, src, mixSha: sha(mix), runs: [], imports: [], logs: [] };
  w.leftovers = () => (fs.existsSync(path.join(scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(scratch, SNAPSHOT_FOLDER)) : []);
  const answer = (extra) => ({ result: { ...GOOD, ...extra }, exitCode: 0, progress: {}, tail: [] });
  const run = async (o) => {
    const snapDir = path.dirname(o.specFile);
    w.runs.push({ dryRun: Boolean(o.options.dryRun), masteredThere: fs.existsSync(path.join(snapDir, 'out', MASTERED_NAME)) });
    if (o.options.dryRun) return answer({ windows: { total: 3, cached: 3, rendered: 0 } });
    fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
    fs.writeFileSync(o.options.out, Buffer.alloc(2048, 7));
    return answer({ windows: { total: 3, cached: 3, rendered: 0 }, secs: 1, outputs: [{ kind: 'video', path: o.options.out, bytes: 2048, sha256: 'a'.repeat(64) }] });
  };
  const importer = async (opts) => {
    const snapDir = opts._snapshotProject(opts.projectDir, 'ignored');
    const rec = { opts, snapDir, audioFile: opts.premixedAudioFile ?? null };
    rec.audioExists = rec.audioFile ? fs.existsSync(rec.audioFile) : null;
    w.imports.push(rec);
    await opts.renderer(snapDir, { signal: opts.signal, log: opts.log });
    return { contentId: 'cnt_1', versionId: 'ver_1', renderId: 'rnd_1' };
  };
  const settings = { engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5 } };
  w.full = () => engineReelsJob({
    db: null, settings, reelsRoot, log: (m, d, l = 'info') => w.logs.push({ m, l }),
    payload: { projectDir, specFile: path.join(projectDir, 'reel.spec.json'), mode: 'full', importFile: path.join(projectDir, 'app-import.json'), contentId: 'cnt_1' },
    _run: run, _import: importer, _freeCommitMb: async () => 16_000, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(base, 'media'), systemDir: base },
    _tools: { reelEngineScratchDir: scratch }, _env: {},
  });
  return w;
}

test('job, -11 LUFS mix: mastered in the snapshot BEFORE the render, handed to the filing step, recorded and said in plain words; the original is unchanged', async (t) => {
  const w = await world(t, (f) => toneAt(f, -11));
  const out = await w.full();
  assert.deepEqual(w.runs.map((r) => r.dryRun), [true, false]);
  assert.equal(w.runs[1].masteredThere, true, 'the mastered file existed before the render started');
  const imp = w.imports[0];
  assert.equal(path.basename(imp.audioFile), MASTERED_NAME);
  assert.ok(imp.audioFile.startsWith(imp.snapDir + path.sep), 'inside the job snapshot');
  assert.equal(imp.audioExists, true);
  assert.equal(imp.opts.premixedAudio, true);
  assert.equal(sha(w.mix), w.mixSha, 'the reel folder mix.wav is unchanged');
  const m = out.audioMastered;
  assert.equal(m.fromLufs, Math.round(w.src.integratedLufs * 10) / 10);
  assert.ok(Math.abs(m.toLufs + 14) <= 0.5 && m.toTruePeak <= -1, JSON.stringify(m));
  const said = w.logs.find((l) => /^Audio was /.test(l.m));
  assert.ok(said, JSON.stringify(w.logs.map((l) => l.m)));
  assert.equal(said.m, `Audio was ${m.fromLufs} LUFS, mastered to ${m.toLufs} LUFS in this job. Your original file is unchanged.`);
  for (const l of w.logs) assert.equal(stripAbsPaths(l.m), l.m, `no path in: ${l.m}`);
  assert.deepEqual(w.leftovers(), [], 'the snapshot (and the mastered copy in it) is removed');
});

test('job, -14 LUFS mix: no mastering, nothing extra handed on, recorded or said', async (t) => {
  const w = await world(t, (f) => toneAt(f, -14));
  const out = await w.full();
  assert.equal(w.imports[0].audioFile, null);
  assert.equal(out.audioMastered, undefined);
  assert.ok(!w.logs.some((l) => /^Audio was |LUFS/.test(l.m)), JSON.stringify(w.logs.map((l) => l.m)));
  assert.equal(sha(w.mix), w.mixSha);
});

test('job, mix that cannot be mastered linearly: ends early with the numbers - after the dry run, before any window render or filing', async (t) => {
  const w = await world(t, quietWithPeaks);
  const err = await w.full().then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'engine_audio_loudness', `${err?.code}: ${err?.message}`);
  assert.ok(err.message.includes(`${Math.round(w.src.integratedLufs * 10) / 10} LUFS`), err.message);
  assert.deepEqual(w.runs.map((r) => r.dryRun), [true], 'no render was started');
  assert.equal(w.imports.length, 0, 'nothing was filed');
  assert.equal(stripAbsPaths(err.message), err.message);
  assert.equal(sha(w.mix), w.mixSha);
  assert.deepEqual(w.leftovers(), []);
});

// ---- wording on the engine path (the HyperFrames path keeps its own words) ----

test('wording: the engine path log says 3D reel engine (not HyperFrames) and the mastered file is the finalize source; the HyperFrames path is unchanged', async (t) => {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const stop = new Error('stop after finalize');
  const call = (extra) => {
    const dir = tmpDir(t, 'eng-aud-word-');
    const project = path.join(dir, 'project');
    fs.mkdirSync(path.join(project, 'audio'), { recursive: true });
    fs.writeFileSync(path.join(project, 'audio', 'mix.wav'), 'RIFF');
    fs.writeFileSync(path.join(project, 'import.json'), JSON.stringify({ package: packageFromIdea(getIdea('agents-explained'), settings), coverAt: 0.5 }));
    fs.writeFileSync(path.join(dir, 'raw.mp4'), 'x');
    const paths = { projectDir: project, voiceFile: path.join(project, 'audio', 'mix.wav'), specFile: path.join(project, 'import.json') };
    const logs = [];
    const seen = [];
    const p = reelsRenderJob({
      db, settings, ...paths, log: (m) => logs.push(m), renderer: async () => ({ outFile: path.join(dir, 'raw.mp4') }),
      _validatePaths: () => paths, _snapshotProject: () => project,
      _finalize: async (raw, source, outMp4, opts) => { seen.push({ source, opts }); throw stop; }, ...extra(dir),
    });
    return { p, logs, seen, project };
  };
  const engine = call((dir) => ({ premixedAudio: true, premixedAudioFile: path.join(dir, 'out', MASTERED_NAME) }));
  assert.equal(await engine.p.then(() => null, (e) => e), stop);
  assert.ok(engine.logs.some((m) => /running the 3D reel engine/.test(m)), JSON.stringify(engine.logs));
  assert.ok(!engine.logs.some((m) => /HyperFrames|score \+ SFX/.test(m)), JSON.stringify(engine.logs));
  assert.equal(path.basename(engine.seen[0].source), MASTERED_NAME);
  assert.equal(engine.seen[0].opts.premixed, true);
  assert.equal(engine.seen[0].opts.engineMix, true);
  const asIs = call(() => ({ premixedAudio: true }));
  assert.equal(await asIs.p.then(() => null, (e) => e), stop);
  assert.equal(asIs.seen[0].source, path.join(asIs.project, 'audio', 'mix.wav'), 'not mastered: the snapshot copy, as before');
  const hf = call(() => ({}));
  assert.equal(await hf.p.then(() => null, (e) => e), stop);
  assert.ok(hf.logs.some((m) => /running HyperFrames renderer/.test(m)), 'HyperFrames path text unchanged');
  assert.notEqual(hf.seen[0].opts.engineMix, true);
});

test('wording: the final loudness gate still refuses a wrong final; on the engine path it names the 3D engine and premixed audio, not score + SFX', async () => {
  const fake = (lufs) => ({ _ffmpeg: async () => ({ stderr: '' }), _audioStats: async () => ({ integratedLufs: lufs }) });
  const engine = await finalizeHfAudio('raw.mp4', 'mix.wav', 'final.mp4', { premixed: true, engineMix: true, ...fake(-11.3) }).then(() => null, (e) => e);
  assert.equal(engine.code, 'hf_loudness');
  assert.match(engine.message, /-11\.3 LUFS/);
  assert.match(`${engine.message} ${engine.hint}`, /3D reel engine/);
  assert.match(`${engine.message} ${engine.hint}`, /premixed audio/);
  assert.ok(!/score \+ SFX|voice/i.test(`${engine.message} ${engine.hint}`), `${engine.message} | ${engine.hint}`);
  const silent = await finalizeHfAudio('raw.mp4', 'mix.wav', 'final.mp4', { premixed: true, engineMix: true, ...fake(NaN) }).then(() => null, (e) => e);
  assert.ok(!/voice/i.test(`${silent.message} ${silent.hint}`), `${silent.message} | ${silent.hint}`);
  const c3 = await finalizeHfAudio('raw.mp4', 'mix.wav', 'final.mp4', { premixed: true, ...fake(-11.3) }).then(() => null, (e) => e);
  assert.match(c3.hint, /score \+ SFX/, 'the C3 mix path keeps its words');
  assert.deepEqual(await finalizeHfAudio('raw.mp4', 'mix.wav', 'final.mp4', { premixed: true, engineMix: true, ...fake(-14.2) }), { lufs: -14.2 });
});
