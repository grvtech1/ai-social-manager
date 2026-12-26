// Slice 1A B2: the engine.reels job makes an EXACT range preview through the engine's preview.mjs (B1) when the payload has a start
// and an end, checked with the engine's own lib/range.mjs before anything runs. The full preview and the full render are unchanged,
// except that a full render hands the engine timeline of its sanitised spec to the filing step (the receipt). Fake runner + importer.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from '../src/core/errors.js';
import { engineReelsJob, stableReelId } from '../src/jobs/engine-reels.js';
import { kitId } from '../src/reels/kit-id.js';

const SPEC = {
  version: 1, title: 'T', fps: 30, duration: 24, size: [1080, 1920],
  audio: { voice: 'voice/vo.wav', mix: 'audio/mix.wav' }, mouth: { schedule: 'audio/mouth-sched.json' },
  scenes: { A: 'scenes/a.js', B: 'scenes/b.js' },
  chapters: [{ id: 'c1', a: 0, b: 12 }, { id: 'c2', a: 12, b: 24 }],
  beats: [{ id: 'b1', a: 0, b: 12, scene: 'A', headline: { words: [{ w: 'hello', t: 1 }] } }, { id: 'b2', a: 12, b: 24, scene: 'B' }],
};
const FILES = { 'voice/vo.wav': 'RIFF-voice', 'audio/mix.wav': 'RIFF-mix', 'audio/mouth-sched.json': '{"cues":[1]}', 'scenes/a.js': 'export default {};\n', 'scenes/b.js': 'export default {};\n', 'app-import.json': '{"package":{}}' };
const GOOD = { v: 1, ok: true, code: 'ok', exit: 0, retryable: false, message: '' };

function world(t, { spec = SPEC, files = FILES } = {}) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-range-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const reelsRoot = path.join(base, 'reels');
  const projectDir = path.join(reelsRoot, 'bijli');
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(projectDir, name)), { recursive: true });
    fs.writeFileSync(path.join(projectDir, name), text);
  }
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify(spec));
  const w = { base, scratch, projectDir, runs: [], imports: [], logs: [], behave: {} };
  w.reelId = stableReelId(fs.realpathSync.native(projectDir), 'reel.spec.json');
  w.reelDir = path.join(scratch, w.reelId);
  w.freeMB = 100_000;
  w.run = async (o) => {
    w.runs.push({ tool: o.tool, options: o.options });
    if (o.options.dryRun) return w.behave.dry ? w.behave.dry(o) : { result: { ...GOOD, tool: 'render', windows: { total: 3, cached: 1, rendered: 0 } }, exitCode: 0 };
    if (w.behave[o.tool]) return w.behave[o.tool](o);
    if (o.tool === 'render') {
      fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
      fs.writeFileSync(o.options.out, Buffer.alloc(2048, 7));
      return { result: { ...GOOD, tool: 'render', windows: { total: 3, cached: 1, rendered: 2 }, outputs: [{ kind: 'video', path: o.options.out, bytes: 2048, sha256: 'a'.repeat(64) }] }, exitCode: 0 };
    }
    // preview.mjs: writes <run dir>/preview.mp4 and says which frames and which audio it used
    const [a, b] = o.options.range.split(':').map(Number);
    const out = path.join(o.options.runDir, 'preview.mp4');
    fs.mkdirSync(o.options.runDir, { recursive: true });
    fs.writeFileSync(out, Buffer.alloc(1000, 3));
    fs.writeFileSync(path.join(o.options.runDir, 'preview-video.mp4'), Buffer.alloc(900, 4)); // the picture-only file preview.mjs leaves
    const f0 = Math.round(a * 30), f1 = Math.round(b * 30);
    return { result: { ...GOOD, tool: 'preview', windows: { total: 2, cached: 1, rendered: 1 }, range: { f0, f1, frames: f1 - f0, start: f0 / 30, end: f1 / 30, fps: 30 },
      audio: { mode: 'full', file: 'X:\\snap\\audio\\mix.wav' }, outputs: [{ kind: 'preview', path: out, bytes: 1000, sha256: 'c'.repeat(64) }] }, exitCode: 0 };
  };
  w.import = async (opts) => {
    w.imports.push(opts);
    const { outFile } = await opts.renderer(opts._snapshotProject(opts.projectDir), { signal: opts.signal, log: opts.log });
    return { contentId: 'cnt_1', versionId: 'ver_1', renderId: 'rnd_1', outFile };
  };
  const settings = { engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5 } };
  w.job = (payload = {}) => engineReelsJob({
    db: null, settings, payload: { projectDir, specFile: path.join(projectDir, 'reel.spec.json'), mode: 'preview', ...payload }, log: (m, d, l = 'info') => w.logs.push({ m, l }), reelsRoot,
    _run: w.run, _import: w.import, _prepareAudio: async ({ wav }) => ({ file: wav, mastered: null }), _muxPreview: async (p, _w, out) => fs.copyFileSync(p, out),
    _freeCommitMb: async () => 16_000, _freeMB: () => w.freeMB, _dirs: { mediaDir: path.join(base, 'media'), systemDir: base }, _tools: { reelEngineScratchDir: scratch }, _env: {}, ...(w.rmRun ? { _rmRun: w.rmRun } : {}),
  });
  return w;
}

const rejects = async (promise, code, re) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err instanceof AppError, `expected an AppError, got ${err}`);
  assert.equal(err.code, code, err.message);
  if (re) assert.match(err.message, re);
  return err;
};

test('range preview: preview.mjs makes frames 615..698 into its own run folder; the result says the exact range, the audio and the file', async (t) => {
  const w = world(t);
  const out = await w.job({ range: { start: 20.5, end: 23.3 } });
  const run = w.runs.find((r) => !r.options.dryRun);
  assert.equal(run.tool, 'preview');
  const runDir = path.join(w.reelDir, 'runs', 'range-615-699');
  assert.deepEqual(run.options, { range: '20.5:23.3', runDir, preview: true, gate: 'warn', lockWaitMin: 5 });
  assert.deepEqual(out, {
    mode: 'preview', reelId: w.reelId, previewFile: 'runs/range-615-699/preview.mp4', runFolder: 'runs/range-615-699',
    range: { f0: 615, f1: 699, frames: 84, start: 20.5, end: 23.3, fps: 30 }, previewAudio: 'mix', audioMode: 'full', kit: kitId(),
    bytes: 1000, sha256: 'c'.repeat(64), windows: { total: 2, cached: 1, rendered: 1 }, minutes: 0, gpu: null,
  });
  assert.ok(fs.existsSync(path.join(runDir, 'preview.mp4')));
});

test('range preview: the last full render, the full preview and the preview of another range are never touched', async (t) => {
  const w = world(t);
  const keep = { make: path.join(w.reelDir, 'make', 'preview.mp4'), final: path.join(w.reelDir, 'make', 'final.mp4'), other: path.join(w.reelDir, 'runs', 'range-0-60', 'preview.mp4') };
  for (const f of Object.values(keep)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `KEEP ${f}`); }
  await w.job({ range: { start: 3, end: 5 } });
  for (const f of Object.values(keep)) assert.equal(fs.readFileSync(f, 'utf8'), `KEEP ${f}`, f);
  assert.ok(fs.existsSync(path.join(w.reelDir, 'runs', 'range-90-150', 'preview.mp4')));
});

test('range preview: a range the engine would refuse is refused before anything runs, in plain words', async (t) => {
  const w = world(t);
  const cases = [
    [{ start: 20, end: 30 }, /beyond the reel/],
    [{ start: 5, end: 5 }, /must come after the start/],
    [{ start: 5, end: 4 }, /must come after the start/],
    [{ start: 1, end: 1.01 }, /shorter than one frame/],
    [{ start: 1e-7, end: 30 }, /ends at 30 s, beyond the reel/], // review fix LOW 10: the words quote plain numbers, never "1e-7"
  ];
  for (const [range, re] of cases) await rejects(w.job({ range }), 'validation_failed', re);
  for (const range of [{ start: -1, end: 2 }, { start: '1', end: 2 }, { start: 1 }, { start: 1, end: 2, file: 'x' }]) await rejects(w.job({ range }), 'validation_failed');
  await rejects(w.job({ mode: 'full', importFile: path.join(w.projectDir, 'app-import.json'), range: { start: 1, end: 2 } }), 'validation_failed', /preview/);
  assert.equal(w.runs.length, 0, 'nothing ran');
});

test('range preview: an engine that made other frames, or no preview file, is not trusted; the old file of this range is gone first', async (t) => {
  const w = world(t);
  const old = path.join(w.reelDir, 'runs', 'range-90-150', 'preview.mp4');
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, 'OLD');
  w.behave.preview = async (o) => ({ result: { ...GOOD, tool: 'preview', range: { f0: 0, f1: 60, frames: 60, start: 0, end: 2, fps: 30 }, audio: { mode: 'none', file: null },
    outputs: [{ kind: 'preview', path: path.join(o.options.runDir, 'preview.mp4'), bytes: 4, sha256: 'd'.repeat(64) }] }, exitCode: 0 });
  await rejects(w.job({ range: { start: 3, end: 5 } }), 'engine_bad_result');
  assert.equal(fs.existsSync(old), false, 'a failed preview never shows the old one of the same range');
});

test('range preview: a silent reel says picture only', async (t) => {
  const w = world(t, { spec: { ...SPEC, audio: undefined }, files: FILES });
  w.behave.preview = async (o) => {
    fs.mkdirSync(o.options.runDir, { recursive: true });
    fs.writeFileSync(path.join(o.options.runDir, 'preview.mp4'), 'abcd');
    return { result: { ...GOOD, tool: 'preview', range: { f0: 90, f1: 150, frames: 60, start: 3, end: 5, fps: 30 }, audio: { mode: 'none', file: null },
      outputs: [{ kind: 'preview', path: path.join(o.options.runDir, 'preview.mp4'), bytes: 4, sha256: 'd'.repeat(64) }] }, exitCode: 0 };
  };
  const out = await w.job({ range: { start: 3, end: 5 } });
  assert.equal(out.previewAudio, 'none');
  assert.equal(out.audioMode, 'none');
});

test('no range: the full preview is the old one (render.mjs into make/preview.mp4, no range in the result)', async (t) => {
  const w = world(t);
  const out = await w.job();
  assert.equal(w.runs.find((r) => !r.options.dryRun).tool, 'render');
  assert.equal(out.previewFile, 'make/preview.mp4');
  assert.equal(out.range, undefined);
  assert.equal(out.audioMode, undefined);
});

test('full render: the engine timeline of the sanitised spec goes to the filing step (two chapters, the headline words)', async (t) => {
  const w = world(t);
  await w.job({ mode: 'full', importFile: path.join(w.projectDir, 'app-import.json') });
  assert.deepEqual(w.imports[0].engineTimeline, {
    fps: 30, durationS: 24, segmentsFrom: 'chapters', scenes: [{ segmentId: 'c1', start: 0, end: 12 }, { segmentId: 'c2', start: 12, end: 24 }],
    captions: [{ start: 0, end: 12, words: [{ start: 1, text: 'hello' }] }],
  });
});

test('full render: a spec whose parts do not cover the reel files without a timeline (and says why)', async (t) => {
  const w = world(t, { spec: { ...SPEC, chapters: [{ id: 'c1', a: 0, b: 10 }, { id: 'c2', a: 12, b: 24 }] } });
  await w.job({ mode: 'full', importFile: path.join(w.projectDir, 'app-import.json') });
  assert.equal(w.imports[0].engineTimeline, undefined);
  assert.ok(w.logs.some((l) => l.l === 'warn' && /scene times/i.test(l.m)), JSON.stringify(w.logs));
});

test('range preview, review fix (MEDIUM 3): the disk plan counts only the windows the range touches; a cold long reel neither refuses nor prunes other reels', async (t) => {
  const w = world(t);
  // the engine's dry run: the whole cold reel is 30 windows; --from/--to of a 2 s part touches one
  w.behave.dry = async (o) => ({ result: { ...GOOD, tool: 'render', windows: o.options.from === undefined ? { total: 30, cached: 0, rendered: 0 } : { total: 1, cached: 0, rendered: 0 } }, exitCode: 0 });
  w.freeMB = 800; // enough for one preview window over the 600 MB floor, not for thirty
  const other = path.join(w.scratch, 'other-reel-abcdef', 'win');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'w00.mp4'), Buffer.alloc(1024));
  await w.job({ range: { start: 20.5, end: 22.5 } });
  const dry = w.runs.find((r) => r.options.dryRun);
  assert.equal(dry.tool, 'render');
  assert.equal(dry.options.from, 20.5);
  assert.equal(dry.options.to, 22.5);
  assert.ok(fs.existsSync(path.join(other, 'w00.mp4')), 'another reel\'s cache was not pruned');
  assert.ok(!w.logs.some((l) => /Freed disk space/.test(l.m)), JSON.stringify(w.logs));
});

test('whole-reel preview: the dry run is the whole reel, as before (no from/to)', async (t) => {
  const w = world(t);
  await w.job();
  const dry = w.runs.find((r) => r.options.dryRun);
  assert.deepEqual(Object.keys(dry.options).sort(), ['dryRun', 'preview']);
});

test('review fix (LOW 9 / security L1): a good range preview keeps only its preview.mp4 and the newest 3 range folders; make/, the window cache and links are never touched', async (t) => {
  const w = world(t);
  const runs = path.join(w.reelDir, 'runs');
  const old = ['range-0-30', 'range-30-60', 'range-60-90', 'range-90-120'];
  old.forEach((name, i) => {
    fs.mkdirSync(path.join(runs, name), { recursive: true });
    fs.writeFileSync(path.join(runs, name, 'preview.mp4'), 'old');
    const at = new Date(Date.now() - (10 - i) * 60_000);
    fs.utimesSync(path.join(runs, name), at, at);
  });
  for (const keep of ['make/preview.mp4', 'make/final.mp4', 'win/w00.mp4']) { fs.mkdirSync(path.dirname(path.join(w.reelDir, keep)), { recursive: true }); fs.writeFileSync(path.join(w.reelDir, keep), 'KEEP'); }
  const outside = path.join(w.base, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'KEEP');
  fs.symlinkSync(outside, path.join(runs, 'range-1-2'), 'junction');
  const at = new Date(Date.now() - 3_600_000);
  fs.lutimesSync?.(path.join(runs, 'range-1-2'), at, at);
  await w.job({ range: { start: 20.5, end: 23.3 } });
  const left = fs.readdirSync(runs).sort();
  assert.ok(left.includes('range-615-699'), 'the new range stays');
  assert.deepEqual(left.filter((n) => old.includes(n)), ['range-60-90', 'range-90-120'], 'with the two newest older ones (3 in all)');
  assert.deepEqual(fs.readdirSync(path.join(runs, 'range-615-699')), ['preview.mp4'], 'the picture-only work file is gone');
  for (const keep of ['make/preview.mp4', 'make/final.mp4', 'win/w00.mp4']) assert.equal(fs.readFileSync(path.join(w.reelDir, keep), 'utf8'), 'KEEP', keep);
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'KEEP', 'a link in runs/ is never followed');
});

test('review fix (LOW 10): a tiny or odd number reaches the engine as plain decimal seconds (never "1e-7"); an error never quotes a float in e-notation', async (t) => {
  const w = world(t);
  const out = await w.job({ range: { start: 1e-7, end: 2 } });
  const run = w.runs.find((r) => r.tool === 'preview');
  assert.equal(run.options.range, '0.0000001:2');
  assert.equal(out.range.f0, 0, 'a start of 0.0000001 s is frame 0');
  const err = await w.job({ range: { start: 3e-7, end: 2.5e-7 } }).then(() => null, (e) => e);
  assert.equal(err?.code, 'validation_failed');
  assert.doesNotMatch(err.message, /\de-\d/);
  assert.match(err.message, /0\.00000025/);
});

test('re-review fix: one older range folder that cannot be removed (EBUSY) does not stop the others; each failure is a warning and the preview succeeds', async (t) => {
  const w = world(t);
  const runs = path.join(w.reelDir, 'runs');
  const old = ['range-0-30', 'range-30-60', 'range-60-90', 'range-90-120', 'range-120-150'];
  old.forEach((name, i) => {
    fs.mkdirSync(path.join(runs, name), { recursive: true });
    const at = new Date(Date.now() - (10 - i) * 60_000);
    fs.utimesSync(path.join(runs, name), at, at);
  });
  // the three oldest go (two newest older ones + the new one stay); the middle one of them is held by another program
  w.rmRun = (p, o) => {
    if (path.basename(p) === 'range-30-60') throw Object.assign(new Error('resource busy'), { code: 'EBUSY' });
    return fs.rmSync(p, o);
  };
  const out = await w.job({ range: { start: 20.5, end: 23.3 } });
  assert.equal(out.previewFile, 'runs/range-615-699/preview.mp4');
  const left = fs.readdirSync(runs).sort();
  assert.ok(!left.includes('range-0-30'), 'the oldest was removed although the next one failed');
  assert.ok(left.includes('range-30-60'), 'the busy one stays');
  assert.ok(!left.includes('range-60-90'), 'the one after the failure was still removed');
  assert.ok(left.includes('range-90-120') && left.includes('range-120-150') && left.includes('range-615-699'));
  assert.equal(w.logs.filter((l) => l.l === 'warn' && /range-30-60|older range preview/i.test(l.m)).length, 1, JSON.stringify(w.logs));
});
