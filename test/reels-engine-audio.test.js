// R3 fix (6 Nov 2026): the premixed audio of a full 3D engine render is checked BEFORE any window is rendered.
// Found by the real-data acceptance run: the Bijli mix.wav is -11.3 LUFS, the job rendered all 11 windows for 13.6 minutes
// and only then refused the file (hf_loudness). Now: inside -14 +/-0.3 the file is used as it is (no re-encode); outside it is
// mastered into a new folder of the job's own snapshot (loudnorm two-pass, linear); a mix that needs more than 6 dB of gain, whose
// peak would go over the ceiling, whose loudness range loudnorm cannot keep linear, or that is still outside after mastering ends
// the job early, with the numbers, before any window. (Review follow-ups M, L1-L4 of 6 Nov.)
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
// About -19 LUFS (inside the 6 dB gain limit) with a near full-scale click every second: linear mastering to -14 would push the
// peak over the ceiling.
async function peaky(file) {
  const got = await tone(file, '0.18*sin(2*PI*440*t)+0.99*lt(mod(t,1),0.0001)');
  assert.ok(got.integratedLufs > -19.9 && got.integratedLufs < -15 && got.truePeakDbfs > -3, `fixture: ${got.integratedLufs} LUFS, ${got.truePeakDbfs} dBTP`);
  return got;
}
const r1 = (n) => Math.round(n * 10) / 10;
const noPath = (text, dir) => {
  assert.equal(stripAbsPaths(text), text, 'no absolute path');
  assert.ok(!text.includes(dir) && !text.includes('\\'), text);
};
// Fakes for the cases real audio cannot make cheaply: a loudnorm measurement with these values, then whatever `after` says.
const loudnormJson = (o) => `[Parsed_loudnorm_0 @ 0]\n${JSON.stringify({ input_i: '-11.00', input_tp: '-3.00', input_lra: '5.00', input_thresh: '-21.00', target_offset: '0.10', ...o })}\n`;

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

test('-11 LUFS: mastered to -14 +/-0.3 with true peak <= -1 dBTP into the work folder only; the source bytes are unchanged', async (t) => {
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
  assert.ok(Math.abs(out.integratedLufs + 14) <= 0.3, `mastered: ${out.integratedLufs}`);
  assert.ok(out.truePeakDbfs <= -1, `true peak ${out.truePeakDbfs}`);
  assert.equal(r.mastered.fromLufs, r1(src.integratedLufs));
  assert.ok(Math.abs(r.mastered.toLufs + 14) <= 0.3);
  assert.ok(Number.isFinite(r.mastered.fromTruePeak) && r.mastered.toTruePeak <= -1);
  assert.deepEqual(Object.keys(r.mastered).sort(), ['fromLufs', 'fromTruePeak', 'toLufs', 'toTruePeak']);
});

test('L2: -14.45 LUFS is outside the early band (+/-0.3) and is mastered, not passed through (the final gate keeps +/-0.5)', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  await toneAt(wav, -14.45);
  const r = await prepareEngineAudio({ wav, workDir: dir });
  assert.notEqual(r.file, wav);
  assert.ok(r.mastered && Math.abs(r.mastered.toLufs + 14) <= 0.3, JSON.stringify(r.mastered));
});

test('M: -19.5 LUFS needs 5.5 dB of gain, inside the 6 dB limit: still mastered', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  await toneAt(wav, -19.5);
  const r = await prepareEngineAudio({ wav, workDir: dir });
  const out = await audioStats(r.file);
  assert.ok(Math.abs(out.integratedLufs + 14) <= 0.3 && out.truePeakDbfs <= -1, `${out.integratedLufs} / ${out.truePeakDbfs}`);
});

test('M: -30 LUFS smooth tone would need 16 dB of gain (over the 6 dB limit): fails early with the numbers, nothing written', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  const src = await toneAt(wav, -30);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const err = await prepareEngineAudio({ wav, workDir: work }).then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'engine_audio_loudness', String(err?.code));
  assert.ok(err.message.includes(`${r1(src.integratedLufs)} LUFS`), err.message);
  assert.match(err.message, /would need 1[56](\.\d)? dB of gain/);
  assert.match(err.message, /so it was not mastered\. Nothing was rendered\.$/);
  assert.deepEqual(fs.readdirSync(work), []);
  noPath(err.message, dir);
});

test('loud peaks: linear mastering cannot reach -14 under the peak ceiling, so it fails early naming the numbers; no file is left, no host path', async (t) => {
  const dir = tmpDir(t, 'eng-aud-');
  const wav = path.join(dir, 'mix.wav');
  const src = await peaky(wav);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  const err = await prepareEngineAudio({ wav, workDir: work }).then(() => null, (e) => e);
  assert.ok(err instanceof AppError, String(err));
  assert.equal(err.code, 'engine_audio_loudness');
  assert.equal(err.retryable, false);
  assert.ok(err.message.includes(`${r1(src.integratedLufs)} LUFS`), err.message);
  assert.match(err.message, /push the peak over -1\.5 dBTP/);
  assert.match(err.message, /-14 LUFS/);
  assert.match(err.hint, /audio\.mix/, 'says which file to fix (by its spec field, never a path)');
  assert.deepEqual(fs.readdirSync(work), []);
  for (const text of [err.message, err.hint]) noPath(text, dir);
  assert.ok(KNOWN_ENGINE_CODES.includes('engine_audio_loudness'), 'the status route has plain words for the new code');
});

test('L1: a loudness range over 50 LU (loudnorm would quietly go dynamic) fails early with the number; nothing is mastered', async () => {
  const calls = [];
  const err = await prepareEngineAudio({
    wav: 'mix.wav', workDir: 'work',
    _audioStats: async () => ({ integratedLufs: -11, truePeakDbfs: -3 }),
    _ffmpeg: async (args) => { calls.push(args); return { stderr: loudnormJson({ input_lra: '55.20' }) }; },
  }).then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'engine_audio_loudness', String(err?.code));
  assert.match(err.message, /loudness range of 55\.2 LU/);
  assert.equal(calls.length, 1, 'only the measuring pass ran');
});

test('L2: a mastered result outside +/-0.3 (here -14.4) fails early with both measurements', async () => {
  const levels = [{ integratedLufs: -11, truePeakDbfs: -3 }, { integratedLufs: -14.4, truePeakDbfs: -5.6 }];
  const err = await prepareEngineAudio({
    wav: 'mix.wav', workDir: 'work', _audioStats: async () => levels.shift(), _ffmpeg: async () => ({ stderr: loudnormJson({}) }),
  }).then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'engine_audio_loudness', String(err?.code));
  assert.match(err.message, /-11 LUFS.*-14\.4 LUFS/);
  assert.match(err.message, /\+\/-0\.3/);
});

test('L4: mastering failing on a nearly full drive says so in plain words (no drive, no path); with room it does not', async () => {
  const run = (free) => prepareEngineAudio({
    wav: 'mix.wav', workDir: 'work', _audioStats: async () => ({ integratedLufs: -11, truePeakDbfs: -3 }),
    _ffmpeg: async (args) => { if (args.includes('null')) return { stderr: loudnormJson({}) }; throw new AppError('media_failed', 'ffmpeg exited with code 1: No space left on device D:\\x\\mix-mastered.wav'); },
    _freeMB: () => free,
  }).then(() => null, (e) => e);
  const low = await run(120);
  assert.ok(low instanceof AppError && low.code === 'engine_audio_loudness', String(low?.code));
  assert.match(low.message, /only 120 MB free/);
  assert.ok(!low.message.includes('\\') && !/[A-Z]:/.test(low.message), low.message);
  const roomy = await run(50_000);
  assert.ok(!/MB free/.test(roomy.message), roomy.message);
  assert.match(roomy.message, /failed/);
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

// Every mastered copy anywhere in a snapshot folder (the work folder has a random name the spec cannot know).
const masteredIn = (snapDir) => fs.readdirSync(snapDir, { recursive: true }).map(String)
  .filter((f) => path.basename(f) === MASTERED_NAME && !f.startsWith(`out${path.sep}`) && !f.startsWith('out/'));

async function world(t, makeMix, { mixRel = 'audio/mix.wav' } = {}) {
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
  const mix = path.join(projectDir, ...mixRel.split('/'));
  fs.mkdirSync(path.dirname(mix), { recursive: true });
  const src = await makeMix(mix);
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify({ ...SPEC, audio: { ...SPEC.audio, mix: mixRel } }));
  const w = { base, scratch, mix, src, mixSha: sha(mix), runs: [], imports: [], logs: [] };
  w.leftovers = () => (fs.existsSync(path.join(scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(scratch, SNAPSHOT_FOLDER)) : []);
  const answer = (extra) => ({ result: { ...GOOD, ...extra }, exitCode: 0, progress: {}, tail: [] });
  const run = async (o) => {
    const snapDir = path.dirname(o.specFile);
    w.runs.push({ dryRun: Boolean(o.options.dryRun), mastered: masteredIn(snapDir) });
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
  w.full = (extra = {}) => engineReelsJob({
    db: null, settings, reelsRoot, log: (m, d, l = 'info') => w.logs.push({ m, l }),
    payload: { projectDir, specFile: path.join(projectDir, 'reel.spec.json'), mode: 'full', importFile: path.join(projectDir, 'app-import.json'), contentId: 'cnt_1' },
    _run: run, _import: importer, _freeCommitMb: async () => 16_000, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(base, 'media'), systemDir: base },
    _tools: { reelEngineScratchDir: scratch }, _env: {}, ...extra,
  });
  return w;
}

test('job, -11 LUFS mix: mastered in the snapshot BEFORE the render, handed to the filing step, recorded and said in plain words; the original is unchanged', async (t) => {
  const w = await world(t, (f) => toneAt(f, -11));
  const out = await w.full();
  assert.deepEqual(w.runs.map((r) => r.dryRun), [true, false]);
  assert.equal(w.runs[0].mastered.length, 0, 'not yet at the dry run');
  assert.equal(w.runs[1].mastered.length, 1, 'the mastered file existed before the render started');
  const imp = w.imports[0];
  assert.equal(path.basename(imp.audioFile), MASTERED_NAME);
  assert.ok(imp.audioFile.startsWith(imp.snapDir + path.sep), 'inside the job snapshot');
  assert.match(path.relative(imp.snapDir, imp.audioFile), /^\.app-audio-[A-Za-z0-9]{6}[\\/]mix-mastered\.wav$/, 'L3: a fresh folder the spec cannot name');
  assert.equal(imp.audioExists, true);
  assert.equal(imp.opts.premixedAudio, true);
  assert.equal(sha(w.mix), w.mixSha, 'the reel folder mix.wav is unchanged');
  const m = out.audioMastered;
  assert.equal(m.fromLufs, Math.round(w.src.integratedLufs * 10) / 10);
  assert.ok(Math.abs(m.toLufs + 14) <= 0.3 && m.toTruePeak <= -1, JSON.stringify(m));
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
  const w = await world(t, peaky);
  const err = await w.full().then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'engine_audio_loudness', `${err?.code}: ${err?.message}`);
  assert.ok(err.message.includes(`${r1(w.src.integratedLufs)} LUFS`), err.message);
  assert.deepEqual(w.runs.map((r) => r.dryRun), [true], 'no render was started');
  assert.equal(w.imports.length, 0, 'nothing was filed');
  assert.equal(stripAbsPaths(err.message), err.message);
  assert.equal(sha(w.mix), w.mixSha);
  assert.deepEqual(w.leftovers(), []);
});

test('L3: a spec whose mix is literally out/mix-mastered.wav works - the input and the mastered copy are different files', async (t) => {
  const w = await world(t, (f) => toneAt(f, -11), { mixRel: 'out/mix-mastered.wav' });
  const out = await w.full();
  const imp = w.imports[0];
  assert.notEqual(imp.audioFile, path.join(imp.snapDir, 'out', MASTERED_NAME));
  assert.ok(Math.abs(out.audioMastered.toLufs + 14) <= 0.3, JSON.stringify(out.audioMastered));
  assert.equal(out.audioMastered.fromLufs, r1(w.src.integratedLufs), 'measured from the real input');
  assert.equal(sha(w.mix), w.mixSha);
  assert.deepEqual(w.leftovers(), []);
});

test('L3: a cancel right after the mastering removes the snapshot with the mastered copy in it; no render starts', async (t) => {
  const w = await world(t, (f) => toneAt(f, -11));
  const ac = new AbortController();
  let made = null;
  const err = await w.full({
    signal: ac.signal,
    _prepareAudio: async (o) => { const r = await prepareEngineAudio(o); made = r.file; ac.abort(new Error('stopped by the user')); return r; },
  }).then(() => null, (e) => e);
  assert.equal(err?.message, 'stopped by the user');
  assert.ok(made && !fs.existsSync(made), 'the mastered copy is gone');
  assert.deepEqual(w.runs.map((r) => r.dryRun), [true]);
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
