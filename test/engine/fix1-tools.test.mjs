// fix1-tools.test.mjs - R3 phase 0, fix round 1: the tool contract (Sonnet M1, M2, M5, L2-L9, L12).
//   M1  a bad settings file / env still ends with a RESULT line (usage) for every tool
//   M2  a scene exception is page_error, a missing ffmpeg / ffprobe / rhubarb / python is tool_missing
//   M5  the assemble error detail is `badWindows`, so RESULT.windows keeps one type
//   L2  assemble checks the free disk space        L3  make lists `final` only when mux ran          L4  make shows the failing child's own message
//   L5  bad numbers / --gpu are usage              L6  no hard-coded "C:"                             L7  --lock-wait is passed as a value, not through the environment
//   L8  one software-renderer regex, frozen flags, check() gets info          L9  verdict handling: a failed d3d11 run is not a "verified" verdict, corrupt file named, --check outcome
// No browser, no real render: children stop before Chrome (dry-run, lock held, all windows cached).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { commitWindow } from '../../src/reels/engine/lib/windows.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), RUNNER = path.join(HERE, '..', '..', 'src', 'reels', 'engine'), FIX = path.join(HERE, 'fixtures');
const DEMO = path.join(FIX, 'demo.spec.json');
const tmp = (p) => makeTmp(test, p);
const src = (f) => fs.readFileSync(path.join(RUNNER, f), 'utf8');

function arena(extra = {}) {
  const d = tmp('fix1-tool-');
  return { d, scratch: path.join(d, 'scratch'), env: { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_SPEED_FILE: path.join(d, 'speed.json'),
    REEL_GPU_VERDICT_FILE: path.join(d, 'gpu.json'), REEL_OUT_DIR: path.join(d, 'out'), REEL_STATE_DIR: path.join(d, 'state'), REEL_LOCK_POLL_MS: '40', ...extra } };
}
function run(script, args, env, { timeout = 90000 } = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [script.includes(path.sep) ? script : path.join(RUNNER, script), ...args], { cwd: RUNNER, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => c.kill(), timeout);
    c.on('close', (code) => { clearTimeout(timer); const last = out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? ''; resolve({ code, out, err, last, R: last.startsWith('RESULT ') ? JSON.parse(last.slice(7)) : null }); });
  });
}
const copyProject = (edit) => { const d = tmp('fix1-proj-'); fs.cpSync(FIX, d, { recursive: true }); const f = path.join(d, 'demo.spec.json'); if (edit) { const raw = JSON.parse(fs.readFileSync(f, 'utf8')); edit(raw); fs.writeFileSync(f, JSON.stringify(raw)); } return f; };
const lockBy = (a) => { fs.mkdirSync(a.env.REEL_LOCK); fs.writeFileSync(path.join(a.env.REEL_LOCK, 'owner.txt'), `other ${new Date().toISOString()} pid=${process.pid}`); };
/** a node child that imports a module of the runner and prints the result of `body` (JSON) */
function probe(body, env = {}) {
  const code = `const m = await import(${JSON.stringify(pathToFileURL(path.join(RUNNER, body.mod)).href)}); const out = await (async () => { ${body.run} })().catch((e) => ({ threw: e.code ?? e.name, message: e.message })); console.log('OUT ' + JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: RUNNER, encoding: 'utf8', env: { ...process.env, ...env } });
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('OUT '));
  assert.ok(line, `child printed no OUT line: ${r.stdout.slice(-200)} ${r.stderr.slice(-300)}`);
  return JSON.parse(line.slice(4));
}

// ---- M1: boot failures end with a RESULT line
test('M1: a settings file with an unknown key -> every tool still ends with RESULT usage (render 1, make 2, lint-spec 2, assemble 1, lock-status 1, gpu-test 1)', async () => {
  const a = arena(), bad = path.join(a.d, 'bad.settings.json'); fs.writeFileSync(bad, JSON.stringify({ nonsense: 'x' }));
  const env = { ...a.env, REEL_SETTINGS: bad };
  for (const [tool, args, exit] of [['render.mjs', [DEMO, '--dry-run'], 1], ['make.mjs', [DEMO], 2], ['lint-spec.mjs', [DEMO], 2], ['assemble.mjs', [DEMO, '--out', path.join(a.d, 'x.mp4')], 1], ['lock-status.mjs', [], 1], ['lock-status.mjs', ['--json'], 1], ['gpu-test.mjs', [DEMO], 1]]) {
    const r = await run(tool, args, env);
    assert.ok(r.R, `${tool} ${args.slice(1).join(' ')}: no RESULT line (exit ${r.code}): ${r.err.slice(0, 200)}`);
    assert.equal(r.R.code, 'usage', `${tool}: ${r.R.message}`); assert.equal(r.code, exit, tool); assert.equal(r.R.exit, exit); assert.equal(r.R.ok, false); assert.equal(r.R.tool, tool.replace(/\.mjs$/, ''));
    assert.match(r.R.message, /unknown key "nonsense"/);
  }
});

test('M1: REEL_SETTINGS naming a file that is not there -> RESULT usage; broken JSON -> RESULT usage', async () => {
  const a = arena(), broken = path.join(a.d, 'broken.json'); fs.writeFileSync(broken, '{ nope');
  for (const named of [path.join(a.d, 'missing.json'), broken]) {
    const r = await run('render.mjs', [DEMO, '--dry-run'], { ...a.env, REEL_SETTINGS: named });
    assert.ok(r.R, r.err.slice(0, 200)); assert.equal(r.R.code, 'usage'); assert.equal(r.code, 1);
  }
});

// ---- M2: page_error and tool_missing
test('M2: a scene exception is page_error (message in plain English), a lost browser stays a plain error', async () => {
  const { evalPage, pageError } = await import('../../src/reels/engine/lib/session.mjs');
  const { EngineError } = await import('../../src/reels/engine/lib/result.mjs');
  const threw = { evaluate: async () => { throw new Error('Evaluation failed: Error: boom in scene card.js\n    at window.__seek (engine.js:10:5)'); } };
  await assert.rejects(evalPage(threw, 'window.__seek(1)'), (e) => e instanceof EngineError && e.code === 'page_error' && /boom in scene card\.js/.test(e.message) && !/Evaluation failed/.test(e.message) && !/\n/.test(e.message));
  const lost = { evaluate: async () => { throw new Error('Protocol error: Target closed'); } };
  await assert.rejects(evalPage(lost, 'x'), (e) => !(e instanceof EngineError) && /Target closed/.test(e.message));
  assert.equal(await evalPage({ evaluate: async () => 42 }, 'x'), 42);
  const fromWindow = pageError('TypeError: x is not a function');
  assert.equal(fromWindow.code, 'page_error'); assert.match(fromWindow.message, /x is not a function/);
  const { CODES, exitFor } = await import('../../src/reels/engine/lib/result.mjs'); assert.equal(exitFor('render', 'page_error'), 1); assert.equal(exitFor('make', 'page_error'), 20); assert.ok(CODES.page_error);
});

test('M2: window.__error and the seek / report calls of the session go through evalPage (source check)', () => {
  const s = src('lib/session.mjs');
  assert.doesNotMatch(s, /throw new Error\('page error: '/);
  assert.match(s, /evalPage\(page, 'window\.__error \|\| null'\)/); assert.match(s, /evalPage\(page, `window\.__seek\(\$\{t\}\)`\)/); assert.match(s, /evalPage\(page, 'window\.__report\(\)'\)/);
});

test('M2: a missing ffprobe / ffmpeg is tool_missing (probe, envelope, encoder), a missing python too', () => {
  const missing = { REEL_FFPROBE: 'definitely-not-ffprobe-xyz', REEL_FFMPEG: 'definitely-not-ffmpeg-xyz', REEL_PY: path.join(tmp('fix1-nopy-'), 'no-python.exe') };
  const r1 = probe({ mod: 'lib/ff.mjs', run: `return m.probeVideo('x.mp4');` }, missing);
  assert.equal(r1.threw, 'tool_missing', JSON.stringify(r1)); assert.match(r1.message, /ffprobe/); assert.match(r1.message, /REEL_FFPROBE/);
  const r2 = probe({ mod: 'lib/ff.mjs', run: `return m.envelope('x.wav');` }, missing);
  assert.equal(r2.threw, 'tool_missing', JSON.stringify(r2)); assert.match(r2.message, /ffmpeg/);
  const r3 = probe({ mod: 'lib/ff.mjs', run: `const e = m.startEncoder('out.mp4'); await e.done;` }, missing);
  assert.equal(r3.threw, 'tool_missing', JSON.stringify(r3));
  const dir = tmp('fix1-pyb-'), muse = path.join(dir, 'muse'), fonts = path.join(dir, 'fonts'); fs.mkdirSync(muse); fs.mkdirSync(fonts); fs.writeFileSync(path.join(muse, 'pose_a.png'), 'A'); fs.writeFileSync(path.join(fonts, 'Inter_800ExtraBold.ttf'), 'F');
  const r4 = probe({ mod: 'lib/assets.mjs', run: `return m.ensureAssets({ cacheDir: ${JSON.stringify(path.join(dir, 'cache'))}, museDir: ${JSON.stringify(muse)}, fontsSrc: ${JSON.stringify(fonts)} });` }, missing);
  assert.equal(r4.threw, 'tool_missing', JSON.stringify(r4)); assert.match(r4.message, /python/i); assert.match(r4.message, /REEL_PY/);
});

test('M2: render with a mouth schedule to build and no rhubarb -> RESULT tool_missing (exit 1), nothing half-written', async () => {
  const f = copyProject(); fs.rmSync(path.join(path.dirname(f), 'mouth.json'));
  const raw = JSON.parse(fs.readFileSync(f, 'utf8')); raw.audio = { voice: 'vo.wav' }; fs.writeFileSync(f, JSON.stringify(raw));
  spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ar', '16000', path.join(path.dirname(f), 'vo.wav')]);
  const a = arena({ REEL_RHUBARB: path.join(tmp('fix1-norh-'), 'no-rhubarb.exe') });
  const r = await run('render.mjs', [f, '--windows-only', '--no-lint', '--gate', 'off', '--scratch', a.scratch, '--lock-wait', '0'], a.env);
  assert.ok(r.R, r.err.slice(0, 300)); assert.equal(r.R.code, 'tool_missing', r.R.message); assert.equal(r.code, 1); assert.match(r.R.message, /rhubarb/i); assert.match(r.R.message, /REEL_RHUBARB/);
  assert.ok(!fs.existsSync(path.join(path.dirname(f), 'mouth.json'))); assert.ok(!fs.existsSync(a.env.REEL_LOCK), 'the lock was let go');
});

// ---- M5: badWindows
test('M5: assemble_missing keeps RESULT.windows an object ({total,cached,rendered}) and names the bad windows in badWindows', async () => {
  const a = arena(), r = await run('assemble.mjs', [DEMO, '--out', path.join(a.d, 'x.mp4'), '--scratch', a.scratch], a.env);
  assert.equal(r.R.code, 'assemble_missing');
  assert.equal(typeof r.R.windows, 'object'); assert.ok(!Array.isArray(r.R.windows)); assert.deepEqual(Object.keys(r.R.windows).sort(), ['cached', 'rendered', 'total']);
  assert.ok(Array.isArray(r.R.badWindows) && r.R.badWindows.length > 0 && r.R.badWindows.every(Number.isInteger), JSON.stringify(r.R.badWindows));
});
test('M5: assembleWindows puts the bad window numbers in details.badWindows (missing and wrong frame count)', async () => {
  const { assembleWindows } = await import('../../src/reels/engine/lib/assemble.mjs');
  const wins = [{ k: 0, a: 0, b: 3, f0: 0, f1: 90, key: 'aaaaaaaaaaaa' }, { k: 1, a: 3, b: 6, f0: 90, f1: 180, key: 'bbbbbbbbbbbb' }];
  try { assembleWindows({ scratch: tmp('fix1-asm-'), wins, f0: 0, f1: 180, fps: 30, out: path.join(tmp('fix1-asmo-'), 'o.mp4') }); assert.fail('must throw'); } catch (e) {
    assert.equal(e.code, 'assemble_missing'); assert.deepEqual(e.details.badWindows, [0, 1]); assert.equal(e.details.windows, undefined);
  }
});

// ---- L2: assemble disk check
test('L2: assemble on a nearly full disk -> RESULT disk_low, exit 3, before anything is written', async () => {
  const a = arena(), out = path.join(a.d, 'x.mp4');
  const r = await run(path.join(FIX, 'result', 'lowdisk-tool.mjs'), ['assemble.mjs', DEMO, '--out', out, '--scratch', a.scratch], a.env);
  assert.ok(r.R, r.err.slice(0, 300)); assert.equal(r.R.code, 'disk_low'); assert.equal(r.code, 3); assert.equal(r.R.retryable, true); assert.equal(r.R.freeMB, 100);
});

// ---- L5: bad numbers
test('L5: render and make with a bad --from / --to / --seg / --crf / --gpu -> RESULT usage (render 1, make 2), never a silent full render', async () => {
  const a = arena();
  for (const flags of [['--from', 'abc'], ['--to', 'x'], ['--from', '-3'], ['--seg', 'abc'], ['--seg', '0'], ['--crf', 'high'], ['--gpu', 'bogus'], ['--from']]) {
    const r = await run('render.mjs', [DEMO, '--dry-run', '--scratch', a.scratch, ...flags], a.env);
    assert.ok(r.R, `render ${flags}: ${r.err.slice(0, 200)}`); assert.equal(r.R.code, 'usage', `render ${flags.join(' ')}: ${r.R.code} ${r.R.message}`); assert.equal(r.code, 1);
    const m = await run('make.mjs', [DEMO, '--dry-run', '--scratch', a.scratch, ...flags], a.env);
    assert.ok(m.R, `make ${flags}: ${m.err.slice(0, 200)}`); assert.equal(m.R.code, 'usage', `make ${flags.join(' ')}: ${m.R.code} ${m.R.message}`); assert.equal(m.code, 2);
  }
  const ok = await run('render.mjs', [DEMO, '--dry-run', '--scratch', a.scratch, '--from', '3', '--to', '6', '--seg', '3', '--gpu', 'swiftshader'], a.env);
  assert.equal(ok.R.code, 'ok', ok.R.message);
});

// ---- L6 / L7 (source checks: the label, the side channel)
test('L6: no hard-coded "C:" label in render.mjs', () => { assert.doesNotMatch(src('render.mjs'), /C: free/); });
test('L7: --lock-wait is handed on as maxWaitMs; render.mjs and gpu-test.mjs no longer assign process.env.REEL_LOCK_WAIT_MIN', () => {
  for (const f of ['render.mjs', 'gpu-test.mjs']) assert.doesNotMatch(src(f), /process\.env\.REEL_LOCK_WAIT_MIN\s*=/, f);
});
test('L7: render --lock-wait 0 gives up at once even when the environment default is 40 minutes', async () => {
  const a = arena(); delete a.env.REEL_LOCK_WAIT_MIN; lockBy(a);
  const r = await run('render.mjs', [DEMO, '--windows-only', '--no-lint', '--gate', 'off', '--lock-wait', '0', '--scratch', a.scratch], a.env, { timeout: 30000 });
  assert.equal(r.R?.code, 'engine_busy'); assert.equal(r.code, 75);
});

// ---- L4: make shows the child's own message
test('L4: make: a busy render lock shows the render tool\'s own message (who holds it), not the generic text', async () => {
  const a = arena(); lockBy(a);
  const r = await run('make.mjs', [DEMO, '--scratch', a.scratch, '--lock-wait', '0'], a.env);
  assert.equal(r.R.code, 'engine_busy'); assert.equal(r.code, 75);
  assert.match(r.R.message, /pid=\d+/, r.R.message); assert.doesNotMatch(r.R.message, /^the render lock \(or the effects lock\) was not free in time/);
});

// ---- L3: make lists `final` only when mux ran (no browser: every window is already cached, mux and review are skipped)
test('L3: make --skip mux,review does not list a stale <name>.mp4 as `final`', async () => {
  const spec = copyProject(), a = arena(), base = path.join(a.d, 'base');
  const tpl = path.join(tmp('fix1-tpl-'), 't.mp4');
  const f = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x284:rate=30', '-frames:v', '90', '-c:v', 'libx264', '-g', '30', '-pix_fmt', 'yuv420p', tpl], { encoding: 'utf8' });
  assert.equal(f.status, 0, f.stderr);
  const k = spawnSync(process.execPath, [path.join(FIX, 'cache', 'keyschild.mjs'), spec, base], { encoding: 'utf8', env: a.env }); assert.equal(k.status, 0, k.stderr);
  const keys = JSON.parse(k.stdout.trim().split('\n').pop());
  for (const w of keys.wins) { const part = path.join(keys.scratch, 'win', `w${String(w.k).padStart(2, '0')}-${w.key}.part.mp4`); fs.mkdirSync(path.dirname(part), { recursive: true }); fs.copyFileSync(tpl, part); commitWindow(keys.scratch, w, part, { gate: { ok: null, skipped: true }, gpu: 'fake', frames: 90 }); }
  const outDir = path.join(keys.scratch, 'make'); fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, 'demo.mp4'), 'STALE FINAL FROM AN EARLIER RUN');
  const r = await run('make.mjs', [spec, '--gate', 'off', '--skip', 'mux,review', '--seg', '3', '--reel-id', 'demo', '--scratch', base, '--lock-wait', '0'], a.env, { timeout: 120000 });
  assert.ok(r.R, r.err.slice(0, 400)); assert.equal(r.R.code, 'ok', r.R.message); assert.equal(r.code, 0);
  assert.deepEqual(r.R.outputs.map((o) => o.kind).sort(), ['report', 'video'], JSON.stringify(r.R.outputs.map((o) => o.kind)));
  assert.match(fs.readFileSync(path.join(outDir, 'demo-report.md'), 'utf8'), /- final: \(not produced\)/);
});

// ---- L8 / L9: gpu
test('L8: one software-renderer regex, exported by lib/gpu.mjs and used by session.mjs and gpu-test.mjs', async () => {
  const g = await import('../../src/reels/engine/lib/gpu.mjs');
  assert.ok(g.SOFTWARE_RENDERER instanceof RegExp);
  for (const r of ['Google SwiftShader', 'llvmpipe (LLVM 15)', 'Microsoft Basic Render Driver', 'Software Rasterizer']) assert.ok(g.SOFTWARE_RENDERER.test(r), r);
  assert.ok(!g.SOFTWARE_RENDERER.test('ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'));
  for (const f of ['lib/session.mjs', 'gpu-test.mjs']) { assert.doesNotMatch(src(f), /\/[^/\n]*swiftshader\|llvmpipe[^/\n]*\//i, `${f} must not carry its own copy`); assert.match(src(f), /SOFTWARE_RENDERER/); }
});
test('L8: GPU_FLAGS and its lists are frozen, launchArgs() still hands out a copy that can be changed', async () => {
  const { GPU_FLAGS, launchArgs } = await import('../../src/reels/engine/lib/gpu.mjs');
  assert.ok(Object.isFrozen(GPU_FLAGS) && Object.isFrozen(GPU_FLAGS.d3d11) && Object.isFrozen(GPU_FLAGS.swiftshader));
  const a = launchArgs('d3d11'); a.push('--x'); assert.ok(!GPU_FLAGS.d3d11.includes('--x')); assert.deepEqual(launchArgs('d3d11'), [...GPU_FLAGS.d3d11, '--proxy-bypass-list=<-loopback>']);      // round 2: the per-session proxy bypass flag is the only addition
});
test('L8: launchChecked hands info to the renderer check explicitly', async () => {
  const { launchChecked } = await import('../../src/reels/engine/lib/session.mjs'); let got;
  const info = { name: 'swiftshader', verified: true, reason: 'verdict' };
  await launchChecked({ info, launch: async () => ({ close: async () => {} }), check: async (b, i) => { got = i; return { renderer: null, chromeVersion: null }; }, warn: () => {} });
  assert.equal(got, info);
});

test('L9: a failed d3d11 run is stored as a failure, not as the verdict "swiftshader is right here"; later renders say so', async () => {
  const g = await import('../../src/reels/engine/lib/gpu.mjs'), dir = tmp('fix1-gpu-'), file = path.join(dir, 'gpu.json'), identity = g.machineIdentity({ host: 'h', cpuModel: 'c', chrome: 'C:/x/chrome.exe' });
  const entry = g.verdictEntry({ summary: { pctOver8_mean: 0.1, pctOver8_worst: 0.2 }, d3d11Error: `Chrome did not start: bad flag\n    at launch (x.js:1)`, renderer: 'SwiftShader', chromeVersion: '152' });
  assert.equal(entry.summary, null); assert.equal(entry.d3d11Failed, true); assert.match(entry.d3d11Error, /^Chrome did not start: bad flag$/);
  g.writeVerdict(entry, { file, identity });
  const logs = [], info = g.resolveGpuInfo('auto', { verdictFile: file, legacyFile: path.join(dir, 'none'), identity, log: (m) => logs.push(m) });
  assert.equal(info.name, 'swiftshader'); assert.equal(info.verified, false); assert.equal(info.reason, 'd3d11-failed');
  assert.match(info.detail, /d3d11 failed the last gpu-test: Chrome did not start: bad flag/); assert.doesNotMatch(info.detail, /verified for this machine/);
  assert.ok(logs.some((l) => /re-run gpu-test/.test(l)), logs.join('|'));
  const rep = g.gpuReport(info); assert.equal(rep.gpu.verified, false); assert.match(rep.warnings[0].msg, /re-run gpu-test/);
  // the honest verdict stays as it was
  const fine = g.verdictEntry({ summary: { pctOver8_mean: 5, pctOver8_worst: 9 }, renderer: 'x', chromeVersion: '152' });
  assert.equal(fine.d3d11Failed, undefined); assert.deepEqual(fine.summary, { pctOver8_mean: 5, pctOver8_worst: 9 });
});
test('L9: --check on a valid verdict that says swiftshader is verified (exit 0, used swiftshader); a failed-d3d11 verdict and a renderer mismatch are not', async () => {
  const { checkOutcome } = await import('../../src/reels/engine/lib/gpu.mjs');
  const sw = checkOutcome({ name: 'swiftshader', verified: true, reason: 'verdict' }, { match: null, renderer: 'ANGLE (x)' });
  assert.deepEqual([sw.verified, sw.used], [true, 'swiftshader']); assert.match(sw.why, /swiftshader/i);
  const ok = checkOutcome({ name: 'd3d11', verified: true, reason: 'verdict' }, { match: true });
  assert.deepEqual([ok.verified, ok.used], [true, 'd3d11']);
  const bad = checkOutcome({ name: 'd3d11', verified: true, reason: 'verdict' }, { match: false, reason: 'the renderer changed' });
  assert.equal(bad.verified, false); assert.match(bad.why, /renderer changed/);
  const failed = checkOutcome({ name: 'swiftshader', verified: false, reason: 'd3d11-failed', detail: 'd3d11 failed the last gpu-test: boom' }, { match: null });
  assert.equal(failed.verified, false); assert.match(failed.why, /boom/);
  assert.equal(checkOutcome({ name: 'swiftshader', verified: false, reason: 'no-verdict', detail: 'no GPU verdict for this machine yet' }, { match: null }).verified, false);
});
test('L9: a damaged verdict file is called "unreadable", not "no verdict yet"', async () => {
  const g = await import('../../src/reels/engine/lib/gpu.mjs'), dir = tmp('fix1-gpu2-'), file = path.join(dir, 'gpu.json'), identity = g.machineIdentity({ host: 'h', cpuModel: 'c', chrome: 'C:/x/chrome.exe' });
  const ask = () => g.resolveGpuInfo('auto', { verdictFile: file, legacyFile: path.join(dir, 'none'), identity, log: () => {} });
  assert.equal(ask().reason, 'no-verdict', 'a missing file is "no verdict yet"');
  fs.writeFileSync(file, '{ this is not json');
  const bad = ask(); assert.equal(bad.reason, 'unreadable'); assert.match(bad.detail, /unreadable/); assert.doesNotMatch(bad.detail, /no GPU verdict/);
  fs.writeFileSync(file, '[1,2]'); assert.equal(ask().reason, 'unreadable', 'valid JSON of the wrong shape');
});
test('L9: gpu-test --check uses a throw-away profile like the session (makeProfile / dropProfile)', async () => {
  assert.match(src('gpu-test.mjs'), /userDataDir: profile/); assert.match(src('gpu-test.mjs'), /makeProfile\(\)/); assert.match(src('gpu-test.mjs'), /dropProfile\(profile\)/);
  const a = arena(), r = probe({ mod: 'lib/session.mjs', run: `const p = m.makeProfile(); const made = (await import('node:fs')).existsSync(p); m.dropProfile(p); return { made, gone: !(await import('node:fs')).existsSync(p), name: (await import('node:path')).basename(p), under: p.includes('profiles') };` }, a.env);
  assert.deepEqual([r.made, r.gone, r.under], [true, true, true]); assert.match(r.name, /^\d+-\d+$/);
});
