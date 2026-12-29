// R3-PORT-3: the engine.reels job (src/jobs/engine-reels.js) and the small tagged edits around it.
// The engine runner and the importer are fakes here (their own tests are reels-engine-runner.test.js and reels-render*.test.js);
// everything else is real: the settings check, the path checks, the spec sanitiser, the snapshot, the disk guard, the files.
// Proves: the job is OFF unless the setting is on; it refuses paths outside the reels folder; the engine only ever sees the
// SANITIZED spec in a snapshot; the reel id is stable; the disk and memory guards run before anything heavy; a preview is kept
// outside the snapshot; a full run goes through the existing filing path with the engine's own mix as the sound; and the
// snapshot folder is gone on EVERY path (success, engine error, cancel, low disk, low memory, importer error).
// No browser. A short FFmpeg fixture checks the real preview mux.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/jobs-engine-reels.test.js
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { enqueue } from '../src/jobs/queue.js';
import { AppError } from '../src/core/errors.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { isReelId } from '../src/reels/engine-disk.js';
import { kitId } from '../src/reels/kit-id.js';
import { ENGINE_TIMEOUTS, FILING_EVENT, LOCK_GRACE_MS, SNAPSHOT_FOLDER, engineReelsJob, stableReelId } from '../src/jobs/engine-reels.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { maxRunFor } from '../src/jobs/worker.js';
import { LAPTOP_ONLY_JOBS, phoneBlocked } from '../src/web/phone.js';
import { reelsRenderJob } from '../src/jobs/reels-render.js';

// ---- a reel on disk ----

const SPEC = {
  version: 1, title: 'T', fps: 30, duration: 24, size: [1080, 1920], scratch: 'C:/tmp/bijli-scratch-full',
  timeline: 'stage/timeline.json', sources: 'research/sources.md',
  audio: { voice: 'voice/vo.wav', mix: 'audio/mix.wav' },
  mouth: { vo: 'voice/vo.wav', schedule: 'audio/mouth-sched.json' },
  scenes: { A: 'scenes/a.js', B: 'scenes/b.js' },
  beats: [{ id: 'b1', a: 0, b: 12, scene: 'A' }, { id: 'b2', a: 12, b: 24, scene: 'B' }],
};
const FILES = {
  'stage/timeline.json': '{"dur":24}', 'research/sources.md': '# s', 'voice/vo.wav': 'RIFF-voice', 'audio/mix.wav': 'RIFF-mix', 'audio/mouth-sched.json': '{"cues":[1]}',
  'scenes/a.js': "import { h } from './lib/h.js';\nexport default { id: 'A' };\n", 'scenes/lib/h.js': 'export const h = 1;\n', 'scenes/b.js': "export default { id: 'B' };\n",
  'notes.txt': 'private notes, never copied', 'app-import.json': '{"package":{}}',
};
const GOOD = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '' };

function world(t, { spec = SPEC, files = FILES, project = 'bijli' } = {}) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-job-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const reelsRoot = path.join(base, 'reels');
  const projectDir = path.join(reelsRoot, project);
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(projectDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify(spec));
  const w = { base, reelsRoot, projectDir, scratch, runs: [], imports: [], logs: [], behave: {} };
  w.specFile = path.join(projectDir, 'reel.spec.json');
  w.realProject = fs.realpathSync.native(projectDir);
  w.reelId = stableReelId(w.realProject, 'reel.spec.json');
  w.leftovers = () => (fs.existsSync(path.join(scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(scratch, SNAPSHOT_FOLDER)) : []);
  const answer = (extra) => ({ result: { ...GOOD, ...extra }, exitCode: 0, progress: {}, tail: [] });
  w.run = async (o) => {
    const rec = { options: o.options, specFile: o.specFile, reelId: o.reelId, timeoutMs: o.timeoutMs, config: o.config, signal: o.signal, tool: o.tool, spec: JSON.parse(fs.readFileSync(o.specFile, 'utf8')), snapExists: fs.existsSync(path.dirname(o.specFile)) };
    w.runs.push(rec);
    const step = o.options.dryRun ? 'dry' : 'render';
    if (w.behave[step]) return w.behave[step](o, rec);
    if (o.options.dryRun) return answer({ windows: { total: 3, cached: 1, rendered: 0 } });
    fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
    fs.writeFileSync(o.options.out, Buffer.alloc(2048, 7));
    return answer({ windows: { total: 3, cached: 1, rendered: 2 }, gpu: { used: 'd3d11' }, secs: 90, outputs: [{ kind: 'video', path: o.options.out, bytes: 2048, sha256: 'a'.repeat(64) }] });
  };
  w.import = async (opts) => {
    const snapDir = opts._snapshotProject(opts.projectDir, 'ignored');
    const rec = { opts, snapDir, validated: opts._validatePaths(), files: fs.readdirSync(snapDir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')) };
    w.imports.push(rec);
    if (w.behave.import) return w.behave.import(opts, rec);
    const { outFile } = await opts.renderer(snapDir, { signal: opts.signal, log: opts.log });
    rec.outExists = fs.existsSync(outFile);
    return { contentId: 'cnt_1', versionId: 'ver_1', renderId: 'rnd_1' };
  };
  const settings = { engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5 } };
  w.job = (payload = {}, extra = {}) => engineReelsJob({
    db: null, settings, payload: { projectDir, specFile: w.specFile, mode: 'preview', ...payload }, log: (m, d, l = 'info') => w.logs.push({ m, d, l }), reelsRoot,
    // The mix here is a fake wav: the audio check is a pass-through (its own test is reels-engine-audio.test.js, real ffmpeg).
    _run: w.run, _import: w.import, _prepareAudio: async ({ wav }) => ({ file: wav, mastered: null }),
    _muxPreview: async (picture, _wav, out) => fs.copyFileSync(picture, out),
    _freeCommitMb: async () => 16_000, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(base, 'media'), systemDir: base },
    _tools: { reelEngineScratchDir: scratch }, _env: {}, ...extra,
  });
  w.full = (payload = {}, extra = {}) => w.job({ mode: 'full', importFile: path.join(projectDir, 'app-import.json'), contentId: 'cnt_1', ...payload }, extra);
  return w;
}

const rejects = async (promise, code) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err instanceof AppError, `expected an AppError, got ${err}`);
  assert.equal(err.code, code, err.message);
  return err;
};

// ---- the reel id ----

test('reel id: folder name + 6 hex of the real project path and the spec name; stable; a valid engine reel id', () => {
  const id = stableReelId('C:\\w\\reels\\Bijli', 'reel.spec.json');
  assert.match(id, /^bijli-[0-9a-f]{6}$/, 'the folder part is lower case (L6)');
  assert.equal(stableReelId('C:\\w\\reels\\Bijli', 'reel.spec.json'), id);
  assert.notEqual(stableReelId('C:\\w\\reels\\Bijli', 'reel.ch1.spec.json'), id, 'another spec in the same folder has its own cache');
  assert.notEqual(stableReelId('D:\\other\\Bijli', 'reel.spec.json'), id, 'same folder name, another place');
  assert.equal(isReelId(id), true);
});

test('reel id: renaming the folder only in letter case (bijli -> Bijli) gives the same id on Windows, so the window cache still hits (L6)', { skip: process.platform !== 'win32' && 'Windows folder names ignore case' }, () => {
  assert.equal(stableReelId('C:\\w\\reels\\bijli', 'reel.spec.json'), stableReelId('C:\\w\\reels\\Bijli', 'reel.spec.json'));
  assert.equal(stableReelId('C:\\w\\reels\\BIJLI', 'Reel.Spec.json'), stableReelId('c:\\w\\reels\\bijli', 'reel.spec.json'));
  assert.notEqual(stableReelId('C:\\w\\reels\\bijli', 'reel.spec.json'), stableReelId('C:\\w\\reels\\bijli2', 'reel.spec.json'));
});

test('reel id: hostile or odd folder names still give a valid, safe id', () => {
  for (const name of ['con', 'con.txt', 'NUL', 'COM1', 'aux.spec', 'a b c', '..', '...x', '.hidden', '-rf', '_x', 'caf\u00e9', '\u65e5\u672c\u8a9e', 'x'.repeat(300), 'name.', 'a:b', 'a/b', '']) {
    const id = stableReelId(path.join('C:\\w\\reels', name === '' ? 'x' : name.replace(/[/:]/g, '_')), 'reel.spec.json');
    assert.equal(isReelId(id), true, `${name} -> ${id}`);
    assert.ok(id.length <= 64);
  }
  assert.equal(isReelId(stableReelId('C:\\', 'reel.spec.json')), true, 'a drive root has no folder name');
});

// ---- refusals before anything is done ----

test('the job is OFF unless the setting is on, and says how to turn it on; nothing is created', async (t) => {
  const w = world(t);
  const off = { settings: { engineReels: { enabled: false } } };
  const err = await rejects(w.job({}, off), 'engine_disabled');
  assert.equal(err.message, 'Turn on Reel engine in Settings first.');
  assert.equal(err.retryable, false);
  await rejects(w.job({}, { settings: {} }), 'engine_disabled');
  assert.equal(w.runs.length, 0);
  assert.deepEqual(fs.readdirSync(w.scratch), []);
});

test('the payload is checked: unknown keys, a bad mode, missing or odd paths are refused; nothing runs', async (t) => {
  const w = world(t);
  for (const patch of [{ extra: 1 }, { mode: 'dry' }, { mode: undefined }, { projectDir: 'relative\\dir' }, { projectDir: undefined }, { specFile: 42 }, { projectDir: 'x'.repeat(600) },
    { disclosureProfile: { evil: true } }, { disclosureProfile: { aiTwin: 'no' } }, { contentId: 7 }]) {
    await rejects(w.job(patch), 'validation_failed');
  }
  assert.equal(w.runs.length, 0);
});

test('paths: a project outside the reels folder, the reels folder itself, a sibling with the same prefix, and a link out are refused', async (t) => {
  const w = world(t);
  const outside = path.join(w.base, 'elsewhere');
  fs.mkdirSync(outside);
  fs.copyFileSync(w.specFile, path.join(outside, 'reel.spec.json'));
  await rejects(w.job({ projectDir: outside, specFile: path.join(outside, 'reel.spec.json') }), 'validation_failed');
  await rejects(w.job({ projectDir: w.reelsRoot, specFile: w.specFile }), 'validation_failed');
  const evil = `${w.projectDir}-evil`;
  fs.mkdirSync(evil);
  fs.copyFileSync(w.specFile, path.join(evil, 'reel.spec.json'));
  await rejects(w.job({ projectDir: evil, specFile: path.join(evil, 'reel.spec.json') }, { reelsRoot: w.projectDir }), 'validation_failed');
  await rejects(w.job({}, { reelsRoot: '' }), 'validation_failed');
  await rejects(w.job({ projectDir: path.join(w.reelsRoot, 'not-there') }), 'validation_failed');
  const link = path.join(w.reelsRoot, 'linked');
  let linked = false;
  try {
    fs.symlinkSync(outside, link, 'junction');
    linked = true;
  } catch { /* no permission to make a link here: the other cases still count */ }
  if (linked) {
    try {
      await rejects(w.job({ projectDir: link, specFile: path.join(link, 'reel.spec.json') }), 'validation_failed');
    } finally {
      fs.rmdirSync(link);
    }
  }
  assert.equal(w.runs.length, 0);
});

test('paths: a folder outside the reels folder gets the same answer whether it exists or not - the disk is not asked about it (round 2 L3)', async (t) => {
  const w = world(t);
  const there = path.join(w.base, 'elsewhere');
  fs.mkdirSync(there);
  const answer = async (dir) => (await rejects(w.job({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') }), 'validation_failed')).message;
  const a = await answer(there);
  const b = await answer(path.join(w.base, 'nowhere-at-all'));
  const c = await answer(path.win32.join('Z:', 'no', 'such', 'drive'));
  assert.match(a, /inside the reels folder/);
  assert.equal(b, a);
  assert.equal(c, a);
  assert.match(await answer(path.join(w.reelsRoot, 'bijli-missing')).catch(() => ''), /not there|inside/, 'inside the reels folder, a missing folder is still said to be missing');
  assert.equal(w.runs.length, 0);
});

test('the spec is sanitised by the existing schema: the real Bijli escape (mouth schedule outside the reel) is refused and no child starts', async (t) => {
  const w = world(t, { spec: { ...SPEC, mouth: { vo: 'voice/vo.wav', schedule: '../_kit3d/runner/out/mouth.json' } } });
  const err = await rejects(w.job(), 'engine_spec_path_outside');
  assert.ok(!/_kit3d/.test(err.message) || /mouth/.test(JSON.stringify(err.details)));
  assert.equal(w.runs.length, 0);
  assert.deepEqual(w.leftovers(), []);
});

test('a full run needs the import file and a .wav mix in the spec; a preview needs neither', async (t) => {
  const w = world(t);
  await rejects(w.job({ mode: 'full' }), 'validation_failed');
  const noMix = world(t, { spec: { ...SPEC, audio: { voice: 'voice/vo.wav' } } });
  await rejects(noMix.full(), 'validation_failed');
  const flac = world(t, { spec: { ...SPEC, audio: { mix: 'audio/mix.flac' } }, files: { ...FILES, 'audio/mix.flac': 'x' } });
  await rejects(flac.full(), 'validation_failed');
  const other = world(t);
  const stray = path.join(other.base, 'app-import.json');
  fs.writeFileSync(stray, '{}');
  await rejects(other.full({ importFile: stray }), 'validation_failed');
  assert.equal(w.runs.length + noMix.runs.length + flac.runs.length + other.runs.length, 0);
  assert.ok((await w.job()).previewFile);
});

// ---- a preview ----

test('preview: sanitized spec in a snapshot, a dry run first, then the render; the file stays, the snapshot is gone', async (t) => {
  const w = world(t);
  const old = path.join(w.scratch, w.reelId, 'win');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'w00-x.mp4'), 'old window');
  const oldTime = new Date(Date.now() - 3 * 86_400_000);
  fs.utimesSync(path.join(w.scratch, w.reelId), oldTime, oldTime);

  const out = await w.job();
  assert.equal(w.runs.length, 2);
  const [dry, render] = w.runs;
  assert.deepEqual({ ...dry.options }, { dryRun: true, preview: true });
  assert.equal(dry.timeoutMs, ENGINE_TIMEOUTS.dryRun);
  assert.equal(render.timeoutMs, ENGINE_TIMEOUTS.preview + 5 * 60_000 + LOCK_GRACE_MS, 'the render budget + the 5 minute lock wait + a minute to answer "busy" (L4)');
  const previewFile = path.join(w.scratch, w.reelId, 'make', 'preview.mp4');
  // the picture goes into a NEW random folder inside the snapshot (mkdtemp), never a fixed name a spec could also name
  const { out: pictureOut, ...renderRest } = render.options;
  assert.deepEqual(renderRest, { preview: true, prune: true, gate: 'warn', lockWaitMin: 5 });
  assert.equal(path.basename(pictureOut), 'picture.mp4');
  assert.match(path.basename(path.dirname(pictureOut)), /^\.app-preview-\w{6}$/);
  assert.equal(path.dirname(path.dirname(pictureOut)), path.dirname(render.specFile), 'inside this job\'s snapshot');
  assert.equal(render.reelId, w.reelId);
  assert.equal(render.tool, 'render');
  assert.equal(render.config.scratchDir, w.scratch);
  assert.ok(render.snapExists && dry.snapExists);

  assert.equal(render.spec.scratch, undefined, 'the spec the engine reads has no scratch');
  assert.equal(render.spec.mouth.schedule, 'out/mouth.json');
  assert.ok(path.dirname(render.specFile).startsWith(path.join(w.scratch, SNAPSHOT_FOLDER)), 'the engine reads the snapshot, never the reel folder');
  assert.notEqual(path.dirname(render.specFile), w.realProject);

  assert.deepEqual({ ...out }, { mode: 'preview', reelId: w.reelId, previewFile: 'make/preview.mp4', bytes: 2048, sha256: crypto.createHash('sha256').update(Buffer.alloc(2048, 7)).digest('hex'), previewAudio: 'mix', windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1.5, gpu: 'd3d11', kit: kitId() });
  assert.ok(Object.isFrozen(out));
  assert.equal(fs.statSync(previewFile).size, 2048);
  assert.deepEqual(w.leftovers(), [], 'the snapshot folder is gone');
  assert.ok(fs.statSync(path.join(w.scratch, w.reelId)).mtimeMs > oldTime.getTime() + 86_400_000, 'the reel folder was marked as used');
  assert.equal(fs.readFileSync(w.specFile, 'utf8'), JSON.stringify(SPEC), 'the original spec is untouched');
  assert.equal(fs.existsSync(path.join(w.projectDir, 'out')), false, 'nothing was written into the reel folder');
});

test('preview: the mix is attached from frame zero and a short mix keeps the full picture', async (t) => {
  const w = world(t);
  const picture = path.join(w.projectDir, 'preview-fixture.mp4');
  const wav = path.join(w.projectDir, 'audio', 'mix.wav');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64:r=30:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', picture]);
  await ffmpeg(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.25', wav]);
  w.behave.render = async ({ options }) => {
    fs.copyFileSync(picture, options.out);
    return { result: { ...GOOD, windows: { total: 1, cached: 0, rendered: 1 },
      outputs: [{ kind: 'video', path: options.out, bytes: fs.statSync(options.out).size }] } };
  };
  const result = await w.job({}, { _muxPreview: undefined });
  const file = path.join(w.scratch, w.reelId, result.previewFile);
  const { streams } = await probe(file);
  const video = streams.find((s) => s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  assert.equal(video.nb_frames, '30');
  assert.equal(audio.codec_name, 'aac');
  assert.equal(Number(audio.start_time), 0);
  assert.ok(Math.abs(Number(audio.duration) - Number(video.duration)) < 0.05);
  assert.equal(result.previewAudio, 'mix');
  assert.equal(result.sha256, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
});

test('preview: a sound step that fails keeps the rendered picture as a picture-only preview (marked failed), never a lost preview', async (t) => {
  const w = world(t);
  const result = await w.job({}, { _muxPreview: async () => { throw new Error('ffmpeg: Invalid data found when processing input'); } });
  const logs = w.logs.map(({ m, l }) => ({ m, lvl: l }));
  const file = path.join(w.scratch, w.reelId, result.previewFile);
  assert.equal(result.previewAudio, 'failed');
  assert.ok(fs.existsSync(file), 'the picture is in the preview place');
  assert.equal(result.bytes, fs.statSync(file).size);
  assert.equal(result.sha256, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), 'the route can still verify the file');
  assert.ok(logs.some((l) => l.lvl === 'warn' && /picture-only preview/.test(l.m) && /Invalid data/.test(l.m)), 'the log says why');
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.startsWith('.preview-')), [], 'no temporary file is left');
});

test('preview: a cancel during the sound step still stops the job (no picture-only fallback)', async (t) => {
  const w = world(t);
  const ac = new AbortController();
  await assert.rejects(w.job({}, { signal: ac.signal, _muxPreview: async (_p, _w, out) => { fs.writeFileSync(out, 'partial'); ac.abort(); throw new Error('aborted'); } }));
  const dir = path.join(w.scratch, w.reelId, 'make');
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('.preview-')) : [], [], 'a cancel leaves no temporary preview file');
});

test('preview: the REAL mux with a broken WAV falls back to the picture and the log carries ffmpeg\'s own reason', async (t) => {
  const w = world(t);
  const picture = path.join(w.projectDir, 'preview-fixture.mp4');
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', picture]);
  fs.writeFileSync(path.join(w.projectDir, 'audio', 'mix.wav'), 'this is not a wav file at all');
  w.behave.render = async ({ options }) => {
    fs.copyFileSync(picture, options.out);
    return { result: { ...GOOD, windows: { total: 1, cached: 0, rendered: 1 }, outputs: [{ kind: 'video', path: options.out, bytes: fs.statSync(options.out).size }] } };
  };
  const result = await w.job({}, { _muxPreview: undefined });
  assert.equal(result.previewAudio, 'failed');
  const file = path.join(w.scratch, w.reelId, result.previewFile);
  assert.equal(result.sha256, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  const warn = w.logs.find((l) => l.l === 'warn' && /picture-only preview/.test(l.m));
  assert.ok(warn, 'the fallback is logged');
  assert.match(warn.m, /could not be added \(.+\)/, 'with ffmpeg\'s reason in brackets');
  assert.doesNotMatch(warn.m, /[A-Za-z]:\\|\/Users\//, 'no absolute paths');
});

test('preview: an old preview file is removed before the render, so a failed render never shows the old one', async (t) => {
  const w = world(t);
  const previewFile = path.join(w.scratch, w.reelId, 'make', 'preview.mp4');
  fs.mkdirSync(path.dirname(previewFile), { recursive: true });
  fs.writeFileSync(previewFile, 'OLD');
  w.behave.render = async () => {
    assert.equal(fs.existsSync(previewFile), false, 'removed before the engine runs');
    throw new AppError('engine_gate_failed', 'A video check failed.');
  };
  await rejects(w.job(), 'engine_gate_failed');
  assert.equal(fs.existsSync(previewFile), false);
});

test('preview: the video the engine reports must be the file we asked for (a wrong size is refused)', async (t) => {
  const w = world(t);
  w.behave.render = async (o) => {
    fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
    fs.writeFileSync(o.options.out, Buffer.alloc(10));
    return { result: { ...GOOD, windows: { total: 3, cached: 1, rendered: 2 }, outputs: [{ kind: 'video', path: o.options.out, bytes: 2048 }] } };
  };
  await rejects(w.job(), 'engine_bad_result');
  assert.deepEqual(w.leftovers(), []);
});

// ---- a full run ----

test('full: goes through the existing filing path with the sanitized snapshot, the mix as the finished sound and the payload\'s own disclosures', async (t) => {
  const w = world(t);
  const profile = { syntheticPresenter: true, aiTwin: false, syntheticVoice: true, animated: true };
  const out = await w.full({ disclosureProfile: profile });
  assert.equal(w.imports.length, 1);
  const { opts, validated, files } = w.imports[0];
  assert.equal(opts.premixedAudio, true);
  assert.equal(opts.contentId, 'cnt_1');
  assert.deepEqual(opts.disclosureProfile, profile);
  assert.equal(opts.jobId, null);
  assert.equal(typeof opts.renderer, 'function');
  assert.equal(validated.projectDir, w.realProject);
  assert.equal(validated.voiceFile, path.join(w.realProject, 'audio', 'mix.wav'));
  assert.equal(validated.specFile, path.join(w.realProject, 'app-import.json'));
  assert.ok(files.includes('app-import.json') && files.includes('audio/mix.wav') && files.includes('reel.spec.json'), files.join(','));
  assert.ok(files.includes('voice/vo.wav') && files.includes('scenes/lib/h.js'), 'what the spec and the scenes name is copied');
  assert.ok(!files.includes('notes.txt'), 'only the spec closure was copied');
  assert.equal(w.imports[0].outExists, true);

  const [dry, render] = w.runs;
  assert.deepEqual({ ...dry.options }, { dryRun: true, preview: false });
  assert.equal(render.options.gate, 'on', 'a full render always runs the gate');
  assert.equal(render.options.preview, false);
  assert.equal(render.options.out, path.join(path.dirname(render.specFile), 'out', 'render.mp4'));
  assert.equal(render.timeoutMs, ENGINE_TIMEOUTS.full + 5 * 60_000 + LOCK_GRACE_MS);
  assert.deepEqual({ ...out }, { mode: 'full', contentId: 'cnt_1', versionId: 'ver_1', renderId: 'rnd_1', reelId: w.reelId, windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1.5, gpu: 'd3d11' });
  assert.deepEqual(w.leftovers(), []);
});

test('full: a job event says when the filing starts (after the render, before the importer returns), so the Stop button can be refused from then on; a preview never says it (round 2 L6)', async (t) => {
  const w = world(t);
  let atRendered = null;
  w.behave.import = async (opts) => {
    const snapDir = opts._snapshotProject(opts.projectDir, 'ignored');
    const before = w.logs.map((l) => l.m);
    const { outFile } = await opts.renderer(snapDir, { signal: opts.signal, log: opts.log });
    atRendered = { before, after: w.logs.map((l) => l.m), ran: w.runs.filter((r) => !r.options.dryRun).length, outFile };
    return { contentId: 'cnt_1', versionId: 'ver_1', renderId: 'rnd_1' };
  };
  await w.full();
  assert.ok(!atRendered.before.includes(FILING_EVENT), 'not said before the render');
  assert.ok(atRendered.after.includes(FILING_EVENT), 'said as soon as the render is done');
  assert.equal(atRendered.ran, 1);
  const p = world(t);
  await p.job();
  assert.ok(!p.logs.some((l) => l.m === FILING_EVENT));
});

test('full: no content id and no profile in the payload are passed as nothing (the importer then uses its safe default)', async (t) => {
  const w = world(t);
  await w.full({ contentId: undefined });
  assert.equal(w.imports[0].opts.contentId, undefined);
  assert.equal(w.imports[0].opts.disclosureProfile, null);
});

test('full: the job\'s own id goes to the importer, so its own duplicate check (reels.render on the same folder) can exclude this job (M1)', async (t) => {
  const w = world(t);
  await w.full({}, { jobId: 'job_abc123456789' });
  assert.equal(w.imports[0].opts.jobId, 'job_abc123456789');
});

test('full: the same reel id on every run, wherever the snapshot is made (the window cache can hit)', async (t) => {
  const w = world(t);
  await w.full();
  await w.full();
  const ids = w.runs.map((r) => r.reelId);
  assert.equal(new Set(ids).size, 1);
  assert.equal(ids[0], w.reelId);
  assert.notEqual(path.dirname(w.runs[1].specFile), path.dirname(w.runs[3].specFile), 'each run had its own snapshot folder');
});

test('full: the importer failing leaves no snapshot behind and the error is passed on unchanged', async (t) => {
  const w = world(t);
  const boom = new AppError('reels_spec_invalid', 'Import spec package is invalid');
  w.behave.import = async () => { throw boom; };
  assert.equal(await w.full().then(() => null, (e) => e), boom);
  assert.deepEqual(w.leftovers(), []);
  assert.equal(w.runs.filter((r) => !r.options.dryRun).length, 0, 'no render was started for an import that fails first');
});

// ---- guards ----

test('memory: below the limit the job waits (retryable, 5 minutes) before it copies or starts anything', async (t) => {
  const w = world(t);
  const err = await rejects(w.job({}, { _freeCommitMb: async () => 2500 }), 'engine_low_memory');
  assert.equal(err.retryable, true);
  assert.ok(err.details.retryAfterSec >= 300);
  assert.match(err.message, /2500 MB free/);
  assert.equal(w.runs.length, 0);
  assert.deepEqual(fs.readdirSync(w.scratch), [], 'nothing was created');
  await rejects(w.job({}, { _freeCommitMb: async () => Number.NaN }), 'engine_low_memory');
});

test('disk: the dry run decides how much is needed - a fully cached reel fits where an empty cache does not', async (t) => {
  const w = world(t);
  const dirs = { mediaDir: path.join(w.scratch, 'm'), systemDir: w.scratch };
  const free = () => 900; // one drive: need = windows to make x 9.7 + 2 x video + 50
  w.behave.dry = async () => ({ result: { ...GOOD, windows: { total: 11, cached: 11, rendered: 0 } } });
  assert.equal((await w.full({}, { _dirs: dirs, _freeMB: free })).mode, 'full', 'nothing to make: 264 MB + the 600 MB floor fits in 900');
  w.behave.dry = async () => ({ result: { ...GOOD, windows: { total: 11, cached: 0, rendered: 0 } } });
  const err = await rejects(w.full({}, { _dirs: dirs, _freeMB: free }), 'engine_low_disk');
  assert.match(err.message, /Not enough free space on .* \(900 MB free, needs 971 MB\)/);
  assert.equal(w.runs.filter((r) => !r.options.dryRun).length, 1, 'only the first full run rendered');
  assert.deepEqual(w.leftovers(), []);
});

test('disk: a reel without a mouth schedule file is planned as all windows (the engine will rebuild it and every key changes)', async (t) => {
  const { 'audio/mouth-sched.json': _gone, ...withoutSchedule } = FILES;
  const w = world(t, { files: withoutSchedule });
  const dirs = { mediaDir: path.join(w.scratch, 'm'), systemDir: w.scratch };
  w.behave.dry = async () => ({ result: { ...GOOD, windows: { total: 11, cached: 11, rendered: 0 } } });
  await rejects(w.full({}, { _dirs: dirs, _freeMB: () => 900 }), 'engine_low_disk');
});

test('disk: other reels\' caches are removed to make room, the current reel\'s cache never is', async (t) => {
  const w = world(t);
  const mine = path.join(w.scratch, w.reelId, 'win');
  const other = path.join(w.scratch, 'other-aaaaaa', 'win');
  for (const d of [mine, other]) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'w00.mp4'), 'x');
  }
  const old = new Date(Date.now() - 5 * 86_400_000);
  fs.utimesSync(path.join(w.scratch, 'other-aaaaaa'), old, old);
  fs.utimesSync(other, old, old);
  const out = await w.job({}, { _freeMB: () => (fs.existsSync(path.dirname(other)) ? 500 : 5000) });
  assert.equal(out.mode, 'preview');
  assert.equal(fs.existsSync(path.dirname(other)), false, 'the other reel was removed');
  assert.equal(fs.existsSync(path.join(mine, 'w00.mp4')), true, 'the current reel stays');
});

// ---- the engine says no ----

test('engine busy: passed on as retryable with a 5 minute wait, and the snapshot is removed (a retry makes a new one)', async (t) => {
  const w = world(t);
  w.behave.render = async () => { throw new AppError('engine_busy', 'Another reel render is using this PC right now.', { retryable: true, details: { retryAfterSec: 300 } }); };
  const err = await rejects(w.job(), 'engine_busy');
  assert.equal(err.retryable, true);
  assert.equal(err.details.retryAfterSec, 300);
  assert.deepEqual(w.leftovers(), []);
});

test('every failure path removes the snapshot: dry run error, render error, bad dry-run answer, missing file, cancel', async (t) => {
  const cases = {
    dry: (w) => { w.behave.dry = async () => { throw new AppError('engine_spec_invalid', 'refused'); }; return 'engine_spec_invalid'; },
    render: (w) => { w.behave.render = async () => { throw new AppError('engine_render_failed', 'failed'); }; return 'engine_render_failed'; },
    plain: (w) => { w.behave.render = async () => { throw new Error('unexpected'); }; return null; },
    nowindows: (w) => { w.behave.dry = async () => ({ result: { ...GOOD } }); return 'engine_bad_result'; },
    missing: (w) => { fs.rmSync(path.join(w.projectDir, 'scenes', 'b.js')); return 'engine_snapshot_missing'; },
  };
  for (const [name, setup] of Object.entries(cases)) {
    const w = world(t);
    const code = setup(w);
    const err = await w.job().then(() => null, (e) => e);
    assert.ok(err, name);
    if (code) assert.equal(err.code, code, name);
    assert.deepEqual(w.leftovers(), [], `${name}: no snapshot left`);
  }
});

test('cancel: aborting during the render passes the signal to the runner, rejects with the reason and removes the snapshot', async (t) => {
  const w = world(t);
  const ctrl = new AbortController();
  const reason = new AppError('job_timeout', 'ran too long');
  let started;
  const running = new Promise((r) => { started = r; });
  w.behave.render = (o) => {
    started();
    return new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(o.signal.reason), { once: true }));
  };
  const p = w.job({}, { signal: ctrl.signal });
  await running;
  assert.ok(w.leftovers().length === 1, 'the snapshot exists while it runs');
  ctrl.abort(reason);
  assert.equal(await p.then(() => null, (e) => e), reason);
  assert.deepEqual(w.leftovers(), []);
  const done = new AbortController();
  done.abort(new Error('before'));
  await assert.rejects(w.job({}, { signal: done.signal }), /before/);
  assert.deepEqual(w.leftovers(), []);
});

test('cancel between steps: an abort after the dry run stops before the render', async (t) => {
  const w = world(t);
  const ctrl = new AbortController();
  w.behave.dry = async () => {
    ctrl.abort(new Error('stop now'));
    return { result: { ...GOOD, windows: { total: 3, cached: 1, rendered: 0 } } };
  };
  await assert.rejects(w.job({}, { signal: ctrl.signal }), /stop now/);
  assert.equal(w.runs.filter((r) => !r.options.dryRun).length, 0);
  assert.deepEqual(w.leftovers(), []);
});

// ---- one job per reel (M1) ----

const stored = (w) => ({ projectDir: w.realProject, specFile: path.join(w.realProject, 'reel.spec.json'), mode: 'preview' }); // what the route stores
const makeJob = (db, w, patch = {}, secondsLater = 0) => {
  const job = enqueue(db, { type: 'engine.reels', payload: { ...stored(w), ...patch }, maxAttempts: 6 });
  db.run('UPDATE jobs SET created_at = ? WHERE id = ?', new Date(Date.now() + secondsLater * 1000).toISOString(), job.id);
  return job;
};

test('duplicate guard: a job ends with a plain, not retried error when a job for the same reel is running, or is waiting and older (M1)', async (t) => {
  const w = world(t);
  const db = freshDb();
  const older = makeJob(db, w, {}, -10);
  const mine = makeJob(db, w, {}, 0);
  const err = await rejects(w.job({}, { db, jobId: mine.id }), 'engine_job_exists');
  assert.equal(err.retryable, false);
  assert.match(err.message, /already has another job/i);
  assert.equal(w.runs.length, 0);
  assert.deepEqual(fs.readdirSync(w.scratch), [], 'nothing was created');
  assert.ok((await w.job({}, { db, jobId: older.id })).previewFile, 'the older job is not stopped by a newer one that only waits');

  db.run("UPDATE jobs SET status = 'running', created_at = ? WHERE id = ?", new Date(Date.now() + 20_000).toISOString(), mine.id);
  await rejects(w.job({}, { db, jobId: older.id }), 'engine_job_exists'); // a running one blocks whatever its age
  db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", mine.id);
  assert.ok((await w.job({}, { db, jobId: older.id })).previewFile, 'a newer paused job does not block the older one');
  db.run("UPDATE jobs SET created_at = ? WHERE id = ?", new Date(Date.now() - 60_000).toISOString(), mine.id);
  await rejects(w.job({}, { db, jobId: older.id }), 'engine_job_exists'); // an older paused job does

  for (const status of ['succeeded', 'failed', 'cancelled']) {
    db.run('UPDATE jobs SET status = ? WHERE id = ?', status, mine.id);
    assert.ok((await w.job({}, { db, jobId: older.id })).previewFile, `a ${status} job does not block`);
  }
  db.run("UPDATE jobs SET status = 'running', payload_json = ? WHERE id = ?", JSON.stringify({ ...stored(w), specFile: path.join(w.realProject, 'other.spec.json') }), mine.id);
  assert.ok((await w.job({}, { db, jobId: older.id })).previewFile, 'another spec in the same folder does not block');
  db.run("UPDATE jobs SET payload_json = ?, type = 'reels.render' WHERE id = ?", JSON.stringify(stored(w)), mine.id);
  assert.ok((await w.job({}, { db, jobId: older.id })).previewFile, 'another job type does not block');
  db.run("UPDATE jobs SET type = 'engine.reels' WHERE id = ?", mine.id);
  assert.ok((await w.job({}, { db })).previewFile, 'without a job id there is nothing to compare, so nothing blocks');
  assert.deepEqual(w.leftovers(), []);
});

test('wiring: the handler passes the id of its own job, so the guard sees the other job (M1)', async (t) => {
  const w = world(t);
  const db = freshDb();
  const before = process.env.ASM_REELS_PROJECTS_ROOT;
  process.env.ASM_REELS_PROJECTS_ROOT = w.reelsRoot;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before;
  });
  // The memory limit is set so high that a handler which does NOT stop at the guard stops at the memory check: no engine is ever started here.
  settingsFor(db, { engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 64_000, cacheMaxMB: 400, lockWaitMinutes: 5 } });
  const handlers = createHandlers({ db, secrets: null, getSettings: () => settingsFor(db) });
  makeJob(db, w, {}, -10);
  const mine = makeJob(db, w, {}, 0);
  const err = await handlers['engine.reels'](stored(w), { job: { id: mine.id }, log() {}, signal: undefined }).then(() => null, (e) => e);
  assert.equal(err?.code, 'engine_job_exists', String(err?.code));
});

// ---- housekeeping at the start (M2) and unexpected errors (L2, L3) ----

test('start: snapshot folders an earlier run left behind (the app stopped mid-render) are removed; a young one (an estimate may be running) and other files stay (M2)', async (t) => {
  const w = world(t);
  const root = path.join(w.scratch, SNAPSHOT_FOLDER);
  const make = (name, ageMs) => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'reel.spec.json'), '{}');
    const at = new Date(Date.now() - ageMs);
    fs.utimesSync(dir, at, at);
    return dir;
  };
  const oldJob = make('bijli-aaaaaa-lq1-deadbeef', 3 * 3_600_000);
  const oldEstimate = make('bijli-aaaaaa-est-lq1-cafebabe', 3 * 3_600_000);
  const young = make('bijli-aaaaaa-est-lq2-feedface', 60_000);
  fs.writeFileSync(path.join(root, 'notes.txt'), 'not a folder');
  assert.ok((await w.job()).previewFile);
  assert.equal(fs.existsSync(oldJob), false, 'the folder of a stopped job is gone');
  assert.equal(fs.existsSync(oldEstimate), false, 'so is the folder of a stopped estimate');
  assert.equal(fs.existsSync(young), true);
  assert.equal(fs.existsSync(path.join(root, 'notes.txt')), true, 'only folders are removed');
  assert.ok(w.logs.some((l) => /Removed 2 old temporary copies/.test(l.m)), JSON.stringify(w.logs.map((l) => l.m)));
});

test('start-up: the app removes snapshot folders older than 2 hours in the scratch folder (also the ones an estimate left), before any job runs (round 2 M1)', async (t) => {
  const mod = await import('../src/jobs/engine-reels.js');
  const w = world(t);
  const root = path.join(w.scratch, SNAPSHOT_FOLDER);
  const make = (name, ageMs) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
    const at = new Date(Date.now() - ageMs);
    fs.utimesSync(dir, at, at);
    return dir;
  };
  const old = make('bijli-aaaaaa-est-lq1-cafebabe', 3 * 3_600_000);
  const hour = make('bijli-aaaaaa-lq2-deadbeef', 3_600_000);
  const logs = [];
  const n = mod.sweepSnapshotsAtStartup({ settings: { engineReels: { enabled: false } }, log: (m) => logs.push(m), _tools: { reelEngineScratchDir: w.scratch }, _env: {} });
  assert.equal(n, 1);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(hour), true, 'an hour old: maybe a job of another app instance, so it stays until it is 2 hours old');
  assert.match(logs.join(' '), /Removed 1 old temporary copy/);
  // nothing to do, and a broken setting, never throw
  assert.equal(mod.sweepSnapshotsAtStartup({ settings: { engineReels: { enabled: false } }, _tools: { reelEngineScratchDir: path.join(w.base, 'nowhere') }, _env: {} }), 0);
  assert.equal(mod.sweepSnapshotsAtStartup({ settings: { engineReels: { enabled: 'maybe' } }, _tools: {}, _env: {} }), 0);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'server.js'), 'utf8'), /sweepSnapshotsAtStartup\(/, 'server.js calls it at start-up');
});

test('unexpected errors are wrapped in plain words at the job boundary: no path of this PC and no raw text of a scene (L2, L3)', async (t) => {
  const NO_PATH = /eng-job-|[A-Za-z]:[\\/]|someone|\u0007/;
  const look = (err) => JSON.stringify([err.message, err.hint, err.details]);
  const w = world(t); // a raw file system error: a file where the folder of the preview must be
  fs.mkdirSync(path.join(w.scratch, w.reelId), { recursive: true });
  fs.writeFileSync(path.join(w.scratch, w.reelId, 'make'), 'a file where a folder must be');
  let err = await rejects(w.job(), 'engine_internal');
  assert.equal(err.retryable, false);
  assert.doesNotMatch(look(err), NO_PATH);
  assert.deepEqual(w.leftovers(), []);

  const w2 = world(t); // the folder for the snapshots cannot be made
  fs.writeFileSync(path.join(w2.scratch, SNAPSHOT_FOLDER), 'a file');
  err = await rejects(w2.job(), 'engine_internal');
  assert.doesNotMatch(look(err), NO_PATH);
  assert.equal(w2.runs.length, 0);

  const w3 = world(t); // text thrown from a scene or a tool: cut, cleaned, no path
  w3.behave.render = async () => { throw new Error(`scene broke at C:\\Users\\someone\\reels\\a.js:3 \u0007 ${'y'.repeat(900)}`); };
  err = await rejects(w3.job(), 'engine_internal');
  assert.doesNotMatch(look(err), NO_PATH);
  assert.ok(err.message.length <= 400, `${err.message.length}`);
  assert.deepEqual(w3.leftovers(), []);

  const w4 = world(t); // an AppError keeps its own words
  w4.behave.render = async () => { throw new AppError('engine_gate_failed', 'A video check failed (FLASH).'); };
  assert.equal((await rejects(w4.job(), 'engine_gate_failed')).message, 'A video check failed (FLASH).');
});

test('config: a value that fell back to its default is said in the job log, with every absolute path removed', async (t) => {
  const w = world(t);
  await rejects(w.job({}, { _tools: { reelEngineScratchDir: 'Z:\\unplugged\\reel-scratch' }, _freeCommitMb: async () => 100 }), 'engine_low_memory');
  const said = w.logs.filter((l) => /was not found/.test(l.m));
  assert.equal(said.length, 1, JSON.stringify(w.logs.map((l) => l.m)));
  assert.equal(said[0].l, 'warn');
  assert.doesNotMatch(said[0].m, /unplugged|reel-scratch|[A-Za-z]:[\\/]/);
  assert.match(said[0].m, /plugged in/);
});

// ---- time, disk and the preview file ----

test('lock wait: the engine time limit covers the wait for the render lock and stays inside the worker limit, so a busy engine ends as engine_busy (retried), never as engine_timeout (L4)', async (t) => {
  const worker = maxRunFor('engine.reels');
  for (const mode of ['preview', 'full']) {
    for (const lockWaitMinutes of [0, 5, 40]) {
      const w = world(t);
      const settings = { engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes } };
      await (mode === 'full' ? w.full({}, { settings }) : w.job({}, { settings }));
      const render = w.runs.find((r) => !r.options.dryRun);
      const waitMs = render.options.lockWaitMin * 60_000;
      const label = `${mode}, wait ${lockWaitMinutes}`;
      assert.ok(render.timeoutMs >= ENGINE_TIMEOUTS[mode] + waitMs + LOCK_GRACE_MS, `${label}: the render keeps its whole budget after the wait (${render.timeoutMs})`);
      assert.ok(render.timeoutMs <= worker - 3 * 60_000, `${label}: ends before the worker's own limit (${render.timeoutMs})`);
      if (mode === 'preview' || lockWaitMinutes <= 5) {
        assert.equal(render.options.lockWaitMin, lockWaitMinutes, `${label}: not shortened when it fits`);
      } else {
        assert.ok(render.options.lockWaitMin < lockWaitMinutes, `${label}: shortened to fit`);
        assert.ok(w.logs.some((l) => /wait for the render lock was shortened/i.test(l.m)), `${label}: and said so`);
      }
    }
  }
});

test('disk: the size of the snapshot is part of the budget (a 50 MB reel tips a drive that is just big enough without it)', async (t) => {
  const w = world(t, { files: { ...FILES, 'voice/vo.wav': 'x'.repeat(50 * 1024 * 1024) } });
  const dirs = { mediaDir: path.join(w.scratch, 'm'), systemDir: w.scratch };
  w.behave.dry = async () => ({ result: { ...GOOD, windows: { total: 10, cached: 10, rendered: 0 } } });
  // all windows cached: the video (97) + the margin (50) + the snapshot (50) + the filed video (97) + the 600 floor = 894+; without the snapshot 844
  const err = await rejects(w.full({}, { _dirs: dirs, _freeMB: () => 880 }), 'engine_low_disk');
  assert.match(err.message, /880 MB free, needs 89\d MB/);
  assert.equal(w.runs.filter((r) => !r.options.dryRun).length, 0, 'no render was started');
  assert.equal((await w.full({}, { _dirs: dirs, _freeMB: () => 900 })).mode, 'full', 'with room for the snapshot it fits');
});

// ---- the tagged edits ----

test('wiring: the handler exists and is OFF by default; the worker limit is 90 minutes; the phone cannot start or retry it', async () => {
  const db = freshDb();
  const handlers = createHandlers({ db, secrets: null, getSettings: () => settingsFor(db) });
  assert.equal(typeof handlers['engine.reels'], 'function');
  const err = await handlers['engine.reels']({ projectDir: 'C:\\x', specFile: 'C:\\x\\a.spec.json', mode: 'preview' }, { job: { id: 'job_1' }, log() {}, signal: undefined }).then(() => null, (e) => e);
  assert.equal(err?.code, 'engine_disabled');
  assert.equal(maxRunFor('engine.reels'), 90 * 60_000);
  assert.ok(LAPTOP_ONLY_JOBS.has('engine.reels'));
  assert.ok(phoneBlocked('POST', '/api/engine-reels/render'));
  assert.ok(phoneBlocked('GET', '/api/engine-reels/preview/job_1'), 'the preview is laptop only too');
  assert.ok(!phoneBlocked('GET', '/api/content'));
});

test('premixedAudio: the finalize step uses the file as it is (premixed), once, and never together with audioMix', async (t) => {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const make = () => {
    const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-pre-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    const project = path.join(dir, 'project');
    const snap = path.join(dir, 'snap');
    for (const d of [project, snap]) fs.mkdirSync(path.join(d, 'audio'), { recursive: true });
    fs.writeFileSync(path.join(project, 'audio', 'mix.wav'), 'RIFF');
    fs.writeFileSync(path.join(project, 'import.json'), '{}');
    fs.writeFileSync(path.join(snap, 'audio', 'mix.wav'), 'RIFF');
    fs.writeFileSync(path.join(snap, 'import.json'), JSON.stringify({ package: packageFromIdea(getIdea('agents-explained'), settings), coverAt: 0.5 }));
    fs.writeFileSync(path.join(dir, 'raw.mp4'), 'x');
    return { dir, project, snap, raw: path.join(dir, 'raw.mp4') };
  };
  const stop = new Error('stop after finalize');
  const call = (m, extra = {}) => {
    const seen = [];
    const p = reelsRenderJob({
      db, settings, projectDir: m.project, voiceFile: path.join(m.project, 'audio', 'mix.wav'), specFile: path.join(m.project, 'import.json'),
      renderer: async () => ({ outFile: m.raw }), _validatePaths: () => ({ projectDir: m.project, voiceFile: path.join(m.project, 'audio', 'mix.wav'), specFile: path.join(m.project, 'import.json') }),
      _snapshotProject: () => m.snap, _finalize: async (raw, source, outMp4, opts) => { seen.push({ raw, source, opts }); throw stop; }, ...extra,
    });
    return { p, seen };
  };
  const a = make();
  const withFlag = call(a, { premixedAudio: true });
  assert.equal(await withFlag.p.then(() => null, (e) => e), stop);
  assert.equal(withFlag.seen[0].source, path.join(a.snap, 'audio', 'mix.wav'), 'the snapshot copy of the mix');
  assert.equal(withFlag.seen[0].opts.premixed, true);
  assert.equal(withFlag.seen[0].opts.targetLufs, undefined, 'the default -14 LUFS target applies');
  const b = make();
  const without = call(b);
  assert.equal(await without.p.then(() => null, (e) => e), stop);
  assert.notEqual(without.seen[0].opts.premixed, true, 'the old behaviour is unchanged');
  const c = make();
  const both = call(c, { premixedAudio: true, audioMix: { music: 'audio/music.wav' } });
  const err = await both.p.then(() => null, (e) => e);
  assert.ok(err instanceof AppError && err.code === 'reels_premixed_conflict', String(err?.code));
  assert.equal(both.seen.length, 0);
});

// ---- the window cache hits again (the engine's own key function on the app's snapshot) ----

test('cache keys: the engine computes the same window keys from a snapshot made anywhere, and a helper edit changes only the windows that show its scene', async (t) => {
  await import('./engine/preload.mjs'); // the machine paths the engine's own tests need (the Muse rig), when this PC has them
  const { loadSpec } = await import('../src/reels/engine/lib/spec.mjs');
  const { windowKeys } = await import('../src/reels/engine/lib/segkey.mjs');
  const { loadEngineSpec } = await import('../src/reels/engine-spec.js');
  const { snapshotSpecClosure } = await import('../src/reels/engine-snapshot.js');
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const project = path.join(dir, 'reel');
  fs.cpSync(path.join(import.meta.dirname, 'engine', 'fixtures'), project, { recursive: true });
  fs.mkdirSync(path.join(project, 'scenes', 'lib'));
  fs.writeFileSync(path.join(project, 'scenes', 'lib', 'helper.js'), 'export const HELPER = 1;\n');
  const num = path.join(project, 'scenes', 'num.js');
  fs.writeFileSync(num, `import { HELPER } from './lib/helper.js';\n${fs.readFileSync(num, 'utf8').replace(/^\/\/.*\n/, '')}`);

  const snap = (name) => {
    const loaded = loadEngineSpec({ projectDir: project, specFile: path.join(project, 'demo.spec.json') });
    return snapshotSpecClosure({ projectDir: project, loaded, destDir: path.join(dir, name, 'deeper', 'place') });
  };
  const keys = (s) => windowKeys(loadSpec(s.specFile), { segS: 3, mouthFile: path.join(s.dir, 'out', 'mouth.json') }).map((w) => w.key);
  const changed = (a, b) => a.map((k, i) => (k !== b[i] ? i : -1)).filter((i) => i >= 0);

  const one = keys(snap('one'));
  const two = keys(snap('two'));
  assert.equal(one.length, 4);
  assert.deepEqual(two, one, 'another place, the same keys: the cache can hit');
  fs.writeFileSync(path.join(project, 'scenes', 'lib', 'helper.js'), 'export const HELPER = 22222;\n');
  assert.deepEqual(changed(one, keys(snap('three'))), [1, 2], 'only the two windows that show the scene which imports the helper');
});
