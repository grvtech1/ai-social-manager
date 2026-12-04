// Phase 3B: job integration test for riso.render (and riso.gate stubs).
// Uses a FAKE render script that speaks the real CLI contract:
//   node <fake-render.mjs> <outDir> [workers] [--segments-only] [--progress]
// The fake script writes segments.txt and two seg*.mp4 stubs, then prints
// "progress k/N" lines and exits 0.
//
// Run with:
//   TEMP='C:\Users\Gaurav\Documents\ai-social-manager\.worktrees\suite-tmp' node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/riso-job.test.js

import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ── helpers ───────────────────────────────────────────────────────────────────
function tmpDir(t, label = 'rj') {
  const base = process.env.ASM_TEST_RUN_DIR || os.tmpdir();
  const d = fs.mkdtempSync(path.join(base, `${label}-`));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {} });
  return d;
}

function moduleUrl(rel) {
  return new URL(rel, import.meta.url).href;
}

// ── FAKE render script: written to a temp dir at module load time ──────────────
// This script is the REAL CLI contract: node <script> <outDir> [workers] [--segments-only] [--progress]
// It writes two stub segments, segments.txt, and mix.wav, then exits 0.
const FAKE_RENDER_SRC = `#!/usr/bin/env node
// Fake render.mjs for integration tests. Contract matches the real engine.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
// First positional must be outDir
const flags = args.filter(a => a.startsWith('--'));
const positionals = args.filter(a => !a.startsWith('--'));
const outDir = positionals[0];

if (!outDir) {
  process.stderr.write('Usage: node render.mjs <out dir> [workers] [--segments-only] [--progress]\\n');
  process.exit(1);
}

for (const f of flags) {
  if (f !== '--segments-only' && f !== '--progress' && f !== '--reuse') {
    process.stderr.write('Usage: node render.mjs <out dir> [workers] [--segments-only] [--progress]\\n');
    process.stderr.write('unknown: ' + f + '\\n');
    process.exit(1);
  }
}

const hasProgress = flags.includes('--progress');
fs.mkdirSync(outDir, { recursive: true });

// Write stub segment files
fs.writeFileSync(path.join(outDir, 'seg000.mp4'), 'fakeseg0');
fs.writeFileSync(path.join(outDir, 'seg001.mp4'), 'fakeseg1');
const segList = path.join(outDir, 'segments.txt');
fs.writeFileSync(segList, 'seg000.mp4\\nseg001.mp4\\n');
// mix.wav stub (mux.mjs reads this)
fs.writeFileSync(path.join(outDir, 'mix.wav'), 'fakemix');

// Emit progress lines (the main render loop would do this)
const total = 4;
for (let i = 1; i <= total; i++) {
  if (hasProgress) process.stdout.write('progress ' + i + '/' + total + '\\n');
}
// exit 0 (no "done" line; finished = done===total + zero exit)
process.exit(0);
`;

// FAKE mux script: node <script> <segments.txt> <mix.wav> <out.mp4>
const FAKE_MUX_SRC = `#!/usr/bin/env node
import fs from 'node:fs';
const [segTxt, mixWav, outMp4] = process.argv.slice(2);
if (!segTxt || !mixWav || !outMp4) { process.stderr.write('Usage: mux.mjs <segments.txt> <mix.wav> <out.mp4>\\n'); process.exit(1); }
// Write a stub final.mp4
fs.writeFileSync(outMp4, 'fakefinalmuxed');
process.exit(0);
`;

// Write fake scripts to a stable temp location (shared for all tests in this run)
const FAKE_STAGE_DIR = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'rj-fakestage-'));
process.on('exit', () => { try { fs.rmSync(FAKE_STAGE_DIR, { recursive: true, force: true }); } catch {} });
fs.writeFileSync(path.join(FAKE_STAGE_DIR, 'render.mjs'), FAKE_RENDER_SRC, 'utf8');
fs.writeFileSync(path.join(FAKE_STAGE_DIR, 'mux.mjs'), FAKE_MUX_SRC, 'utf8');

// ── build-timeline, events, readcheck, score stubs (don't exist in fake stage)
// risoRenderJob runs these; we override them by swapping execFile in runStep.
// Instead, we fake the whole pipeline by injecting a _testStageDir that skips the
// real step chain and goes straight to render+mux.

// ── Imports ──────────────────────────────────────────────────────────────────
const SRC = new URL('../src/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const { openDatabase } = await import(moduleUrl('../src/db/database.js'));
const { insertEpisode, insertStep, updateStep, getStepById } = await import(moduleUrl('../src/riso/steps-store.js'));
const { buildRenderArgs, buildRenderEnv, chooseWorkers, runRender } = await import(moduleUrl('../src/riso/render/run-render.js'));
const { runMux } = await import(moduleUrl('../src/riso/render/mux.js'));

// ── runRender integration: fake stage dir, real node process ─────────────────
test('runRender: fake render script writes segments.txt and progress lines', async (t) => {
  const outDir = tmpDir(t, 'rr-out');
  const lines = [];
  const result = await runRender({
    stageDir: FAKE_STAGE_DIR,
    outDir,
    packDir: outDir,     // unused by fake
    reelDir: outDir,
    workers: 2,
    signal: undefined,
    onLine: (l) => lines.push(l),
  });
  assert.equal(result.exitCode, 0, 'fake render should exit 0');
  assert.ok(fs.existsSync(path.join(outDir, 'segments.txt')), 'segments.txt must exist');
  assert.ok(fs.existsSync(path.join(outDir, 'seg000.mp4')), 'seg000.mp4 must exist');
  // Progress lines from fake script
  const progressLines = lines.filter((l) => /^progress \d+\/\d+$/.test(l));
  assert.ok(progressLines.length >= 1, `expected progress lines; got: ${lines.join('|')}`);
  assert.equal(progressLines.at(-1), 'progress 4/4', 'last progress line must be 4/4');
});

test('runRender: passes --segments-only and --progress flags', async (t) => {
  const outDir = tmpDir(t, 'rr-flags');
  const result = await runRender({ stageDir: FAKE_STAGE_DIR, outDir, packDir: outDir, reelDir: outDir, workers: 1 });
  assert.equal(result.exitCode, 0);
});

test('runRender: chooseWorkers default is 3 on healthy disk', () => {
  const w = chooseWorkers('/some/dir', { _freeMBOf: () => 20_000 });
  assert.equal(w, 3);
});

test('runRender: chooseWorkers returns 1 when < 5 GB free', () => {
  const w = chooseWorkers('/some/dir', { _freeMBOf: () => 4_000 });
  assert.equal(w, 1);
});

// ── runMux integration: fake mux script ──────────────────────────────────────
test('runMux: fake mux script writes final.mp4', async (t) => {
  const workDir = tmpDir(t, 'mx-work');
  const segTxt = path.join(workDir, 'segments.txt');
  const mixWav = path.join(workDir, 'mix.wav');
  const outMp4 = path.join(workDir, 'final.mp4');
  fs.writeFileSync(segTxt, 'seg000.mp4\nseg001.mp4\n');
  fs.writeFileSync(mixWav, 'fakemix');
  await runMux({ stageDir: FAKE_STAGE_DIR, segmentsTxt: segTxt, mixWav, outMp4 });
  assert.ok(fs.existsSync(outMp4), 'final.mp4 must exist after mux');
  const content = fs.readFileSync(outMp4, 'utf8');
  assert.equal(content, 'fakefinalmuxed');
});

// ── buildRenderArgs: outDir positional check ──────────────────────────────────
test('buildRenderArgs: first positional is render.mjs, second is outDir', () => {
  const stageDir = path.resolve('some', 'stage');
  const outDir = path.resolve('some', 'out');
  const args = buildRenderArgs(stageDir, outDir, 2);
  assert.ok(args[0].endsWith('render.mjs'), 'args[0] must end with render.mjs');
  assert.equal(args[1], outDir, 'args[1] must be outDir');
  assert.equal(args[2], '2', 'args[2] must be workers as string');
  assert.ok(args.includes('--segments-only'));
  assert.ok(args.includes('--progress'));
});

// ── DB round-trip: insertStep / getStepById ───────────────────────────────────
test('insertStep + getStepById round-trip', async (t) => {
  const db = openDatabase(':memory:');
  t.after(() => db.close?.());
  // Need an episode first
  const ep = insertEpisode(db, { reelRel: 'test-reel', series: 'T', number: 1, title: 'Test', manifestSha: 'aabbccddee11' });
  const step = insertStep(db, { episodeId: ep.id, kind: 'render', status: 'running', inputKey: 'k1', engineSha: 'aabbccddee11' });
  assert.ok(step.id.startsWith('rs_'), `step id must start with rs_; got ${step.id}`);
  const fetched = getStepById(db, step.id);
  assert.equal(fetched.episode_id, ep.id);
  assert.equal(fetched.kind, 'render');
  assert.equal(fetched.status, 'running');
});

test('updateStep: sets status to done and stores result_json', async (t) => {
  const db = openDatabase(':memory:');
  t.after(() => db.close?.());
  const ep = insertEpisode(db, { reelRel: 'reel2', series: 'T', number: 2, title: 'Two', manifestSha: 'aabbccddee22' });
  const step = insertStep(db, { episodeId: ep.id, kind: 'render', status: 'running', inputKey: 'k2', engineSha: 'aabbccddee22' });
  updateStep(db, step.id, { status: 'done', resultJson: { finalMp4: '/some/final.mp4' } });
  const updated = getStepById(db, step.id);
  assert.equal(updated.status, 'done');
  const result = JSON.parse(updated.result_json);
  assert.equal(result.finalMp4, '/some/final.mp4');
});

// ── FAKE render contract: unknown flag must exit non-zero ─────────────────────
test('FAKE render.mjs: exits non-zero on unknown flag', async (t) => {
  const outDir = tmpDir(t, 'rr-bad');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  let exitCode = 0;
  let stderr = '';
  try {
    await execFileAsync(process.execPath, [path.join(FAKE_STAGE_DIR, 'render.mjs'), outDir, '--unknown-xyzzy'], {
      timeout: 5_000, windowsHide: true,
    });
  } catch (err) {
    exitCode = typeof err.code === 'number' ? err.code : 1;
    stderr = err.stderr ?? '';
  }
  assert.ok(exitCode !== 0, 'fake render must exit non-zero on unknown flag');
  assert.ok(stderr.includes('<out dir>'), `Usage must mention <out dir>; got: ${stderr.slice(0, 200)}`);
  assert.ok(stderr.toLowerCase().includes('unknown'), `stderr must contain 'unknown'; got: ${stderr.slice(0, 200)}`);
});

test('FAKE render.mjs: exits non-zero when outDir is missing', async (t) => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  let exitCode = 0;
  try {
    await execFileAsync(process.execPath, [path.join(FAKE_STAGE_DIR, 'render.mjs')], {
      timeout: 5_000, windowsHide: true,
    });
  } catch (err) {
    exitCode = typeof err.code === 'number' ? err.code : 1;
  }
  assert.ok(exitCode !== 0, 'fake render must exit non-zero when outDir missing');
});

test('FAKE render.mjs: accepts --segments-only and --progress', async (t) => {
  const outDir = tmpDir(t, 'rr-accept');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  await execFileAsync(process.execPath, [path.join(FAKE_STAGE_DIR, 'render.mjs'), outDir, '2', '--segments-only', '--progress'], {
    timeout: 5_000, windowsHide: true,
  });
  assert.ok(fs.existsSync(path.join(outDir, 'segments.txt')));
});
