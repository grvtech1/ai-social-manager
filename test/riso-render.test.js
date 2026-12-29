// Phase 3B: render job + gates tests.
// Run with: node --test test/riso-render.test.js
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { WORK_DIR } from '../scripts/owner-paths.mjs';

// ── helpers ───────────────────────────────────────────────────────────────────
function tmpDir(t, label) {
  const d = fs.mkdtempSync(path.join(tmpdir(), `riso-render-${label}-`));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} });
  return d;
}
const W = new URL('../src/riso/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const RISO_DIR = path.resolve(`${WORK_DIR}/reels/_riso`);
const RISO_AVAILABLE = fs.existsSync(path.join(RISO_DIR, 'render.mjs'));

// ── render/progress-parse ──────────────────────────────────────────────────
const { parseRisoProgress } = await import(`file://${W}render/progress-parse.js`);

test('parseRisoProgress: null for unrecognised line', () => {
  assert.equal(parseRisoProgress(''), null);
  assert.equal(parseRisoProgress('some random output'), null);
  assert.equal(parseRisoProgress('worker 0: frame 10/100'), null); // per-worker chatter, not totals
  assert.equal(parseRisoProgress('frame 3/10'), null);             // old format rejected
});

test('parseRisoProgress: progress k/N', () => {
  const r = parseRisoProgress('progress 3/10');
  assert.deepEqual(r, { kind: 'progress', done: 3, total: 10 });
});

test('parseRisoProgress: progress 0/N', () => {
  const r = parseRisoProgress('progress 0/20');
  assert.deepEqual(r, { kind: 'progress', done: 0, total: 20 });
});

test('parseRisoProgress: progress done=total (finished signal)', () => {
  const r = parseRisoProgress('progress 100/100');
  assert.deepEqual(r, { kind: 'progress', done: 100, total: 100 });
});

test('parseRisoProgress: rejects negative numbers (attacker input)', () => {
  assert.equal(parseRisoProgress('progress -1/10'), null);
});

test('parseRisoProgress: rejects absurdly large numbers', () => {
  assert.equal(parseRisoProgress('progress 99999999/99999999'), null);
});

test('parseRisoProgress: returns frozen objects', () => {
  const r = parseRisoProgress('progress 1/5');
  assert.ok(Object.isFrozen(r));
});

// ── gates/integrity ────────────────────────────────────────────────────────
const { checkIntegrity } = await import(`file://${W}gates/integrity.js`);

test('checkIntegrity: accepts valid result object', () => {
  const streams = [{ codec_type: 'video', codec_name: 'h264', nb_frames: '100' }];
  const format = { duration: '10.0', size: '100000' };
  const r = checkIntegrity({ streams, format });
  assert.equal(r.ok, true);
  assert.equal(r.message, '');
});

test('checkIntegrity: rejects when no video stream', () => {
  const r = checkIntegrity({ streams: [{ codec_type: 'audio' }], format: { duration: '10.0', size: '100' } });
  assert.equal(r.ok, false);
  assert.match(r.message, /video/i);
});

test('checkIntegrity: rejects zero nb_frames', () => {
  const streams = [{ codec_type: 'video', codec_name: 'h264', nb_frames: '0' }];
  const r = checkIntegrity({ streams, format: { duration: '10.0', size: '100' } });
  assert.equal(r.ok, false);
});

test('checkIntegrity: rejects when duration is 0 or missing', () => {
  const streams = [{ codec_type: 'video', codec_name: 'h264', nb_frames: '10' }];
  assert.equal(checkIntegrity({ streams, format: { duration: '0', size: '100' } }).ok, false);
  assert.equal(checkIntegrity({ streams, format: { size: '100' } }).ok, false);
});

test('checkIntegrity: returns frozen object', () => {
  const r = checkIntegrity({ streams: [{ codec_type: 'video', nb_frames: '1' }], format: { duration: '1.0', size: '100' } });
  assert.ok(Object.isFrozen(r));
});

// ── gates/loudness ─────────────────────────────────────────────────────────
const { checkLoudness } = await import(`file://${W}gates/loudness.js`);

test('checkLoudness: accepts on-target stats', () => {
  const r = checkLoudness({ integratedLufs: -14.0, truePeakDb: -1.5 });
  assert.equal(r.ok, true);
});

test('checkLoudness: rejects integrated outside ±0.5 LUFS window', () => {
  assert.equal(checkLoudness({ integratedLufs: -13.4, truePeakDb: -1.5 }).ok, false);
  assert.equal(checkLoudness({ integratedLufs: -14.6, truePeakDb: -1.5 }).ok, false);
});

test('checkLoudness: rejects true peak above -1 dBTP', () => {
  const r = checkLoudness({ integratedLufs: -14.0, truePeakDb: -0.9 });
  assert.equal(r.ok, false);
  assert.match(r.message, /peak/i);
});

test('checkLoudness: rejects NaN stats', () => {
  assert.equal(checkLoudness({ integratedLufs: NaN, truePeakDb: -1.5 }).ok, false);
  assert.equal(checkLoudness({ integratedLufs: -14, truePeakDb: NaN }).ok, false);
});

test('checkLoudness: returns frozen object', () => {
  assert.ok(Object.isFrozen(checkLoudness({ integratedLufs: -14, truePeakDb: -2 })));
});

// ── gates/length ───────────────────────────────────────────────────────────
const { checkLength } = await import(`file://${W}gates/length.js`);

test('checkLength: passes when duration within 10% of narration', () => {
  const r = checkLength({ durationS: 60, narrationS: 60 });
  assert.equal(r.ok, true);
});

test('checkLength: passes at exact narration length', () => {
  assert.equal(checkLength({ durationS: 55, narrationS: 55 }).ok, true);
});

test('checkLength: fails when too short relative to narration', () => {
  const r = checkLength({ durationS: 40, narrationS: 60 });
  assert.equal(r.ok, false);
  assert.match(r.message, /short/i);
});

test('checkLength: fails when too long (> 2x narration)', () => {
  const r = checkLength({ durationS: 130, narrationS: 60 });
  assert.equal(r.ok, false);
  assert.match(r.message, /long/i);
});

test('checkLength: rejects non-positive inputs', () => {
  assert.equal(checkLength({ durationS: 0, narrationS: 60 }).ok, false);
  assert.equal(checkLength({ durationS: 60, narrationS: 0 }).ok, false);
});

test('checkLength: returns frozen object', () => {
  assert.ok(Object.isFrozen(checkLength({ durationS: 60, narrationS: 60 })));
});

// ── gates/blank-paper ──────────────────────────────────────────────────────
const { checkBlankPaper } = await import(`file://${W}gates/blank-paper.js`);

test('checkBlankPaper: passes when max blank run < 1.5s', () => {
  const samples = Array.from({ length: 30 }, (_, i) => ({ t: i, inkCoverage: 0.05 }));
  const r = checkBlankPaper(samples);
  assert.equal(r.ok, true);
});

test('checkBlankPaper: fails when blank run > 1.5s', () => {
  const samples = [
    ...Array.from({ length: 5 }, (_, i) => ({ t: i, inkCoverage: 0.05 })),
    ...Array.from({ length: 3 }, (_, i) => ({ t: i + 5, inkCoverage: 0.005 })),
    ...Array.from({ length: 5 }, (_, i) => ({ t: i + 8, inkCoverage: 0.05 })),
  ];
  const r = checkBlankPaper(samples);
  assert.equal(r.ok, false);
  assert.match(r.message, /blank/i);
});

test('checkBlankPaper: empty samples returns ok', () => {
  assert.equal(checkBlankPaper([]).ok, true);
});

test('checkBlankPaper: returns frozen object', () => {
  assert.ok(Object.isFrozen(checkBlankPaper([])));
});

// ── disk estimate for riso ─────────────────────────────────────────────────
const { estimateRisoDiskMB } = await import(`file://${W}render/disk-estimate.js`);

test('estimateRisoDiskMB: returns positive number for typical reel', () => {
  const mb = estimateRisoDiskMB({ durationS: 90, snapshotMB: 50 });
  assert.ok(typeof mb === 'number' && mb > 0 && Number.isFinite(mb));
});

test('estimateRisoDiskMB: longer reel needs more space', () => {
  const a = estimateRisoDiskMB({ durationS: 60, snapshotMB: 50 });
  const b = estimateRisoDiskMB({ durationS: 120, snapshotMB: 50 });
  assert.ok(b > a);
});

test('estimateRisoDiskMB: throws on non-positive duration', () => {
  assert.throws(() => estimateRisoDiskMB({ durationS: 0, snapshotMB: 50 }));
  assert.throws(() => estimateRisoDiskMB({ durationS: -5, snapshotMB: 50 }));
});

// ── run-render (spawn helpers) ─────────────────────────────────────────────
const { buildRenderArgs, buildRenderEnv, chooseWorkers } = await import(`file://${W}render/run-render.js`);

test('buildRenderArgs: positional outDir and workers come before flags', () => {
  const stageDir = path.resolve('some', 'stage');
  const outDir = path.resolve('some', 'out');
  const args = buildRenderArgs(stageDir, outDir, 3);
  assert.ok(Array.isArray(args));
  // args[0]: stage/render.mjs
  assert.ok(args[0].endsWith('render.mjs'));
  assert.ok(args[0].startsWith(stageDir));
  // args[1]: outDir (required positional)
  assert.equal(args[1], outDir);
  // args[2]: workers as string
  assert.equal(args[2], '3');
  // flags present
  assert.ok(args.includes('--segments-only'));
  assert.ok(args.includes('--progress'));
});

test('buildRenderArgs: workers=1 also works', () => {
  const stageDir = path.resolve('s');
  const args = buildRenderArgs(stageDir, path.resolve('o'), 1);
  assert.equal(args[2], '1');
});

test('buildRenderEnv: includes RISO_* env keys as strings', () => {
  const env = buildRenderEnv({ packDir: '/pack', reelDir: '/reel', stageDir: '/stage' });
  assert.equal(typeof env.RISO_PACK_DIR, 'string');
  assert.equal(typeof env.RISO_REEL_DIR, 'string');
  assert.equal(typeof env.RISO_STAGE_DIR, 'string');
  for (const [k, v] of Object.entries(env)) {
    assert.equal(typeof v, 'string', `env.${k} must be a string`);
  }
});

test('buildRenderEnv: LIB included when lemoLibDir given', () => {
  const env = buildRenderEnv({ packDir: '/p', reelDir: '/r', stageDir: '/s', lemoLibDir: '/lib' });
  assert.equal(env.LIB, '/lib');
});

test('chooseWorkers: returns 3 on healthy disk', () => {
  const w = chooseWorkers('/some/dir', { _freeMBOf: () => 10 * 1024 });
  assert.equal(w, 3);
});

test('chooseWorkers: returns 1 when free disk < 5 GB', () => {
  const w = chooseWorkers('/some/dir', { _freeMBOf: () => 4000 });
  assert.equal(w, 1);
});

test('chooseWorkers: returns 1 when freeMBOf throws', () => {
  const w = chooseWorkers('/some/dir', { _freeMBOf: () => { throw new Error('no disk'); } });
  assert.equal(w, 1);
});

// ── CONTRACT: run real render.mjs --unknown to test usage line ─────────────
// @laptop only: skip if _riso folder is absent (CI / other machines).
test('CONTRACT: render.mjs rejects unknown flag and usage mentions <out dir>', { skip: !RISO_AVAILABLE ? '@laptop: _riso folder not found' : false }, async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const renderMjs = path.join(RISO_DIR, 'render.mjs');
  let stderr = '';
  let exitCode = 0;
  try {
    await execFileAsync(process.execPath, [renderMjs, '--unknown-flag-xyzzy'], {
      timeout: 10_000,
      windowsHide: true,
    });
  } catch (err) {
    stderr = err.stderr ?? '';
    exitCode = typeof err.code === 'number' ? err.code : 1;
  }
  // Engine must exit non-zero on unknown flag
  assert.ok(exitCode !== 0, 'render.mjs must exit non-zero on unknown flag');
  // Usage line must contain '<out dir>'
  assert.ok(stderr.includes('<out dir>'), `Usage must mention <out dir>; got: ${stderr.slice(0, 300)}`);
  // Every flag buildRenderArgs sends must NOT appear in the "unknown" list
  const unknownLine = stderr.match(/unknown: (.+)/)?.[1] ?? '';
  for (const flag of ['--segments-only', '--progress']) {
    assert.ok(!unknownLine.includes(flag), `${flag} must be accepted by render.mjs (unknown: ${unknownLine})`);
  }
});

// ── round 4: child env keeps the Windows profile/system folders (python user site, Chrome cache), never secrets ──
test('buildRenderEnv passes profile + system folders and drops unrelated variables', async () => {
  const { buildRenderEnv, baseChildEnv } = await import('../src/riso/render/run-render.js');
  const saved = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE, X_SECRET_TOKEN: process.env.X_SECRET_TOKEN };
  process.env.APPDATA = 'C:/Users/u/AppData/Roaming';
  process.env.LOCALAPPDATA = 'C:/Users/u/AppData/Local';
  process.env.USERPROFILE = 'C:/Users/u';
  process.env.X_SECRET_TOKEN = 'do-not-pass';
  try {
    assert.equal(typeof baseChildEnv, 'function', 'baseChildEnv is exported (one list for every riso child)');
    for (const env of [buildRenderEnv({ packDir: 'p', reelDir: 'r', stageDir: 's' }), baseChildEnv()]) {
      assert.equal(env.APPDATA, 'C:/Users/u/AppData/Roaming', 'python finds its user site through APPDATA');
      assert.equal(env.LOCALAPPDATA, 'C:/Users/u/AppData/Local', 'headless Chrome cache');
      assert.equal(env.USERPROFILE, 'C:/Users/u');
      assert.ok(env.PATH !== undefined);
      assert.equal(env.X_SECRET_TOKEN, undefined, 'unrelated variables never reach a child');
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// ── round 4: every riso child step stops with its whole process tree on cancel / timeout ──────────
function spawnerScript(dir) {
  // A child that starts a grandchild (like mux.mjs starting ffmpeg), prints the grandchild pid, then waits.
  const file = path.join(dir, 'spawner.cjs');
  fs.writeFileSync(file, [
    "const { spawn } = require('child_process');",
    "const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    "console.log('GRANDCHILD ' + g.pid);",
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  return file;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function waitFor(fn, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return fn(); }

test('runChild: cancel kills the child and its grandchild', async () => {
  const { runChild } = await import('../src/riso/render/run-render.js');
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'runchild-'));
  try {
    const ac = new AbortController();
    let grandchild = 0;
    const p = runChild(process.execPath, [spawnerScript(dir)], {
      cwd: dir, env: process.env, timeoutMs: 60_000, signal: ac.signal,
      onLine: (line) => { const m = /GRANDCHILD (\d+)/.exec(line); if (m) { grandchild = +m[1]; ac.abort(); } },
    });
    await assert.rejects(p, (err) => { assert.equal(err.code, 'riso_child_cancelled'); return true; });
    assert.ok(grandchild > 0, 'grandchild pid seen');
    assert.ok(await waitFor(() => !alive(grandchild)), 'grandchild is gone after cancel');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runChild: timeout kills the tree and rejects', async () => {
  const { runChild } = await import('../src/riso/render/run-render.js');
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'runchild-'));
  try {
    let grandchild = 0;
    const p = runChild(process.execPath, [spawnerScript(dir)], {
      cwd: dir, env: process.env, timeoutMs: 1500,
      onLine: (line) => { const m = /GRANDCHILD (\d+)/.exec(line); if (m) grandchild = +m[1]; },
    });
    await assert.rejects(p, (err) => { assert.equal(err.code, 'riso_child_timeout'); return true; });
    assert.ok(await waitFor(() => grandchild > 0 && !alive(grandchild)), 'grandchild is gone after timeout');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('runChild: a clean exit returns its output; a failing exit rejects with the tail of stderr', async () => {
  const { runChild } = await import('../src/riso/render/run-render.js');
  const ok = await runChild(process.execPath, ['-e', "console.log('hello'); console.error('note')"], { cwd: tmpdir(), env: process.env, timeoutMs: 10_000 });
  assert.match(ok.stdout, /hello/);
  assert.match(ok.stderr, /note/);
  await assert.rejects(
    runChild(process.execPath, ['-e', "console.error('boom here'); process.exit(3)"], { cwd: tmpdir(), env: process.env, timeoutMs: 10_000 }),
    (err) => { assert.equal(err.code, 'riso_child_failed'); assert.match(err.message, /boom here/); return true; },
  );
});

// ── round 4: render output is stored relative to the riso scratch folder, resolved back inside it ──────
test('scratch-paths: toScratchRel / fromScratchRel round trip and refuse escapes', async () => {
  const { toScratchRel, fromScratchRel } = await import('../src/riso/render/scratch-paths.js');
  const base = fs.mkdtempSync(path.join(tmpdir(), 'scr-'));
  try {
    const out = path.join(base, 'jobs', 'render-ep_1-123', 'out');
    fs.mkdirSync(out, { recursive: true });
    const rel = toScratchRel(base, out);
    assert.equal(rel, 'jobs/render-ep_1-123/out', 'forward slashes, no drive, no user folder');
    assert.equal(path.resolve(fromScratchRel(base, rel)), path.resolve(out));
    assert.throws(() => toScratchRel(base, path.dirname(base)), /outside/i);
    for (const bad of ['../x', 'jobs/../../x', '/abs/x', 'C:/abs/x', 'jobs\\..\\..\\x', '', 'jobs/./out']) {
      assert.throws(() => fromScratchRel(base, bad), /scratch/i, `refuses ${JSON.stringify(bad)}`);
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
