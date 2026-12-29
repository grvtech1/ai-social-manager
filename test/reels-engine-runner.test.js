// R3-PORT-3: the process runner of the reel engine (src/reels/engine-runner.js).
// The engine is replaced by a tiny node script in a temp folder; its behaviour is data in the spec file it is given.
// Proves: the argv and the environment of the child (no shell, an allow-listed env, the engine folder as cwd); the last-line
// RESULT is the only thing trusted, and only when it fits the schema AND agrees with the exit code; every engine code maps to
// a plain-English error with the right retry decision; a timeout, a cancel, an output flood and a pipe held by a stray process
// all end with the child tree killed and no process left; engine_busy retries later through the real queue (never a tight loop).
// No real render, no browser, no ffmpeg.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/reels-engine-runner.test.js
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { freshDb } from './helpers.js';
import { claimNext, enqueue, fail, getJob } from '../src/jobs/queue.js';
import { AppError } from '../src/core/errors.js';
import { resolveEngineConfig } from '../src/reels/engine-config.js';
import { ENGINE_DIR, ENGINE_TOOLS, RUNNER_LIMITS, buildEngineArgs, mapEngineFailure, runEngine, verifyVideoOutput } from '../src/reels/engine-runner.js';

const win = process.platform === 'win32';

// ---- the fake engine ----

const FAKE = String.raw`
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const sc = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const here = (f) => new URL(f, import.meta.url);
fs.appendFileSync(here('./calls.jsonl'), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env: process.env, pid: process.pid, node: process.execPath, script: process.argv[1] }) + '\n');
if (sc.grandchild) {
  const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, ' + (sc.grandchildMs ?? 60000) + ')'], { stdio: sc.grandchildHoldsPipe ? ['ignore', 'inherit', 'inherit'] : 'ignore' });
  fs.writeFileSync(here('./grandchild.pid'), String(g.pid));
}
const write = (s) => new Promise((r) => process.stdout.write(s, r));
(async () => {
  if (sc.sleepMs) await new Promise((r) => setTimeout(r, sc.sleepMs));
  if (sc.bigLine) await write('z'.repeat(sc.bigLine) + '\n');
  for (let i = 0; i < (sc.flood ?? 0); i += 1) await write('f'.repeat(1023) + '\n');
  for (let i = 0; i < (sc.tiny ?? 0); i += 1) await write('x\n'.repeat(10000));
  for (const l of sc.lines ?? []) await write(l + '\n');
  if (sc.stderr) process.stderr.write(sc.stderr);
  if (sc.rawEnd) await write(sc.rawEnd);
  if (sc.killSelf) process.kill(process.pid, 'SIGKILL');
  if (sc.hang) { setInterval(() => {}, 1000); return; }
  process.exit(sc.exit ?? 0);
})();
`;

function tmpDir(t) {
  const base = process.env.ASM_TEST_RUN_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, 'eng-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
// A cancel is about an engine that is RUNNING: the fake one says so with a file, however long a busy machine takes to start it.
async function waitFile(file, ms = 20_000) {
  for (let i = 0; i < ms / 50; i += 1) {
    if (fs.existsSync(file) && fs.statSync(file).size) return;
    await sleep(50);
  }
  throw new Error(`${path.basename(file)} was not written in ${ms} ms`);
}
async function waitDead(pid, ms = 6000) {
  for (let i = 0; i < ms / 100; i += 1) {
    if (!alive(pid)) return true;
    await sleep(100);
  }
  return false;
}

function rig(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-run-'));
  const engineDir = path.join(dir, 'engine');
  fs.mkdirSync(engineDir);
  for (const f of ['render.mjs', 'make.mjs']) fs.writeFileSync(path.join(engineDir, f), FAKE);
  const config = resolveEngineConfig({ settings: { enabled: true }, tools: {}, env: {}, overrides: { scratchDir: path.join(dir, 'scratch') }, isDir: () => true });
  const specFile = path.join(dir, 'reel.spec.json');
  const out = path.join(dir, 'out', 'render.mp4');
  const calls = () => fs.readFileSync(path.join(engineDir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const grandchild = () => Number(fs.readFileSync(path.join(engineDir, 'grandchild.pid'), 'utf8'));
  const running = () => waitFile(path.join(engineDir, 'calls.jsonl'));
  const treeRunning = () => waitFile(path.join(engineDir, 'grandchild.pid'));
  t.after(() => {
    // one hook, in this order: a stray process that still has the engine folder as its cwd would block the removal
    try {
      process.kill(grandchild());
    } catch { /* gone, or never started */ }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const run = (scenario, extra = {}) => {
    fs.writeFileSync(specFile, JSON.stringify(scenario));
    return runEngine({ tool: 'render', specFile, reelId: 'reel-abc123', options: { out }, config, timeoutMs: 20_000, engineDir, baseEnv: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP }, ...extra });
  };
  return { dir, engineDir, config, specFile, out, calls, grandchild, running, treeRunning, run };
}

const OK = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '1 window(s) rendered', reelId: 'reel-abc123', windows: { total: 2, cached: 1, rendered: 1 }, secs: 3.5, warnings: [] };
const FAILED = (code, exit, extra = {}) => ({ v: 1, tool: 'render', ok: false, code, exit, retryable: false, message: `the engine says ${code}`, ...extra });
const result = (obj) => `RESULT ${JSON.stringify(obj)}`;
const rejects = async (promise, code) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err instanceof AppError, `expected an AppError, got ${err}`);
  assert.equal(err.code, code, err.message);
  return err;
};

// ---- the argument list ----

const SPEC = path.resolve('C:\\work\\snap\\reel.spec.json');
const base = { tool: 'render', specFile: SPEC, reelId: 'reel-abc123' };

test('args: the render command is an array, in a fixed order, with the spec, the reel id, the gate and the lock wait', () => {
  const a = buildEngineArgs({ ...base, options: { out: path.resolve('C:\\work\\snap\\out\\render.mp4'), lockWaitMin: 5 } });
  assert.deepEqual(a, [SPEC, '--reel-id', 'reel-abc123', '--gate', 'on', '--lock-wait', '5', '--out', path.resolve('C:\\work\\snap\\out\\render.mp4')]);
  assert.ok(Array.isArray(a) && a.every((x) => typeof x === 'string'));
});

test('args: preview, prune, a warn gate and the dry run', () => {
  const out = path.resolve('C:\\work\\p.mp4');
  assert.deepEqual(buildEngineArgs({ ...base, options: { out, preview: true, prune: true, gate: 'warn', lockWaitMin: 0 } }).slice(3), ['--gate', 'warn', '--lock-wait', '0', '--out', out, '--preview', '--prune']);
  assert.deepEqual(buildEngineArgs({ ...base, options: { dryRun: true } }).slice(3), ['--gate', 'on', '--dry-run']);
  assert.deepEqual(buildEngineArgs({ ...base, options: { dryRun: true, preview: true } }).slice(-2), ['--dry-run', '--preview']);
});

test('args: render and the exact range preview are the only tools the app can start (make is not on the list until something uses it)', () => {
  assert.deepEqual({ ...ENGINE_TOOLS }, { render: 'render.mjs', preview: 'preview.mjs' }); // Slice 1A B2 added preview.mjs (test/engine-runner-preview.test.js)
  assert.ok(Object.isFrozen(ENGINE_TOOLS));
  assert.throws(() => buildEngineArgs({ ...base, tool: 'make', options: { dryRun: true } }), (e) => e instanceof AppError && e.code === 'validation_failed');
});

test('args: every bad input is refused before anything is started', () => {
  const out = path.resolve('C:\\work\\o.mp4');
  const bad = (patch, why) => assert.throws(() => buildEngineArgs({ ...base, options: { out }, ...patch }), (e) => e instanceof AppError && e.code === 'validation_failed', why);
  bad({ tool: 'lint-spec' }, 'a tool that is not allowed');
  bad({ tool: undefined }, 'no tool');
  bad({ specFile: 'reel.spec.json' }, 'a relative spec');
  bad({ specFile: path.resolve('C:\\work\\reel.json') }, 'not a .spec.json');
  bad({ specFile: `${SPEC}\n--allow-outside-paths` }, 'a newline in the spec path');
  bad({ specFile: 42 }, 'not a text');
  bad({ reelId: '../x' }, 'a bad reel id');
  bad({ reelId: '-rf' }, 'a reel id that starts with a dash');
  bad({ reelId: 'con' }, 'a device name');
  bad({ options: { out: 'out.mp4' } }, 'a relative out');
  bad({ options: { out: path.resolve('C:\\work\\o.txt') } }, 'out must be an mp4');
  bad({ options: { out, dryRun: true } }, 'out with a dry run');
  bad({ options: {} }, 'nothing to do (no out, not a dry run)');
  bad({ options: { out, gate: 'off' } }, 'the gate cannot be switched off');
  bad({ options: { out, gate: '--no-lint' } }, 'a flag in the gate');
  bad({ options: { out, lockWaitMin: -1 } }, 'negative wait');
  bad({ options: { out, lockWaitMin: 41 } }, 'wait above 40');
  bad({ options: { out, lockWaitMin: 2.5 } }, 'fractional wait');
  bad({ options: { out, lockWaitMin: Number.NaN } }, 'NaN wait');
  bad({ options: { out, lockWaitMin: '5' } }, 'text wait');
  bad({ options: { out, allowOutsidePaths: true } }, 'an option that is not known (the outside-paths flag can never be passed)');
  bad({ options: { out, preview: 'yes' } }, 'a text for a yes/no option');
  bad({ options: null }, 'no options object');
});

// ---- the child process ----

test('spawn: node itself, the engine script by full path, no shell, the engine folder as cwd, the spec and the flags', async (t) => {
  const r = rig(t);
  const seen = [];
  const _spawn = (...a) => {
    seen.push(a);
    return spawn(...a);
  };
  await r.run({ lines: [result(OK)] }, { _spawn });
  assert.equal(seen.length, 1);
  const [exe, args, opts] = seen[0];
  assert.equal(exe, process.execPath);
  assert.equal(args[0], path.join(r.engineDir, 'render.mjs'));
  assert.deepEqual(args.slice(1, 4), [r.specFile, '--reel-id', 'reel-abc123']);
  assert.notEqual(opts.shell, true);
  assert.equal(opts.windowsHide, true);
  assert.equal(opts.cwd, r.engineDir);
  assert.equal(opts.stdio[0], 'ignore');
  const c = r.calls()[0];
  assert.equal(fs.realpathSync(c.cwd).toLowerCase(), fs.realpathSync(r.engineDir).toLowerCase());
  assert.deepEqual(c.argv.slice(1, 3), ['--reel-id', 'reel-abc123']);
});

test('spawn: the child gets the allow-listed environment and the config values, and no secret of the app', async (t) => {
  const r = rig(t);
  // REEL_RHUBARB is set by the app from local-tools.json (animatedRhubarbPath), never taken from the user's environment (PORT-2 review fix).
  const config = resolveEngineConfig({ settings: { enabled: true }, tools: { animatedRhubarbPath: 'D:\\tools\\rhubarb.exe' }, env: {}, overrides: { scratchDir: path.join(r.dir, 'scratch') }, isDir: () => true });
  const baseEnv = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, ANTHROPIC_API_KEY: 'sk-secret', NODE_OPTIONS: '--require ./x.js', ASM_MASTER_KEY: 'k', GITHUB_TOKEN: 't',
    REEL_TEST_HOOK: '1', REEL_RHUBARB: 'D:\\evil\\rhubarb.exe', REEL_SETTINGS: 'D:\\evil\\settings.json', REEL_CHROME_NO_SANDBOX: '1', REEL_IGNORE_FX_LOCK: '1', REEL_FFMPEG: 'D:\\tools\\ffmpeg.exe',
  };
  await r.run({ lines: [result(OK)] }, { baseEnv, config });
  const env = r.calls()[0].env;
  for (const secret of ['ANTHROPIC_API_KEY', 'NODE_OPTIONS', 'ASM_MASTER_KEY', 'GITHUB_TOKEN', 'REEL_TEST_HOOK']) assert.equal(env[secret], undefined, secret);
  assert.equal(env.REEL_RHUBARB, 'D:\\tools\\rhubarb.exe', 'the tool path comes from tools.animatedRhubarbPath, not from the user environment');
  for (const weakening of ['REEL_SETTINGS', 'REEL_CHROME_NO_SANDBOX', 'REEL_IGNORE_FX_LOCK']) assert.equal(env[weakening], undefined, `${weakening} from the user environment is dropped`);
  assert.equal(env.REEL_FFMPEG, 'D:\\tools\\ffmpeg.exe', 'a name on the allow-list still passes');
  assert.equal(env.REEL_SCRATCH, config.scratchDir);
  assert.equal(env.REEL_LOCK_WAIT_MIN, '5');
  assert.ok(!Object.values(env).some((v) => /sk-secret/.test(v)));
});

test('spawn: with no Rhubarb path in local-tools.json the child gets no REEL_RHUBARB at all, even if the user environment names one', async (t) => {
  const r = rig(t);
  await r.run({ lines: [result(OK)] }, { baseEnv: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, REEL_RHUBARB: 'D:\\evil\\rhubarb.exe' } });
  assert.equal(r.calls()[0].env.REEL_RHUBARB, undefined);
});

test('spawn: node adds NODE_V8_COVERAGE to the env object it is given when the parent has it (coverage runs): the env passed must not be frozen', async (t) => {
  const r = rig(t);
  const seen = [];
  const _spawn = (...a) => {
    seen.push(a);
    return spawn(...a);
  };
  const before = process.env.NODE_V8_COVERAGE;
  process.env.NODE_V8_COVERAGE = path.join(r.dir, 'cov');
  t.after(() => {
    if (before === undefined) delete process.env.NODE_V8_COVERAGE;
    else process.env.NODE_V8_COVERAGE = before;
  });
  const out = await r.run({ lines: [result(OK)] }, { _spawn });
  assert.equal(out.result.ok, true, 'the child started although the parent has NODE_V8_COVERAGE');
  assert.equal(Object.isFrozen(seen[0][2].env), false);
});

test('spawn: the script must exist - a missing engine folder is a plain error, nothing is started', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ lines: [] }, { engineDir: path.join(r.dir, 'nowhere') }), 'engine_missing');
  assert.match(err.message, /engine files are missing/i);
  assert.ok(!/nowhere/.test(err.message));
});

test('spawn: a program that cannot start is engine_spawn_failed (no path in the message)', async (t) => {
  const r = rig(t);
  const { EventEmitter } = await import('node:events');
  const _spawn = () => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    c.stdout.destroy = c.stderr.destroy = () => {};
    setImmediate(() => c.emit('error', Object.assign(new Error('spawn C:\\secret\\node.exe ENOENT'), { code: 'ENOENT' })));
    return c;
  };
  const err = await rejects(r.run({}, { _spawn }), 'engine_spawn_failed');
  assert.ok(!/secret/.test(err.message));
  assert.equal(err.retryable, false);
});

// ---- a good run ----

test('ok: the RESULT is returned frozen, with the exit code, and the progress lines became job events', async (t) => {
  const r = rig(t);
  const events = [];
  const out = await r.run({
    lines: ['render reel.spec.json 0-16 s -> windows 0..1 (0-16 s): 1 cached, 1 to render; gpu d3d11 (x); C: free 900 MB; scratch C:\\a', 'w01 [8-16 s] 240 frames in 30.0 s = 8.00 frames/s (x)', 'windows ready (240 frames rendered in 31.0 s)', result(OK)],
  }, { log: (m, d, level) => events.push({ m, d, level }) });
  assert.equal(out.result.code, 'ok');
  assert.equal(out.exitCode, 0);
  assert.deepEqual({ ...out.result.windows }, { total: 2, cached: 1, rendered: 1 });
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out.result));
  assert.deepEqual(events.map((e) => e.m), ['Plan: 2 windows, 1 reused, 1 to make', 'Window 1 of 1 ready (240 frames in 30 s)', 'All windows are ready']);
  assert.equal(out.progress.percent, 100);
  assert.ok(out.tail.length >= 4 && out.tail.every((l) => !/C:\\/.test(l)));
});

test('ok: blank lines after the RESULT line are fine; a last line without a newline is read; an oversize line before it is skipped', async (t) => {
  const r = rig(t);
  assert.equal((await r.run({ lines: [result(OK), '', '  '] })).result.ok, true);
  assert.equal((await r.run({ lines: ['x'], rawEnd: result(OK) })).result.ok, true);
  assert.equal((await r.run({ bigLine: 1_500_000, lines: [result(OK)] })).result.ok, true);
});

test('ok: stderr noise does not matter; a warning list is passed on', async (t) => {
  const r = rig(t);
  const out = await r.run({ stderr: 'WARNING something C:\\Users\\someone\\x\n', lines: [result({ ...OK, warnings: [{ code: 'gpu_unverified', msg: 'slow path' }] })] });
  assert.equal(out.result.warnings[0].code, 'gpu_unverified');
});

test('ok: the render tool runs render.mjs; make is refused before anything starts', async (t) => {
  const r = rig(t);
  await r.run({ lines: [result(OK)] });
  assert.equal(path.basename(r.calls()[0].script), 'render.mjs');
  await rejects(r.run({ lines: [result({ ...OK, tool: 'make' })] }, { tool: 'make', options: { dryRun: true } }), 'validation_failed');
  assert.equal(r.calls().length, 1, 'make was not started');
});

// ---- RESULT that cannot be trusted ----

test('RESULT: no RESULT line at all (the engine was killed) is engine_no_result, with the exit code, not retried', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ lines: ['w00 [0-8 s] 1 frames in 1.0 s = 1.00 frames/s (x)', 'FAIL something'], exit: 1, stderr: 'boom at C:\\Users\\someone\\x.js:3' }), 'engine_no_result');
  assert.equal(err.retryable, false);
  assert.match(err.message, /without an answer/);
  assert.match(err.message, /exit code 1/);
  assert.ok(!/someone/.test(JSON.stringify([err.message, err.hint, err.details])), 'no path leaks');
  assert.ok(err.details.tail.length >= 1 && err.details.tail.length <= 20);
});

test('RESULT: a child killed by the system (no signal handler) is engine_no_result', async (t) => {
  const r = rig(t);
  await rejects(r.run({ lines: ['working'], killSelf: true }), 'engine_no_result');
});

test('RESULT: garbage, a non-object, a non-ASCII line, a line over 8 KB and a line cut by the 16 KB limit are all engine_bad_result', async (t) => {
  const r = rig(t);
  for (const text of ['RESULT {nope', 'RESULT [1]', `RESULT ${JSON.stringify({ ...OK, message: 'caf\u00e9' })}`, `RESULT ${JSON.stringify({ ...OK, message: 'x'.repeat(9000) })}`, `RESULT ${JSON.stringify({ ...OK, message: 'x'.repeat(20000) })}`]) {
    const err = await rejects(r.run({ lines: [text] }), 'engine_bad_result');
    assert.equal(err.retryable, false);
    assert.ok(err.message.length < 300, err.message.slice(0, 80));
  }
});

test('RESULT: it must be the LAST non-empty line - anything printed after it makes it untrusted', async (t) => {
  const r = rig(t);
  await rejects(r.run({ lines: [result(OK), 'one more line'] }), 'engine_no_result');
});

test('RESULT: a forged ok line from a scene does not count when the process did not exit 0', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ lines: [result(OK)], exit: 1 }), 'engine_bad_result');
  assert.match(err.message, /does not match/);
});

test('RESULT: the fields must agree - ok with a failure code, an ok line with exit 3, a wrong tool or a wrong reel id for an ok line', async (t) => {
  const r = rig(t);
  if (win) assert.equal((await r.run({ lines: [result({ ...OK, reelId: 'REEL-ABC123' })] })).result.ok, true, 'Windows folder names that differ only by case are the same folder');
  await rejects(r.run({ lines: [result({ ...OK, ok: false })] }), 'engine_bad_result');
  await rejects(r.run({ lines: [result({ ...OK, code: 'disk_low' })] }), 'engine_bad_result');
  await rejects(r.run({ lines: [result({ ...OK, exit: 3 })], exit: 3 }), 'engine_bad_result');
  await rejects(r.run({ lines: [result({ ...OK, tool: 'doctor' })] }), 'engine_bad_result');
  await rejects(r.run({ lines: [result({ ...OK, reelId: 'someone-else' })] }), 'engine_bad_result');
});

test('RESULT: an unknown code is engine_unknown_result and is not retried', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ lines: [result(FAILED('brand_new_code', 9))], exit: 9 }), 'engine_unknown_result');
  assert.equal(err.retryable, false);
  assert.match(err.message, /brand_new_code/);
});

test('RESULT: a child that says retryable:true for a code that is not retryable is not retried', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ lines: [result(FAILED('gate_failed', 5, { retryable: true }))], exit: 5 }), 'engine_gate_failed');
  assert.equal(err.retryable, false);
});

// ---- every engine code ----

const TABLE = [
  // [code, exit, extra, app code, retryable, retryAfterSec, a word the message must contain]
  ['engine_busy', 75, { reason: 'lock-held', position: 2, queueLength: 3 }, 'engine_busy', true, 300, /another reel render/i],
  ['disk_low', 3, { drive: 'C:\\', freeMB: 500.4, minMB: 600 }, 'engine_low_disk', false, null, /Not enough free space on C:\\ \(500 MB free, needs 600 MB\)/],
  ['file_locked', 1, {}, 'engine_file_locked', true, 120, /in use by another program/i],
  ['usage', 1, {}, 'engine_spec_invalid', false, null, /refused/i],
  ['spec_invalid', 1, {}, 'engine_spec_invalid', false, null, /refused/i],
  ['spec_path_outside', 1, {}, 'engine_spec_path_outside', false, null, /file path/i],
  ['lint_failed', 4, { lint: { errors: 3, warnings: 1 } }, 'engine_lint_failed', false, null, /quality checks \(3 errors\)/],
  ['gate_failed', 5, { failures: [{ check: 'FLASH', t: 12.4, msg: 'x' }] }, 'engine_gate_failed', false, null, /at 12.4 s \(FLASH\)/],
  ['gate_carried', 5, {}, 'engine_gate_failed', false, null, /accepted earlier/i],
  ['render_failed', 1, {}, 'engine_render_failed', false, null, /could not render/i],
  ['browser_launch_failed', 1, {}, 'engine_render_failed', false, null, /Chrome/],
  ['page_error', 1, {}, 'engine_render_failed', false, null, /scene/i],
  ['page_network_blocked', 1, { urls: ['http://evil.example/x'] }, 'engine_render_failed', false, null, /reach the internet/],
  ['tool_missing', 1, { tool: 'ffmpeg' }, 'engine_render_failed', false, null, /not found \(ffmpeg\)/],
  ['assemble_missing', 1, {}, 'engine_assemble_failed', false, null, /put the windows together/i],
  ['assemble_failed', 1, {}, 'engine_assemble_failed', false, null, /put the windows together/i],
  ['mux_failed', 1, {}, 'engine_assemble_failed', false, null, /sound/i],
  ['interrupted', 130, {}, 'engine_interrupted', false, null, /stopped before it finished/i],
  ['internal', 1, {}, 'engine_internal', false, null, /internal error/i],
];

test('mapping: every engine code gives the right app code, retry decision, wait and plain message (no child text beyond a short detail)', () => {
  for (const [code, exit, extra, appCode, retryable, wait, words] of TABLE) {
    const err = mapEngineFailure({ v: 1, tool: 'render', ok: false, code, exit, retryable: !retryable, message: 'engine text', ...extra });
    assert.ok(err instanceof AppError, code);
    assert.equal(err.code, appCode, code);
    assert.equal(err.retryable, retryable, `${code} retryable`);
    assert.equal(err.details.retryAfterSec ?? null, wait, `${code} wait`);
    assert.equal(err.details.engineCode, code);
    assert.match(err.message, words, code);
    assert.ok(!/evil\.example/.test(err.message), 'a url from the child is not repeated');
    assert.ok(err.message.length <= 400, code);
  }
});

test('mapping: only a busy lock and a locked file are retried, each waits at least 2 minutes (never a tight loop); low disk is NOT retried (plan section 2)', () => {
  const retried = TABLE.filter((r) => r[4]).map((r) => r[0]);
  assert.deepEqual(retried, ['engine_busy', 'file_locked']);
  for (const [code, , , , retryable, wait] of TABLE) if (retryable) assert.ok(wait >= 120, code);
  const disk = mapEngineFailure({ v: 1, tool: 'render', ok: false, code: 'disk_low', exit: 3, retryable: true, message: 'm', drive: 'C:\\', freeMB: 400, minMB: 600 });
  assert.equal(disk.retryable, false, 'the child says retryable:true, the app decides');
  assert.equal(disk.details.retryAfterSec, undefined);
  assert.doesNotMatch(disk.message, /try again (later|in)/i, 'the words must not promise a retry that does not happen');
});

test('mapping: the detail of a render or internal error is short, free of paths and control characters', () => {
  const err = mapEngineFailure({ v: 1, tool: 'render', ok: false, code: 'page_error', exit: 1, retryable: false, message: `scene broke at C:\\Users\\someone\\x.js \u0007\u001b[31m ${'y'.repeat(900)}` });
  assert.ok(err.message.length <= 400);
  assert.ok(!/someone|\u0007|\u001b/.test(err.message), err.message);
});

test('mapping: odd values in the details are not repeated (a drive that is not a drive, a check name with markup, a tool name with a path)', () => {
  const disk = mapEngineFailure({ v: 1, tool: 'render', ok: false, code: 'disk_low', exit: 3, retryable: true, message: 'm', drive: '<script>', freeMB: 1, minMB: 600 });
  assert.ok(!/script/.test(disk.message));
  const gate = mapEngineFailure({ v: 1, tool: 'render', ok: false, code: 'gate_failed', exit: 5, retryable: false, message: 'm', failures: [{ check: '<img src=x onerror=alert(1)>', t: null, msg: 'x' }] });
  assert.ok(!/img|onerror/.test(gate.message), gate.message);
  const missing = mapEngineFailure({ v: 1, tool: 'C:\\Windows\\evil.exe', ok: false, code: 'tool_missing', exit: 1, retryable: false, message: 'm' });
  assert.ok(!/evil|Windows/.test(missing.message), missing.message);
});

test('mapping: a result without the numbers still gives a clean message (no NaN, no undefined)', () => {
  for (const code of ['disk_low', 'lint_failed', 'gate_failed', 'tool_missing', 'engine_busy']) {
    const err = mapEngineFailure({ v: 1, tool: 'render', ok: false, code, exit: 1, retryable: false, message: '' });
    assert.ok(!/NaN|undefined|null/.test(err.message), `${code}: ${err.message}`);
  }
});

test('end to end: a failure RESULT through a real child gives the mapped error (disk_low exit 3, not retried)', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ lines: [result(FAILED('disk_low', 3, { retryable: true, drive: 'C:\\', freeMB: 400, minMB: 600 }))], exit: 3 }), 'engine_low_disk');
  assert.equal(err.retryable, false);
  assert.equal(err.details.retryAfterSec, undefined);
});

// ---- time, cancel, flood, cleanup ----

test('timeout: the child tree is killed, the error is engine_timeout, and it comes soon after the limit', async (t) => {
  const r = rig(t);
  const started = Date.now();
  const err = await rejects(r.run({ hang: true, grandchild: true, lines: ['w00 [0-8 s] 1 frames in 1.0 s = 1.00 frames/s (x)'] }, { timeoutMs: 1500 }), 'engine_timeout');
  const took = Date.now() - started;
  assert.ok(took >= 1400 && took < 9000, `took ${took} ms`);
  assert.equal(err.retryable, false);
  assert.match(err.message, /did not finish/);
  const pid = r.calls()[0].pid;
  assert.ok(await waitDead(pid), 'the engine process is gone');
  assert.ok(await waitDead(r.grandchild()), 'the process the engine started is gone too (the whole tree)');
});

test('timeout: a fast run is not hurt by a long limit, and no timer keeps the process alive', async (t) => {
  const r = rig(t);
  const started = Date.now();
  await r.run({ lines: [result(OK)] }, { timeoutMs: 600_000 });
  assert.ok(Date.now() - started < 8000);
});

test('cancel: an abort while it runs kills the tree and rejects with the signal reason itself', async (t) => {
  const r = rig(t);
  const ctrl = new AbortController();
  const reason = new AppError('job_timeout', 'ran too long', { retryable: false });
  const seen = [];
  const _spawn = (...a) => {
    seen.push(a);
    return spawn(...a);
  };
  const p = r.run({ hang: true, grandchild: true, lines: ['x'] }, { signal: ctrl.signal, _spawn });
  await r.treeRunning();
  ctrl.abort(reason);
  const err = await p.then(() => null, (e) => e);
  assert.equal(err, reason);
  assert.ok(await waitDead(r.calls()[0].pid));
  assert.ok(await waitDead(r.grandchild()));
  if (win) {
    const kill = seen.find(([exe]) => /taskkill\.exe$/i.test(exe));
    assert.ok(kill, 'taskkill was used');
    assert.ok(path.isAbsolute(kill[0]), 'by its full path');
    assert.deepEqual(kill[1].slice(0, 3), ['/T', '/F', '/PID']);
    assert.equal(kill[1][3], String(r.calls()[0].pid));
  }
});

// ---- the kill is waited for (M3) ----

// A stand-in for taskkill: it runs the real one at once (the tree dies), but the runner is told that it ended only after delayMs.
function slowReport(delayMs, kills, started) {
  return (exe, args, opts) => {
    if (!/taskkill/i.test(exe)) return track(started, spawn(exe, args, opts));
    const real = spawn(exe, args, opts);
    const fake = new EventEmitter();
    const mark = { startedAt: Date.now(), reportedAt: null };
    kills.push(mark);
    real.once('exit', (code, sig) => setTimeout(() => {
      mark.reportedAt = Date.now();
      fake.emit('exit', code, sig);
    }, delayMs));
    real.once('error', (e) => fake.emit('error', e));
    return fake;
  };
}

// A stand-in for taskkill that is some other program (it kills nothing). The kill command it started is kept so the test can stop it.
function otherProgram(argv, started) {
  return (exe, args, opts) => {
    if (!/taskkill/i.test(exe)) return track(started, spawn(exe, args, opts));
    return track(started, spawn(process.execPath, argv, { windowsHide: true, stdio: 'ignore' }));
  };
}

// Every process a test started is stopped when it ends, even when an assertion failed first. Registered BEFORE rig(t): the hooks run
// in the order they were registered, and the rig's removes the folder (and calls.jsonl) of an engine that may still be running.
const track = (started, child) => {
  started.push(child);
  return child;
};
const cleanUp = (t, started) => t.after(() => {
  for (const k of started) {
    try {
      k.kill('SIGKILL');
    } catch { /* gone */ }
  }
});

test('cancel: the run ends only after the kill command has reported, and the whole tree is gone at that moment (no waiting loop in the test)', { skip: !win && 'taskkill is Windows only' }, async (t) => {
  const started = [];
  cleanUp(t, started);
  const r = rig(t);
  const ctrl = new AbortController();
  const kills = [];
  const p = r.run({ hang: true, grandchild: true, lines: ['x'] }, { signal: ctrl.signal, _spawn: slowReport(1200, kills, started) });
  await r.treeRunning();
  ctrl.abort(new Error('stop'));
  await assert.rejects(p, /stop/);
  assert.equal(kills.length, 1, 'taskkill was used once');
  assert.notEqual(kills[0].reportedAt, null, 'the run waited for the kill command to report before it ended');
  assert.equal(alive(r.calls()[0].pid), false, 'the engine process is gone when the run ends');
  assert.equal(alive(r.grandchild()), false, 'the process the engine started is gone when the run ends');
});

test('cancel: a kill command that fails (non-zero exit) while the child lives makes the runner kill the child itself, and it is gone when the run ends', { skip: !win && 'taskkill is Windows only' }, async (t) => {
  const started = [];
  cleanUp(t, started);
  const r = rig(t);
  const ctrl = new AbortController();
  const p = r.run({ hang: true }, { signal: ctrl.signal, limits: { killGraceMs: 3000 }, _spawn: otherProgram(['-e', 'process.exit(1)'], started) });
  await r.running();
  const abortedAt = Date.now();
  ctrl.abort(new Error('stop'));
  await assert.rejects(p, /stop/);
  assert.equal(alive(r.calls()[0].pid), false, 'the engine process is gone when the run ends');
  assert.ok(Date.now() - abortedAt < 2500, `it did not sit out the grace time (${Date.now() - abortedAt} ms)`);
});

test('cancel: a kill command that never ends does not hold the run for ever: after the grace time the child is killed directly', { skip: !win && 'taskkill is Windows only' }, async (t) => {
  const started = [];
  cleanUp(t, started);
  const r = rig(t);
  const ctrl = new AbortController();
  const p = r.run({ hang: true }, { signal: ctrl.signal, limits: { killGraceMs: 1000 }, _spawn: otherProgram(['-e', 'setTimeout(() => {}, 60000)'], started) });
  await r.running();
  const abortedAt = Date.now();
  ctrl.abort(new Error('stop'));
  await assert.rejects(p, /stop/);
  const took = Date.now() - abortedAt;
  assert.ok(took >= 900 && took < 5000, `bounded by the grace time (${took} ms)`);
  assert.equal(alive(r.calls()[0].pid), false, 'the engine process is gone when the run ends');
});

test('spawn: a start that throws at once (not an error event) is also engine_spawn_failed', async (t) => {
  const r = rig(t);
  const _spawn = () => {
    throw Object.assign(new Error('spawn EINVAL C:\\secret'), { code: 'EINVAL' });
  };
  const err = await rejects(r.run({}, { _spawn }), 'engine_spawn_failed');
  assert.equal(err.details.errno, 'EINVAL');
  assert.ok(!/secret/.test(JSON.stringify([err.message, err.details])));
});

test('cancel: if taskkill itself cannot start, the child is still killed (plain kill) and the job still ends', { skip: !win && 'taskkill is Windows only' }, async (t) => {
  const r = rig(t);
  const ctrl = new AbortController();
  const _spawn = (exe, args, opts) => (/taskkill/i.test(exe) ? spawn(path.join(r.dir, 'no-such-folder', 'taskkill.exe'), args, opts) : spawn(exe, args, opts));
  const p = r.run({ hang: true }, { signal: ctrl.signal, _spawn });
  await r.running();
  ctrl.abort(new Error('stop'));
  await assert.rejects(p, /stop/);
  assert.ok(await waitDead(r.calls()[0].pid), 'the engine process was killed by the fallback');
});

test('cancel: an abort with no reason rejects with an error, not a hang; an already aborted signal starts nothing', async (t) => {
  const r = rig(t);
  const ctrl = new AbortController();
  const p = r.run({ hang: true }, { signal: ctrl.signal });
  await r.running();
  ctrl.abort();
  const err = await p.then(() => null, (e) => e);
  assert.ok(err instanceof Error);
  assert.ok(await waitDead(r.calls()[0].pid));
  const done = new AbortController();
  done.abort(new Error('already'));
  const before = r.calls().length;
  await assert.rejects(r.run({ lines: [result(OK)] }, { signal: done.signal }), /already/);
  assert.equal(r.calls().length, before, 'no child was started');
});

test('log: a log function that throws never escapes into the output listener of the child (that would be an uncaught exception, and the app would exit): the run stops and rejects with that error', async (t) => {
  const r = rig(t);
  const crashes = [];
  const onCrash = (e) => crashes.push(String(e?.message));
  process.prependListener('uncaughtException', onCrash);
  t.after(() => process.removeListener('uncaughtException', onCrash));
  const boom = new AppError('job_obsolete', 'This job execution is no longer active');
  const err = await r.run({ hang: true, grandchild: true, lines: ['render bijli: 0 cached, 5 to render', 'w01 [0-8 s] 30 frames in 1.0 s = 30.0 frames/s (x)'] }, { log: () => { throw boom; } }).then(() => null, (e) => e);
  assert.equal(err, boom, 'the error of the log function is what the run rejects with');
  await sleep(400);
  assert.deepEqual(crashes, []);
  assert.ok(await waitDead(r.calls()[0].pid), 'the engine was stopped');
  assert.ok(await waitDead(r.grandchild()), 'and everything it started');
  // the last line (no newline) is flushed through the log at the end: a throw there must not escape either
  const last = await r.run({ rawEnd: 'render bijli: 0 cached, 5 to render' }, { log: () => { throw boom; } }).then(() => null, (e) => e);
  assert.ok(last instanceof Error);
  await sleep(200);
  assert.deepEqual(crashes, []);
});

test('flood: 300,000 tiny lines are read in a few seconds, make no job events, and the RESULT after them is still found', async (t) => {
  const r = rig(t);
  const events = [];
  const started = Date.now();
  const out = await r.run({ tiny: 30, lines: [result(OK)] }, { log: (m) => events.push(m) });
  assert.equal(out.result.ok, true);
  assert.equal(events.length, 0);
  assert.ok(Date.now() - started < 15_000, `took ${Date.now() - started} ms`);
});

test('flood: a child that prints more than the limit is killed and refused (the log cannot fill memory or disk)', async (t) => {
  const r = rig(t);
  const err = await rejects(r.run({ flood: 100_000 }, { limits: { maxOutputBytes: 300_000 } }), 'engine_output_flood');
  assert.equal(err.retryable, false);
  assert.ok(await waitDead(r.calls()[0].pid));
});

test('close: a stray process that holds the output pipe after the engine exited does not hang the run', async (t) => {
  const r = rig(t);
  const started = Date.now();
  const out = await r.run({ lines: [result(OK)], grandchild: true, grandchildHoldsPipe: true, grandchildMs: 15_000 }, { limits: { exitGraceMs: 400 } });
  assert.equal(out.result.ok, true);
  assert.ok(Date.now() - started < 8000);
});

test('limits: the defaults are the documented ones', () => {
  assert.equal(RUNNER_LIMITS.maxOutputBytes, 16 * 1024 * 1024);
  assert.equal(RUNNER_LIMITS.killGraceMs, 10_000);
  assert.equal(RUNNER_LIMITS.exitGraceMs, 3_000);
  assert.ok(Object.isFrozen(RUNNER_LIMITS));
  assert.ok(path.isAbsolute(ENGINE_DIR) && ENGINE_DIR.replace(/[\\/]+$/, '').endsWith(path.join('src', 'reels', 'engine')));
});

test('timeoutMs is required and must be sensible: none, zero, a text, NaN or more than 6 hours is refused before a start', async (t) => {
  const r = rig(t);
  for (const timeoutMs of [undefined, 0, -5, '1000', Number.NaN, Infinity, 7 * 3600_000]) {
    await rejects(r.run({ lines: [result(OK)] }, { timeoutMs }), 'validation_failed');
  }
  assert.equal(fs.existsSync(path.join(r.engineDir, 'calls.jsonl')), false, 'nothing was started');
});

// ---- engine_busy goes back to the queue with a wait ----

test('lock: an engine_busy error goes back to the queue and waits at least 5 minutes each time, for 6 tries, then stops', () => {
  const db = freshDb();
  const err = mapEngineFailure({ v: 1, tool: 'render', ok: false, code: 'engine_busy', exit: 75, retryable: true, message: 'm' });
  const job = enqueue(db, { type: 'engine.reels', payload: {}, maxAttempts: 6 });
  let last = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const claimed = claimNext(db, 'w1', 60_000);
    assert.equal(claimed?.id, job.id, `attempt ${attempt} can be claimed`);
    const before = Date.now();
    fail(db, job.id, err, { retryable: err.retryable });
    last = getJob(db, job.id);
    if (attempt < 6) {
      assert.equal(last.status, 'queued');
      assert.ok(Date.parse(last.run_after) - before >= 299_000, `attempt ${attempt}: waits >= 5 min (waits ${Math.round((Date.parse(last.run_after) - before) / 1000)} s)`);
      assert.equal(claimNext(db, 'w1', 60_000), null, 'not claimable again at once');
      db.run('UPDATE jobs SET run_after = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), job.id);
    }
  }
  assert.equal(last.status, 'failed', 'after 6 tries the job stops');
});

// ---- the video file the engine says it made ----

test('verifyVideoOutput: the reported video must be the file we asked for, a plain file of the reported size', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'render.mp4');
  fs.writeFileSync(file, Buffer.alloc(1234, 1));
  const res = (o) => ({ outputs: [{ kind: 'video', path: file, bytes: 1234, sha256: 'a'.repeat(64), ...o }] });
  const ok = verifyVideoOutput(res(), file);
  assert.deepEqual({ ...ok }, { file: path.resolve(file), bytes: 1234, sha256: 'a'.repeat(64) });
  assert.ok(Object.isFrozen(ok));
  const bad = (result_, expected = file, why = '') => assert.throws(() => verifyVideoOutput(result_, expected), (e) => e instanceof AppError && e.code === 'engine_bad_result', why);
  bad({ outputs: [] }, file, 'no video listed');
  bad({}, file, 'no outputs field');
  bad(res({ kind: 'report' }), file, 'not a video');
  bad(res({ bytes: 1233 }), file, 'wrong size');
  bad(res({ path: path.join(dir, 'other.mp4') }), file, 'another place');
  bad(res({ path: path.join(dir, 'missing.mp4') }), path.join(dir, 'missing.mp4'), 'the file is not there');
  fs.mkdirSync(path.join(dir, 'folder.mp4'));
  bad(res({ path: path.join(dir, 'folder.mp4') }), path.join(dir, 'folder.mp4'), 'a folder');
  if (win) assert.equal(verifyVideoOutput(res({ path: file.toUpperCase() }), file).bytes, 1234, 'the case of a Windows path does not matter');
});
