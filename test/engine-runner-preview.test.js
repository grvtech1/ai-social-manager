// Slice 1A B2: the app may run the engine's exact range preview (preview.mjs, B1). Only the arguments the app builds itself pass:
// a range as "a:b" seconds and a full run folder path; the RESULT keeps the range and audio the engine resolved. Pure.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { AppError } from '../src/core/errors.js';
import { ENGINE_TOOLS, buildEngineArgs, verifyVideoOutput } from '../src/reels/engine-runner.js';
import { parseResultLine } from '../src/reels/engine-progress.js';

const spec = path.resolve('C:\\work\\snap\\reel.spec.json');
const runDir = path.resolve('C:\\work\\scratch\\bijli-abc123\\runs\\range-27-81');
const base = { tool: 'preview', specFile: spec, reelId: 'bijli-abc123' };
const refused = (fn) => assert.throws(fn, (e) => e instanceof AppError && e.code === 'validation_failed');

test('the preview tool is preview.mjs', () => {
  assert.equal(ENGINE_TOOLS.preview, 'preview.mjs');
  assert.equal(ENGINE_TOOLS.render, 'render.mjs');
});

test('preview: spec, reel id, gate, lock wait, then --range and --run-dir, then --preview', () => {
  assert.deepEqual(buildEngineArgs({ ...base, options: { range: '0.9:2.7', runDir, preview: true, gate: 'warn', lockWaitMin: 3 } }),
    [spec, '--reel-id', 'bijli-abc123', '--gate', 'warn', '--lock-wait', '3', '--range', '0.9:2.7', '--run-dir', runDir, '--preview']);
  assert.deepEqual(buildEngineArgs({ ...base, options: { range: '1:2', runDir } }).slice(3), ['--gate', 'on', '--range', '1:2', '--run-dir', runDir]);
});

test('preview: a range or run folder that is missing, not in the exact shape, or given to the render tool is refused', () => {
  for (const range of [undefined, '', '1', '1:2:3', '-1:2', '1e1:20', '1:2 --allow-outside-paths', ' 1:2', 5]) refused(() => buildEngineArgs({ ...base, options: { range, runDir } }));
  for (const dir of [undefined, '', 'runs\\range-1-2', '\\\\server\\share\\x', `C:\\x\u0007y`, `C:\\${'a'.repeat(600)}`]) refused(() => buildEngineArgs({ ...base, options: { range: '1:2', runDir: dir } }));
  refused(() => buildEngineArgs({ ...base, options: { range: '1:2', runDir, out: path.resolve('C:\\x\\a.mp4') } }));
  refused(() => buildEngineArgs({ ...base, options: { range: '1:2', runDir, dryRun: true } }));
  refused(() => buildEngineArgs({ ...base, options: { range: '1:2', runDir, prune: true } }));
  refused(() => buildEngineArgs({ ...base, tool: 'render', options: { out: path.resolve('C:\\x\\a.mp4'), range: '1:2' } }));
  refused(() => buildEngineArgs({ ...base, tool: 'render', options: { dryRun: true, runDir } }));
});

const OK = { v: 1, tool: 'preview', ok: true, code: 'ok', exit: 0, retryable: false, message: 'preview of 0.9-2.7 s, 54 frames' };
const line = (o) => `RESULT ${JSON.stringify(o)}`;

test('RESULT: the range and the audio the engine resolved are kept (they were dropped before)', () => {
  const range = { f0: 27, f1: 81, frames: 54, start: 0.9, end: 2.7, fps: 30 };
  const r = parseResultLine(line({ ...OK, range, audio: { mode: 'full', file: 'C:\\s\\mix.wav' } }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.result.range, range);
  assert.deepEqual(r.result.audio, { mode: 'full', file: 'C:\\s\\mix.wav' });
  assert.deepEqual(parseResultLine(line({ ...OK, audio: { mode: 'none', file: null } })).result.audio, { mode: 'none', file: null });
  assert.equal(parseResultLine(line({ ...OK, range: { ...range, f0: -1 } })).ok, false);
  assert.equal(parseResultLine(line({ ...OK, audio: { mode: 'loud', file: null } })).ok, false);
});

test('RESULT: gpu.renderer null (the engine has no GPU verdict yet, e.g. a dry run with a new Chrome) is accepted, not "the wrong shape"', () => {
  // found by the real engine (test/engine-reels-range-browser.test.js): lib/gpu.mjs sends renderer: renderer ?? info.renderer ?? null
  const r = parseResultLine(line({ ...OK, tool: 'render', gpu: { requested: 'auto', used: 'swiftshader', verified: false, slowPath: true, renderer: null, reason: 'no-verdict' } }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.result.gpu.renderer, null);
});

test('the preview file in a RESULT is checked like the video: kind "preview", the exact path, a plain file of the reported size', () => {
  const file = path.join(runDir, 'preview.mp4');
  const result = { outputs: [{ kind: 'preview', path: file, bytes: 10, sha256: 'a'.repeat(64) }] };
  const lstat = () => ({ isFile: () => true, isSymbolicLink: () => false, size: 10 });
  assert.deepEqual(verifyVideoOutput(result, file, { lstat, kind: 'preview' }), { file: path.resolve(file), bytes: 10, sha256: 'a'.repeat(64) });
  assert.throws(() => verifyVideoOutput(result, file, { lstat }), /did not report a video/);
  assert.throws(() => verifyVideoOutput(result, path.join(runDir, 'other.mp4'), { lstat, kind: 'preview' }), /unexpected place/);
});

test('review fix (MEDIUM 3): a dry run of the render tool may plan one part (--from/--to, seconds); nothing else takes them', () => {
  const r = { tool: 'render', specFile: spec, reelId: 'bijli-abc123' };
  assert.deepEqual(buildEngineArgs({ ...r, options: { dryRun: true, preview: true, from: 20.5, to: 22.5 } }).slice(3), ['--gate', 'on', '--dry-run', '--from', '20.5', '--to', '22.5', '--preview']);
  refused(() => buildEngineArgs({ ...r, options: { dryRun: true, from: 1 } }));
  refused(() => buildEngineArgs({ ...r, options: { dryRun: true, from: 3, to: 2 } }));
  refused(() => buildEngineArgs({ ...r, options: { dryRun: true, from: -1, to: 2 } }));
  refused(() => buildEngineArgs({ ...r, options: { dryRun: true, from: '1', to: 2 } }));
  refused(() => buildEngineArgs({ ...r, options: { out: path.resolve('C:\\x\\a.mp4'), from: 1, to: 2 } }));
  refused(() => buildEngineArgs({ ...base, options: { range: '1:2', runDir, from: 1, to: 2 } }));
});
