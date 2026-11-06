// fix1-spec.test.mjs - R3 phase 0, fix round 1: the spec-side findings.
//   Opus H1 / L2  a spec that writes scenes / assets / audio / mouth as a list must not make the server hand out any file; assets and the mouth file are contained at every request
//   Opus M1       beat ids are file names in review.mjs: lint requires a safe id, review refuses an output path outside its folder
//   Sonnet H1     a spec that cannot be loaded (broken JSON, wrong shape) is spec_invalid (lint 2, render 1, make 2), never `internal`
//   Opus/Sonnet L1 / L4 / L10  a relative spec scratch is relative to the spec folder; --reel-id: no trailing dot, no case twin; a file outside the reel is never keyed by its absolute path
// No browser, no render. Every temp folder goes through the shared helper (test/helpers/tmpdir.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { checkSpecPaths } from '../../src/reels/engine/lib/specpaths.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { startServer } from '../../src/reels/engine/lib/server.mjs';
import { renderSettings, checkReelId } from '../../src/reels/engine/lib/settings.mjs';
import { windowKeys } from '../../src/reels/engine/lib/segkey.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { review } from '../../src/reels/engine/review.mjs';
import { HERE, loadFixture, variant } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const RUNNER = path.resolve(HERE, '..', '..', 'src', 'reels', 'engine'), FIX = path.join(HERE, 'fixtures');
const tmp = (p) => makeTmp(test, p);
const NO_CACHE = { muse: '', bbox: '', typeface: '' };

/** a reel folder `<base>/reel` and a sibling `<base>/reel-evil/secret.txt` (the exploit of the review) */
function reelWithEvil(extraRaw = {}) {
  const base = tmp('fix1-'), reel = path.join(base, 'reel'), evil = path.join(base, 'reel-evil');
  fs.mkdirSync(path.join(reel, 'scenes'), { recursive: true }); fs.mkdirSync(evil, { recursive: true });
  fs.writeFileSync(path.join(reel, 'scenes', 'a.js'), 'export default {};\n'); fs.writeFileSync(path.join(evil, 'secret.txt'), 'SECRET');
  const spec = path.join(reel, 'reel.spec.json');
  fs.writeFileSync(spec, JSON.stringify({ version: 1, duration: 1, fps: 30, scenes: { a: 'scenes/a.js' }, beats: [], ...extraRaw }));
  return { base, reel, evil, spec };
}
const get = (port, p) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers: { host: `127.0.0.1:${port}` } }, (m) => { const c = []; m.on('data', (d) => c.push(d)); m.on('end', () => res({ status: m.statusCode, body: Buffer.concat(c).toString() })); });
  r.on('error', rej); r.end();
});
function junction(target, link) { try { fs.symlinkSync(target, link, 'junction'); return true; } catch { return false; } }
const dropLink = (l) => { try { fs.unlinkSync(l); } catch { try { fs.rmdirSync(l); } catch { /* none */ } } };

// ---- H1: containers that are not objects
const NOT_OBJECT = { 'an empty list': [], 'a list of paths': ['../reel-evil/secret.txt'], 'a string': 'scenes/a.js', 'a number': 5 };
for (const field of ['scenes', 'assets', 'audio', 'mouth']) {
  test(`H1: ${field} given as a list or a single value is reported (one issue), never skipped`, () => {
    const dir = tmp('fix1-dir-');
    for (const [form, v] of Object.entries(NOT_OBJECT)) {
      const issues = checkSpecPaths({ dir, raw: { [field]: v } });
      assert.equal(issues.length, 1, `${field} as ${form}: ${JSON.stringify(issues)}`);
      assert.equal(issues[0].field, field); assert.match(issues[0].reason, /object/);
    }
    assert.deepEqual(checkSpecPaths({ dir, raw: { [field]: {} } }), [], 'an object (even an empty one) is fine');
    assert.deepEqual(checkSpecPaths({ dir, raw: { [field]: null } }), [], 'null = absent');
  });
}

test('H1 exploit: "assets": ["../reel-evil/secret.txt"] is refused when the spec is loaded, and by the server if it ever gets that far', async () => {
  const x = reelWithEvil({ assets: ['../reel-evil/secret.txt'] });
  assert.throws(() => loadSpec(x.spec, { paths: 'strict', allowOutside: false }), (e) => ['spec_path_outside', 'spec_invalid'].includes(e.code) && /assets/.test(e.message));
  assert.throws(() => loadSpec(x.spec, { paths: 'strict', allowOutside: true }), (e) => ['spec_path_outside', 'spec_invalid'].includes(e.code), '--allow-outside-paths does not turn a list into a valid map');
  // a spec object that skipped the loader (a test, a tool): the server refuses it at start ...
  const ok = reelWithEvil({ assets: { 'pic.png': 'scenes/a.js' } }), S0 = loadSpec(ok.spec);
  const S = { ...S0, raw: { ...S0.raw, assets: ['../reel-evil/secret.txt'] }, allowOutside: false };
  await assert.rejects(startServer({ S, pageSpec: {}, cache: NO_CACHE, mouthFile: null }), (e) => e.code === 'spec_path_outside' && /assets/.test(e.message));
  // ... and even with --allow-outside-paths the list is never served: GET /assets/0 does not return the file
  const open = await startServer({ S: { ...S, allowOutside: true }, pageSpec: {}, cache: NO_CACHE, mouthFile: null });
  try { for (const p of ['/assets/0', '/assets/..%2Freel-evil%2Fsecret.txt']) { const r = await get(open.port, p); assert.notEqual(r.status, 200, p); assert.ok(!r.body.includes('SECRET'), p); } } finally { open.close(); }
});

test('H1: every served asset entry is checked, not only the checkSpecPaths view of it', async () => {
  const x = reelWithEvil({ assets: { 'pic.png': 'scenes/a.js' } }), S0 = loadSpec(x.spec);
  const S = { ...S0, raw: { ...S0.raw, assets: { good: 'scenes/a.js', bad: '../reel-evil/secret.txt' } }, allowOutside: false };
  await assert.rejects(startServer({ S, pageSpec: {}, cache: NO_CACHE, mouthFile: null }), (e) => e.code === 'spec_path_outside' && /bad/.test(e.message));
});

// ---- L2: a junction swapped in after the start
test('L2: an asset file whose folder becomes a junction to a folder outside the reel after the server started is not served', async (t) => {
  const x = reelWithEvil({ assets: { 'k.txt': 'pics/k.txt' } });
  fs.mkdirSync(path.join(x.reel, 'pics')); fs.writeFileSync(path.join(x.reel, 'pics', 'k.txt'), 'INSIDE');
  fs.writeFileSync(path.join(x.evil, 'k.txt'), 'SECRET');
  const S = loadSpec(x.spec), srv = await startServer({ S, pageSpec: {}, cache: NO_CACHE, mouthFile: null });
  const link = path.join(x.reel, 'pics');
  try {
    assert.equal((await get(srv.port, '/assets/k.txt')).body, 'INSIDE', 'control: served before the swap');
    fs.renameSync(link, path.join(x.reel, 'pics-old'));
    if (!junction(x.evil, link)) { t.skip('cannot create a junction here'); return; }
    const r = await get(srv.port, '/assets/k.txt');
    assert.ok(!r.body.includes('SECRET'), 'the file behind the junction was served'); assert.notEqual(r.status, 200);
  } finally { srv.close(); dropLink(link); }
});

test('L2: the mouth file behind a junction swapped in after the start is not served', async (t) => {
  const x = reelWithEvil({ mouth: { schedule: 'mm/mouth.json' } });
  fs.mkdirSync(path.join(x.reel, 'mm')); fs.writeFileSync(path.join(x.reel, 'mm', 'mouth.json'), '{"runs":[]}');
  fs.writeFileSync(path.join(x.evil, 'mouth.json'), 'SECRET');
  const S = loadSpec(x.spec), mouthFile = path.join(x.reel, 'mm', 'mouth.json'), srv = await startServer({ S, pageSpec: {}, cache: NO_CACHE, mouthFile });
  const link = path.join(x.reel, 'mm');
  try {
    assert.equal((await get(srv.port, '/mouth.json')).body, '{"runs":[]}', 'control');
    fs.renameSync(link, path.join(x.reel, 'mm-old'));
    if (!junction(x.evil, link)) { t.skip('cannot create a junction here'); return; }
    const r = await get(srv.port, '/mouth.json');
    assert.ok(!r.body.includes('SECRET'), 'the file behind the junction was served'); assert.notEqual(r.status, 200);
  } finally { srv.close(); dropLink(link); }
});

// ---- Sonnet H1: a spec that cannot be loaded is spec_invalid
const arena = () => { const d = tmp('fix1-arena-'); return { d, scratch: path.join(d, 'scratch'), env: { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_SPEED_FILE: path.join(d, 'speed.json'), REEL_GPU_VERDICT_FILE: path.join(d, 'gpu.json'), REEL_LOCK_WAIT_MIN: '0' } }; };
function run(script, args, env) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(RUNNER, script), ...args], { cwd: RUNNER, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => { const last = out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? ''; resolve({ code, out, err, last, R: last.startsWith('RESULT ') ? JSON.parse(last.slice(7)) : null }); });
  });
}
/** a writable copy of the fixture folder whose demo.spec.json is `text` */
function badSpec(a, text) { const d = path.join(a.d, 'bad'); fs.cpSync(FIX, d, { recursive: true }); const f = path.join(d, 'demo.spec.json'); fs.writeFileSync(f, text); return f; }
const BAD_SPECS = { 'broken JSON': '{ "beats": [ ', 'beats as a string': () => JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(FIX, 'demo.spec.json'), 'utf8')), beats: 'oops' }) };
for (const [tool, args, exit] of [['lint-spec.mjs', (f) => [f, '--no-scan'], 2], ['render.mjs', (f, a) => [f, '--dry-run', '--scratch', a.scratch], 1], ['make.mjs', (f, a) => [f, '--dry-run', '--scratch', a.scratch], 2]]) {
  for (const [form, text] of Object.entries(BAD_SPECS)) {
    test(`Sonnet H1: ${tool} on a spec with ${form} -> RESULT spec_invalid, exit ${exit} (not internal)`, async () => {
      const a = arena(), f = badSpec(a, typeof text === 'function' ? text() : text), r = await run(tool, args(f, a), a.env);
      assert.ok(r.R, `no RESULT line: ${r.last.slice(0, 100)}`);
      assert.equal(r.R.code, 'spec_invalid', r.R.message); assert.equal(r.code, exit); assert.equal(r.R.exit, exit); assert.equal(r.R.ok, false);
      assert.doesNotMatch(r.err, /at .*\.mjs:\d+/, 'no stack trace for a spec the author must fix');
    });
  }
}

// ---- L1: a relative scratch of the spec is relative to the spec folder
test('L1: a relative spec "scratch" is resolved against the spec folder, whatever the current folder is', () => {
  const S = loadFixture(), here = process.cwd();
  const cfg = renderSettings({ ...S, raw: { ...S.raw, scratch: 'cache' } }, ['x']);
  assert.equal(cfg.scratchBase, path.resolve(S.dir, 'cache'), `cwd is ${here}`);
  assert.equal(renderSettings({ ...S, raw: { ...S.raw, scratch: 'cache' } }, ['x', '--scratch', 'cli-dir']).scratchBase, path.resolve('cli-dir'), 'the CLI flag stays relative to the current folder');
});

// ---- L4 / L10: --reel-id
test('L4: a reel id with a trailing dot or space is rejected (Windows drops it: "abc." would be the folder "abc")', () => {
  for (const id of ['abc.', 'a.', 'abc ', 'x..']) assert.throws(() => checkReelId(id), (e) => e.code === 'spec_invalid' && /reel-id/.test(e.message), JSON.stringify(id));
  assert.equal(checkReelId('a.b'), 'a.b');
});
test('L4: ids that differ only by case name the same folder on Windows: refused with the existing name', { skip: process.platform !== 'win32' }, () => {
  const base = tmp('fix1-base-'); fs.mkdirSync(path.join(base, 'Foo'));
  assert.throws(() => renderSettings(loadFixture(), ['x', '--scratch', base, '--reel-id', 'foo']), (e) => e.code === 'spec_invalid' && /Foo/.test(e.message));
  assert.equal(renderSettings(loadFixture(), ['x', '--scratch', base, '--reel-id', 'Foo']).reelId, 'Foo', 'the same spelling is the same reel');
  assert.equal(renderSettings(loadFixture(), ['x', '--scratch', base, '--reel-id', 'other']).reelId, 'other');
});

// ---- L10: relKey
test('L10: a scene that imports a file outside the reel folder is not keyed by its absolute path unless --allow-outside-paths', () => {
  const base = tmp('fix1-rk-'), reel = path.join(base, 'reel'), shared = path.join(base, 'shared');
  fs.cpSync(FIX, reel, { recursive: true }); fs.mkdirSync(shared);
  fs.writeFileSync(path.join(shared, 'x.js'), 'export const x = 1;\n');
  const scene = path.join(reel, 'scenes', 'card.js'); fs.writeFileSync(scene, `import { x } from '../../shared/x.js';\n` + fs.readFileSync(scene, 'utf8'));
  const S = loadSpec(path.join(reel, 'demo.spec.json'), { allowOutside: false });
  assert.throws(() => windowKeys(S, {}), (e) => e.code === 'spec_path_outside' && /shared/.test(e.message));
  const keys = windowKeys({ ...S, allowOutside: true }, {});
  assert.ok(keys.length > 0 && keys.every((w) => /^[0-9a-f]{12}$/.test(w.key)));
});

// ---- M1: beat ids are file names
test('M1: lint requires a beat id of 1-64 of A-Z a-z 0-9 _ - ; "../../x" and "a/b" are errors', () => {
  const lintIds = (...ids) => lintSpec(variant((raw) => { ids.forEach((id, i) => { raw.beats[i].id = id; }); }), { poses: ['rest'], scanScenes: false });
  const bad = (res) => res.errors.filter((e) => /beat id/i.test(e.msg));
  assert.equal(bad(lintIds('b1', 'b2')).length, 0);
  for (const id of ['../../x', 'a/b', 'a\\b', 'a.b', '', 'x'.repeat(65), 'é', 'a b']) assert.ok(bad(lintIds(id, 'b2')).length >= 1, `id ${JSON.stringify(id)} must be a lint error`);
});

test('M1: review.mjs refuses an output path outside its folder before it writes anything', async () => {
  const base = tmp('fix1-rv-'), mp4 = path.join(base, 'v.mp4');
  const f = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=216x384:rate=30:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4], { encoding: 'utf8' });
  assert.equal(f.status, 0, f.stderr);
  const outDir = path.join(base, 'a', 'b', 'rv');
  for (const [flags, id] of [[{ crops: false }, '../../../../../escape-strip'], [{ strips: false }, '../../../../../escape-crop']]) {
    const S = { raw: { beats: [{ id, a: 0, b: 2.5, events: [], chips: [] }] } };
    await assert.rejects(review({ video: mp4, S, outDir, ...flags }), /outside/i, id);
  }
  const stray = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/escape/.test(e.name)) stray.push(p); } })(base);
  assert.deepEqual(stray, [], 'nothing named after the exploit id was written anywhere');
});
