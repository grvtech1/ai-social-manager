// result.test.mjs - F5: the machine-readable RESULT line. Every tool ends with `RESULT {json}` as its LAST non-empty stdout line, in every path
// (ok, bad spec, lint failure, busy lock, missing windows, a throw, a library that exits by itself). Real child processes, stdout read through a pipe.
// No browser: the render paths used here stop before Chrome (dry-run, a lock that cannot be taken).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CODES, parseResult, formatResult, exitFor, fileOutput, parseMuxOutput, specWarnings } from '../../src/reels/engine/lib/result.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), RUNNER = path.join(HERE, '..', '..', 'src', 'reels', 'engine'), FIX = path.join(HERE, 'fixtures');
const DEMO = path.join(FIX, 'demo.spec.json');
const tmp = (p = 'result-') => makeTmp(test, p);

/** a private lock / queue / fx lock / speed file / gpu verdict so these tests never touch the shared ones */
function arena() {
  const d = tmp();
  const env = { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_SPEED_FILE: path.join(d, 'speed.json'),
    REEL_GPU_VERDICT_FILE: path.join(d, 'gpu.json'), REEL_LOCK_POLL_MS: '60',
    REEL_LOCK_WAIT_MIN: '0.1' };                                   // safety net: a tool that ignores --lock-wait gives up after 6 s instead of waiting the default 40 min
  delete env.REEL_IGNORE_FX_LOCK;
  return { d, env, scratch: path.join(d, 'scratch') };
}

/** run a script of the runner with stdout/stderr on pipes; `slow` = the parent stops reading for that long (a full pipe must not lose the last line) */
function run(script, args, env, { slow = 0, cwd = RUNNER } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    if (slow) { p.stdout.pause(); setTimeout(() => p.stdout.resume(), slow); }
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err, last: out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? '' }));
  });
}
const tool = (name) => path.join(RUNNER, name);
/** the RESULT of a run, read WITHOUT lib/result.mjs: the last non-empty line must be `RESULT ` + JSON */
function result(r) {
  assert.ok(r.last.startsWith('RESULT '), `last stdout line is not a RESULT line (exit ${r.code}): ${r.last.slice(0, 120)}`);
  return JSON.parse(r.last.slice(7));
}

/** a writable copy of the fixture folder; `edit(raw)` changes the spec */
function copyFixture(edit = null, dirName = 'fx') {
  const d = path.join(tmp(), dirName);
  fs.cpSync(FIX, d, { recursive: true });
  const file = path.join(d, 'demo.spec.json');
  if (edit) { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); edit(raw); fs.writeFileSync(file, JSON.stringify(raw)); }
  return file;
}
const BAD = (raw) => { raw.beats[0].scene = 'nope'; };               // lint error: unknown scene

test('lint on a bad fixture -> last line RESULT lint_failed exit 1', async () => {
  const r = await run(tool('lint-spec.mjs'), [copyFixture(BAD), '--no-scan'], arena().env);
  const R = result(r);
  assert.equal(r.code, 1);
  assert.deepEqual([R.v, R.tool, R.ok, R.code, R.exit, R.retryable], [1, 'lint-spec', false, 'lint_failed', 1, false]);
  assert.ok(R.lint.errors >= 1);
});

test('lint on a good fixture -> RESULT ok exit 0; --json keeps its JSON line before the RESULT', async () => {
  const r = await run(tool('lint-spec.mjs'), [DEMO, '--no-scan', '--json'], arena().env);
  const R = result(r);
  assert.equal(r.code, 0); assert.equal(R.code, 'ok'); assert.equal(R.ok, true);
  assert.ok(JSON.parse(r.out.split(/\r?\n/)[0]).errors, 'the --json line is still the first line');
});

test('missing spec -> spec_invalid exit 2 (lint), exit 1 (render, assemble); make without a spec -> usage exit 2', async () => {
  const a = arena(), nope = path.join(a.d, 'nope.spec.json');
  for (const [script, args, exit] of [['lint-spec.mjs', [nope], 2], ['render.mjs', [nope, '--dry-run'], 1], ['assemble.mjs', [nope, '--out', path.join(a.d, 'x.mp4')], 1], ['make.mjs', [nope], 2]]) {
    const r = await run(tool(script), args, a.env), R = result(r);
    assert.equal(r.code, exit, script); assert.equal(R.code, 'spec_invalid', script); assert.equal(R.exit, exit); assert.equal(R.ok, false);
  }
  const u = await run(tool('make.mjs'), [], a.env);
  assert.equal(u.code, 2); assert.equal(result(u).code, 'usage');
});

test('render --dry-run -> ok, windows counts, gpu fields', async () => {
  const a = arena();
  const r = await run(tool('render.mjs'), [DEMO, '--dry-run', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 0);
  assert.deepEqual([R.tool, R.ok, R.code, R.exit], ['render', true, 'ok', 0]);
  assert.deepEqual(R.windows, { total: 2, cached: 0, rendered: 0 });
  assert.equal(R.gpu.requested, 'auto'); assert.match(R.gpu.used, /^(swiftshader|d3d11)$/);
  assert.equal(typeof R.gpu.verified, 'boolean'); assert.equal(typeof R.gpu.slowPath, 'boolean');
  assert.equal(typeof R.reelId, 'string'); assert.ok(R.spec.endsWith('demo.spec.json')); assert.equal(typeof R.secs, 'number');
  assert.ok(Array.isArray(R.warnings));
});

test('render on a nearly full disk (paths.mjs throws EngineError disk_low) -> RESULT disk_low, exit 3, retryable, nothing rendered', async () => {
  const a = arena();
  const r = await run(path.join(FIX, 'result', 'lowdisk.mjs'), [DEMO, '--dry-run', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 3);
  assert.deepEqual([R.tool, R.ok, R.code, R.exit, R.retryable], ['render', false, 'disk_low', 3, true]);
  assert.equal(R.freeMB, 100); assert.match(R.message, /only 100 MB free/);
});

test('render with the lock held by a live process and --lock-wait 0 -> engine_busy exit 75 retryable', async () => {
  const a = arena();
  fs.mkdirSync(a.env.REEL_LOCK); fs.writeFileSync(path.join(a.env.REEL_LOCK, 'owner.txt'), `other ${new Date().toISOString()} pid=${process.pid}`);   // this test process is alive
  const r = await run(tool('render.mjs'), [DEMO, '--windows-only', '--no-lint', '--gate', 'off', '--lock-wait', '0', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 75);
  assert.deepEqual([R.ok, R.code, R.exit, R.retryable], [false, 'engine_busy', 75, true]);
  assert.equal(R.holder.pid, process.pid); assert.equal(R.holderAlive, true); assert.equal(typeof R.lock.waitedS, 'number');
  assert.ok(fs.existsSync(a.env.REEL_LOCK), 'the live owner\'s lock is untouched');
});

test('fx lock held -> engine_busy with reason fx-lock', async () => {
  const a = arena();
  fs.writeFileSync(a.env.REEL_FX_LOCK, 'effects workflow');
  const r = await run(tool('render.mjs'), [DEMO, '--windows-only', '--no-lint', '--gate', 'off', '--lock-wait', '0', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 75); assert.equal(R.code, 'engine_busy'); assert.equal(R.reason, 'fx-lock'); assert.equal(R.fx, true);
  assert.ok(fs.existsSync(a.env.REEL_FX_LOCK), 'the effects lock is never touched');
});

test('assemble with a window missing -> assemble_missing exit 1', async () => {
  const a = arena();
  const r = await run(tool('assemble.mjs'), [DEMO, '--out', path.join(a.d, 'x.mp4'), '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 1); assert.deepEqual([R.tool, R.ok, R.code, R.exit], ['assemble', false, 'assemble_missing', 1]);
  assert.match(R.message, /missing/);
});

test('make with a lint error -> stage lint, exit 10, child present', async () => {
  const a = arena();
  const r = await run(tool('make.mjs'), [copyFixture(BAD), '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 10); assert.deepEqual([R.tool, R.ok, R.code, R.exit], ['make', false, 'lint_failed', 10]);
  assert.equal(R.stage, 'lint'); assert.equal(R.child.tool, 'lint-spec'); assert.equal(R.child.code, 'lint_failed');
  assert.ok(R.outputs.some((o) => o.kind === 'report' && o.bytes > 0), 'the report is listed');
});

test('make: a busy render lock gives engine_busy exit 75 (the child RESULT decides, not a generic 20)', async () => {
  const a = arena();
  fs.mkdirSync(a.env.REEL_LOCK); fs.writeFileSync(path.join(a.env.REEL_LOCK, 'owner.txt'), `other ${new Date().toISOString()} pid=${process.pid}`);
  const r = await run(tool('make.mjs'), [DEMO, '--lock-wait', '0', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 75); assert.deepEqual([R.code, R.exit, R.retryable, R.stage], ['engine_busy', 75, true, 'render']);
  assert.equal(R.child.code, 'engine_busy');
});

test('make --dry-run stops after the render plan: ok, windows counts, no assemble', async () => {
  const a = arena();
  const r = await run(tool('make.mjs'), [DEMO, '--dry-run', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 0); assert.deepEqual([R.ok, R.code, R.exit], [true, 'ok', 0]);
  assert.deepEqual(R.windows, { total: 2, cached: 0, rendered: 0 });
  assert.doesNotMatch(r.out, /== assemble/);
});

test('make --print-plan passes --reel-id and --allow-outside-paths (and runs nothing, creates nothing)', async () => {
  const a = arena();
  const r = await run(tool('make.mjs'), [DEMO, '--print-plan', '--reel-id', 'my-reel', '--allow-outside-paths', '--scratch', a.scratch], a.env), R = result(r);
  assert.equal(r.code, 0); assert.equal(R.ok, true);
  const cmd = (stage) => R.plan.find((p) => p.stage === stage)?.cmd ?? '';
  for (const stage of ['lint', 'render', 'assemble']) assert.match(cmd(stage), /--allow-outside-paths/, stage);
  for (const stage of ['render', 'assemble']) assert.match(cmd(stage), /--reel-id my-reel/, stage);
  assert.doesNotMatch(r.out, /^== /m, 'nothing was run');
  assert.ok(!fs.existsSync(path.join(a.scratch, 'make')), 'no output folder was created');
});

test('RESULT is last after 200 KB of earlier output under a pipe that is not read for a while', async () => {
  const r = await run(path.join(FIX, 'result', 'big.mjs'), [], process.env, { slow: 600 }), R = result(r);
  assert.ok(r.out.length > 200000); assert.equal(R.code, 'ok'); assert.equal(R.message, 'big done'); assert.equal(r.code, 0);
});

test('a Hindi title is ASCII-escaped and parses', async () => {
  const r = await run(tool('lint-spec.mjs'), [copyFixture(null, 'रील-नमस्ते'), '--no-scan'], arena().env);
  assert.match(r.last, /^[\x20-\x7e]*$/, 'the RESULT line is plain ASCII');
  assert.match(r.last, /\\u0930/);
  assert.ok(result(r).spec.includes('रील-नमस्ते'));
});

test('an injected throw -> internal exit 1; a library that exits by itself (exit 3) -> disk_low', async () => {
  const t = await run(path.join(FIX, 'result', 'throw.mjs'), [], process.env), T = result(t);
  assert.equal(t.code, 1); assert.deepEqual([T.ok, T.code, T.exit], [false, 'internal', 1]); assert.match(t.err, /FAIL/);
  const e = await run(path.join(FIX, 'result', 'exit3.mjs'), [], process.env), E = result(e);
  assert.equal(e.code, 3); assert.deepEqual([E.code, E.exit, E.retryable], ['disk_low', 3, true]);
});

test('parseResult: the object of the LAST RESULT line, null when there is none or it is broken', () => {
  assert.equal(parseResult('hello\nworld\n'), null);
  assert.deepEqual(parseResult('a\nRESULT {"ok":false}\nb\nRESULT {"ok":true,"n":2}\n'), { ok: true, n: 2 });
  assert.deepEqual(parseResult('x\r\nRESULT {"ok":true}\r\n'), { ok: true });
  assert.equal(parseResult('RESULT {broken\n'), null);
});

test('formatResult: one ASCII line, long arrays cut to fit 8 KB, the head fields kept', () => {
  const big = { v: 1, tool: 'make', ok: false, code: 'render_failed', exit: 20, retryable: false, message: 'ह'.repeat(50), outputs: Array.from({ length: 400 }, (_, i) => ({ kind: 'window', path: `C:/some/long/path/w${i}-abcdef.mp4`, bytes: i, sha256: 'a'.repeat(64) })) };
  const line = formatResult(big);
  assert.ok(line.startsWith('RESULT ') && line.endsWith('\n') && line.indexOf('\n') === line.length - 1, 'one line');
  assert.ok(line.length <= 8192 + 8, `${line.length} bytes`);
  assert.match(line, /^[\x20-\x7e\n]*$/);
  const o = JSON.parse(line.slice(7));
  assert.deepEqual([o.tool, o.code, o.exit], ['make', 'render_failed', 20]); assert.ok(o.outputs.length < 400); assert.equal(o.truncated, true);
  assert.equal(o.message, 'ह'.repeat(50));
});

test('the exit-code table of F5: every row, every tool', () => {
  const T = { ok: [0, 0, 0, 0], usage: [2, 1, 1, 2], spec_invalid: [2, 1, 1, 2], spec_path_outside: [2, 1, 1, 2], lint_failed: [1, 4, null, 10],
    render_failed: [null, 1, null, 20], browser_launch_failed: [null, 1, null, 20], page_error: [null, 1, null, 20], page_network_blocked: [null, 1, null, 20], tool_missing: [null, 1, null, 20],
    gate_failed: [null, 5, null, 21], gate_carried: [null, 5, null, 21], assemble_missing: [null, null, 1, 30], assemble_failed: [null, null, 1, 30], mux_failed: [null, null, null, 40], review_flags: [null, null, null, 50],
    disk_low: [null, 3, 3, 3], engine_busy: [75, 75, 75, 75], file_locked: [null, 1, 1, 20], interrupted: [130, 130, 130, 130], internal: [1, 1, 1, 1] };
  const retry = new Set(['disk_low', 'engine_busy', 'file_locked']);
  for (const [code, cols] of Object.entries(T)) {
    ['lint', 'render', 'assemble', 'make'].forEach((tool, i) => assert.equal(CODES[code].exit[tool] ?? null, cols[i], `${code} / ${tool}`));
    assert.equal(CODES[code].retryable, code === 'ok' ? false : retry.has(code), `${code} retryable`);
  }
  assert.equal(exitFor('lint-spec', 'lint_failed'), 1); assert.equal(exitFor('make', 'engine_busy'), 75); assert.equal(exitFor('gpu-test', 'engine_busy'), 75); assert.equal(exitFor('gpu-test', 'render_failed'), 1);
});

test('EngineError codes thrown by the libraries (paths, session, assemble, windows) end in the F5 exit code of the tool, with their details in the RESULT', async () => {
  // [tool, code, exit] straight from the table of F5 (package A throws disk_low / spec_path_outside / tool_missing / browser_launch_failed / page_network_blocked; package B file_locked / assemble_*)
  const T = [['render', 'disk_low', 3], ['render', 'spec_path_outside', 1], ['render', 'tool_missing', 1], ['render', 'browser_launch_failed', 1], ['render', 'page_network_blocked', 1], ['render', 'page_error', 1], ['render', 'file_locked', 1],
    ['make', 'disk_low', 3], ['make', 'spec_path_outside', 2], ['make', 'tool_missing', 20], ['make', 'browser_launch_failed', 20], ['make', 'page_network_blocked', 20], ['make', 'file_locked', 20], ['make', 'mux_failed', 40],
    ['assemble', 'file_locked', 1], ['assemble', 'assemble_failed', 1], ['assemble', 'assemble_missing', 1], ['assemble', 'disk_low', 3], ['lint-spec', 'spec_path_outside', 2], ['doctor', 'tool_missing', 1]];
  for (const [t, code, exit] of T) {
    const r = await run(path.join(FIX, 'result', 'code.mjs'), [t, code], process.env), R = result(r);
    assert.equal(r.code, exit, `${t} ${code}`); assert.deepEqual([R.tool, R.ok, R.code, R.exit], [t, false, code, exit], `${t} ${code}`);
    assert.equal(R.retryable, ['disk_low', 'file_locked'].includes(code), `${t} ${code} retryable`);
    assert.deepEqual([R.drive, R.freeMB, R.urls], ['C:/', 10, ['http://example.test/']], 'the details of the EngineError are in the RESULT');
  }
});

test('doctor.mjs of package A calls emitResult(obj) itself: any tool name and code of CODES goes through unchanged', () => {
  const line = formatResult({ v: 1, tool: 'doctor', ok: false, code: 'tool_missing', exit: 1, retryable: false, message: 'missing: RHUBARB', secs: 0.4, outputs: [], warnings: [{ code: 'puppeteer_pin', msg: 'x' }], missing: ['RHUBARB'] });
  assert.deepEqual(parseResult(line), { v: 1, tool: 'doctor', ok: false, code: 'tool_missing', exit: 1, retryable: false, message: 'missing: RHUBARB', secs: 0.4, outputs: [], warnings: [{ code: 'puppeteer_pin', msg: 'x' }], missing: ['RHUBARB'] });
  assert.equal(exitFor('doctor', 'tool_missing'), 1); assert.equal(exitFor('doctor', 'ok'), 0);
});

test('outputs: bytes + sha256 measured by assemble / mux are used as they are (no second hash); the mux line parses; path issues become warnings', () => {
  const sha = 'ab'.repeat(32);
  assert.deepEqual(fileOutput('video', path.join(os.tmpdir(), 'does-not-exist.mp4'), { bytes: 12, sha256: sha }), { kind: 'video', path: path.resolve(os.tmpdir(), 'does-not-exist.mp4'), bytes: 12, sha256: sha });
  const f = path.join(tmp(), 'x.bin'); fs.writeFileSync(f, 'hello');
  const own = fileOutput('final', f, {});                                                                        // nothing known: measured here
  assert.deepEqual([own.bytes, own.sha256], [5, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824']);
  assert.deepEqual(parseMuxOutput(`muxed a\nmux output: bytes=1234 sha256=${sha}\nloudness ok\n`), { bytes: 1234, sha256: sha });
  assert.equal(parseMuxOutput('no such line'), null);
  assert.equal(parseMuxOutput('mux output: bytes=12 sha256=nothex'), null);
  assert.deepEqual(specWarnings({ pathIssues: [{ field: 'mouth.schedule', path: '../out/mouth.json', reason: 'outside the spec folder' }, { field: 'scratch', path: 'C:/x', reason: 'absolute' }] }),
    [{ code: 'spec_path_outside', msg: 'mouth.schedule: ../out/mouth.json (outside the spec folder)' }, { code: 'spec_path_outside', msg: 'scratch: C:/x (absolute)' }]);
  assert.deepEqual(specWarnings({ pathIssues: [] }), []); assert.deepEqual(specWarnings({}), []);
});
