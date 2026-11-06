// server.test.mjs - F3 server containment + the static half of F4 (CSP header, Chrome flags) + the session launch helper (F8 renderer check).
// No browser: a real startServer on a temp reel plus a sibling folder "reel-evil" that shares the name prefix. Requests are raw http (no URL normalisation).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { startServer } from '../../src/reels/engine/lib/server.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { HERE } from './helpers.mjs';

const RUNNER = path.resolve(HERE, '..', '..', 'src', 'reels', 'engine');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-')), reel = path.join(base, 'reel'), evil = path.join(base, 'reel-evil'), cacheDir = path.join(base, 'cache');
for (const d of [path.join(reel, 'scenes'), evil, path.join(cacheDir, 'muse')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(reel, 'reel.spec.json'), JSON.stringify({ version: 1, duration: 1, scenes: { a: 'scenes/a.js' }, assets: { 'pic.png': 'pic.png' }, beats: [] }));
fs.writeFileSync(path.join(reel, 'scenes', 'a.js'), 'export default { id: "a" };\n');
fs.writeFileSync(path.join(reel, 'pic.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2, 255]));
fs.writeFileSync(path.join(reel, 'mouth.json'), '{"runs":[]}');
fs.writeFileSync(path.join(evil, 'secret.txt'), 'SECRET');
fs.writeFileSync(path.join(cacheDir, 'muse', 'muse-rig.json'), '{"poses":{}}');
fs.writeFileSync(path.join(cacheDir, 'pose-bbox.json'), '{}');
fs.writeFileSync(path.join(cacheDir, 'inter.typeface.json'), '{"glyphs":1}');
const cache = { muse: path.join(cacheDir, 'muse'), bbox: path.join(cacheDir, 'pose-bbox.json'), typeface: path.join(cacheDir, 'inter.typeface.json') };
const S = loadSpec(path.join(reel, 'reel.spec.json'));
const open = [];
const start = async (o) => { const s = await startServer(o); open.push(s); return s; };   // every server that DID start is closed at the end (also when an assert fails)
const boot = (over = {}) => start({ S, pageSpec: { ok: 1 }, cache, mouthFile: path.join(reel, 'mouth.json'), ...over });
const get = (port, p, { method = 'GET', headers = {} } = {}) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (m) => {
    const c = []; m.on('data', (d) => c.push(d)); m.on('end', () => res({ status: m.statusCode, headers: m.headers, body: Buffer.concat(c) }));
  });
  r.on('error', rej); r.end();
});

test.after(() => {
  open.forEach((s) => s.close());
  const link = path.join(reel, 'linkdir');
  try { fs.unlinkSync(link); } catch { try { fs.rmdirSync(link); } catch { /* none */ } }
  fs.rmSync(base, { recursive: true, force: true });
});

test('fixture files are still served byte-identical (regression guard)', async () => {
  const { port } = await boot();
  const same = async (url, file) => { const r = await get(port, url); assert.equal(r.status, 200, url); assert.ok(Buffer.compare(r.body, fs.readFileSync(file)) === 0, `${url} bytes differ`); };
  await same('/reel/scenes/a.js', path.join(reel, 'scenes', 'a.js'));
  await same('/assets/pic.png', path.join(reel, 'pic.png'));
  await same('/engine/engine.js', path.join(PAGE_DIR, 'engine.js'));
  await same('/', path.join(PAGE_DIR, 'index.html'));
  await same('/mouth.json', path.join(reel, 'mouth.json'));
  await same('/assets/pose-bbox.json', cache.bbox);
  assert.equal((await get(port, '/spec.json')).body.toString(), '{"ok":1}');
  assert.equal((await get(port, '/nope')).status, 404);
});

test('CSP header present on index.html and .js (and on errors); nosniff', async () => {
  const { port } = await boot();
  for (const p of ['/', '/engine/engine.js', '/reel/scenes/a.js', '/nope']) {
    const r = await get(port, p), csp = r.headers['content-security-policy'];
    assert.ok(csp, `${p}: no content-security-policy header`);
    for (const d of ["default-src 'none'", "connect-src 'self' data: blob:", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(d), `${p}: CSP lacks ${d}`);
    assert.equal(r.headers['x-content-type-options'], 'nosniff', p);
  }
});

test('/reel/%5C..%5Creel-evil%5Csecret.txt -> 403 (a sibling folder that shares the name prefix is not inside)', async () => {
  const { port } = await boot();
  const r = await get(port, '/reel/%5C..%5Creel-evil%5Csecret.txt');
  assert.equal(r.status, 403); assert.ok(!r.body.toString().includes('SECRET'));
  for (const p of ['/reel/%2e%2e/reel-evil/secret.txt', '/reel/..%2freel-evil%2fsecret.txt', '/reel/scenes%5Ca.js']) { const q = await get(port, p); assert.notEqual(q.status, 200, p); assert.ok(!q.body.toString().includes('SECRET'), p); }
});

test('only GET and HEAD are allowed (405), HEAD has no body', async () => {
  const { port } = await boot();
  assert.equal((await get(port, '/reel/scenes/a.js', { method: 'POST' })).status, 405);
  assert.equal((await get(port, '/reel/scenes/a.js', { method: 'DELETE' })).status, 405);
  const h = await get(port, '/reel/scenes/a.js', { method: 'HEAD' });
  assert.equal(h.status, 200); assert.equal(h.body.length, 0);
});

test('a wrong Host header -> 421 (DNS rebinding from another page)', async () => {
  const { port } = await boot();
  assert.equal((await get(port, '/', { headers: { host: 'evil.example:80' } })).status, 421);
  assert.equal((await get(port, '/', { headers: { host: `localhost:${port}` } })).status, 421);
  assert.equal((await get(port, '/', { headers: { host: `127.0.0.1:${port + 1}` } })).status, 421);
  assert.equal((await get(port, '/')).status, 200);
});

test('a junction inside the reel folder that points outside -> 403', async () => {
  const link = path.join(reel, 'linkdir');
  fs.symlinkSync(evil, link, 'junction');
  const { port } = await boot();
  const r = await get(port, '/reel/linkdir/secret.txt');
  assert.equal(r.status, 403); assert.ok(!r.body.toString().includes('SECRET'));
  fs.unlinkSync(link);
  assert.ok(fs.existsSync(path.join(evil, 'secret.txt')), 'the junction target must survive');
});

test('an asset or the mouth file outside the reel folder is refused at start; --allow-outside-paths (S.allowOutside) lets it through', async () => {
  const outsideAsset = { ...S, raw: { ...S.raw, assets: { 'x.txt': '../reel-evil/secret.txt' } } };
  await assert.rejects(start({ S: outsideAsset, pageSpec: {}, cache, mouthFile: null }), (e) => e.code === 'spec_path_outside' && /assets\.x\.txt/.test(e.message));
  await assert.rejects(start({ S, pageSpec: {}, cache, mouthFile: path.join(evil, 'secret.txt') }), (e) => e.code === 'spec_path_outside' && /mouth/i.test(e.message));
  await assert.rejects(start({ S, pageSpec: {}, cache, mouthFile: path.join(reel, '..', 'reel-evil', 'secret.txt') }), (e) => e.code === 'spec_path_outside');
  const ok = await start({ S: { ...outsideAsset, allowOutside: true }, pageSpec: {}, cache, mouthFile: path.join(evil, 'secret.txt') });
  assert.equal((await get(ok.port, '/assets/x.txt')).body.toString(), 'SECRET');
});

// ---- F4: Chrome flags (a child process, because the flag lists are built when the module loads)
const flagsWith = (env) => {
  const href = (f) => pathToFileURL(path.join(RUNNER, f)).href;
  const code = `const g = await import('${href('lib/gpu.mjs')}'), s = await import('${href('lib/session.mjs')}'); console.log(JSON.stringify({ gpu: g.GPU_FLAGS, sess: s.GPU_FLAGS }));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, REEL_CHROME_NO_SANDBOX: '', ...env } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

test('no session flag list contains --no-sandbox unless REEL_CHROME_NO_SANDBOX=1', () => {
  const off = flagsWith({});
  for (const [list, flags] of Object.entries({ ...off.gpu, ...off.sess })) assert.ok(!flags.includes('--no-sandbox'), `${list} has --no-sandbox`);
  const on = flagsWith({ REEL_CHROME_NO_SANDBOX: '1' });
  for (const name of ['swiftshader', 'd3d11']) assert.ok(on.sess[name].includes('--no-sandbox'), name);
});

// round 2 (Opus M3): popups and top-level navigation are not governed by the CSP; the dead proxy stops their traffic and session.mjs makes them loud with the same error
test('networkBlockedError: null when nothing was blocked; lists the CSP urls and the popup / navigation urls, once each, and says which kind', async () => {
  const { networkBlockedError } = await import('../../src/reels/engine/lib/session.mjs');
  assert.equal(networkBlockedError([], []), null);
  const csp = networkBlockedError(["Connecting to 'https://example.com/egress' violates the following Content Security Policy directive: \"connect-src 'self'\"."], []);
  assert.equal(csp.code, 'page_network_blocked'); assert.deepEqual(csp.details.urls, ['https://example.com/egress']); assert.match(csp.message, /Content-Security-Policy/);
  const strays = networkBlockedError([], [{ kind: 'popup', url: 'http://127.0.0.1:1/window-open' }, { kind: 'navigation', url: 'http://127.0.0.1:1/location' }, { kind: 'popup', url: 'http://127.0.0.1:1/window-open' }]);
  assert.deepEqual(strays.details.urls, ['http://127.0.0.1:1/window-open', 'http://127.0.0.1:1/location']); assert.match(strays.message, /popup/); assert.match(strays.message, /navigat/);
  const both = networkBlockedError(['Refused to connect to nothing-quoted'], [{ kind: 'navigation', url: 'http://10.0.0.5/' }]);
  assert.deepEqual(both.details.urls, ['http://10.0.0.5/']); assert.match(both.message, /Content-Security-Policy/); assert.match(both.message, /navigat/);
  assert.deepEqual(networkBlockedError(['no url quoted here'], []).details.urls, ['no url quoted here'], 'a CSP line without a quoted url is listed as it is');
});

test('every session flag list carries the network block flags', () => {
  const f = flagsWith({});
  for (const name of ['swiftshader', 'd3d11']) {
    const L = f.sess[name];
    for (const flag of ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--proxy-server=http://127.0.0.1:9', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--no-first-run', '--no-default-browser-check', '--disable-features=Translate,MediaRouter,OptimizationHints']) assert.ok(L.includes(flag), `${name} lacks ${flag}`);
  }
});

// ---- F8, session side: launch, read the renderer, relaunch on SwiftShader when it does not match the verdict
test('launchChecked: a matching renderer keeps d3d11; a changed renderer relaunches on swiftshader with a loud warning; a software fallback warns', async () => {
  const { launchChecked } = await import('../../src/reels/engine/lib/session.mjs');
  const mk = (seen) => { const launched = [], closed = [], warns = []; return { launched, closed, warns,
    launch: async (name) => { launched.push(name); return { name, close: async () => { closed.push(name); } }; },
    check: async (b) => ({ renderer: seen[b.name] ?? null }), warn: (m) => warns.push(m) }; };
  const verdict = { name: 'd3d11', verified: true, reason: 'ok', renderer: 'ANGLE (Intel, D3D11-31.0.1)' };

  let m = mk({ d3d11: 'ANGLE (Intel, D3D11-31.0.1)' });
  let r = await launchChecked({ info: verdict, explicit: false, launch: m.launch, check: m.check, warn: m.warn });
  assert.deepEqual(m.launched, ['d3d11']); assert.equal(r.name, 'd3d11'); assert.deepEqual(r.warnings, []); assert.equal(r.slowPath, false);

  m = mk({ d3d11: 'ANGLE (Intel, D3D11-32.0.9)' });
  r = await launchChecked({ info: verdict, explicit: false, launch: m.launch, check: m.check, warn: m.warn });
  assert.deepEqual(m.launched, ['d3d11', 'swiftshader']); assert.deepEqual(m.closed, ['d3d11']); assert.equal(r.name, 'swiftshader'); assert.equal(r.slowPath, true);
  assert.equal(r.warnings[0].code, 'gpu_renderer_mismatch'); assert.ok(m.warns.some((w) => /SwiftShader/.test(w) && /gpu-test/.test(w)), 'loud warning');

  m = mk({ d3d11: 'Google SwiftShader' });
  r = await launchChecked({ info: { name: 'd3d11', verified: false, reason: 'explicit' }, explicit: true, launch: m.launch, check: m.check, warn: m.warn });
  assert.deepEqual(m.launched, ['d3d11']); assert.equal(r.warnings[0].code, 'gpu_fallback'); assert.ok(/fell back/.test(m.warns[0]));

  m = mk({});                                                        // the p0 stub of checkRenderer reads nothing: nothing changes
  r = await launchChecked({ info: verdict, explicit: false, launch: m.launch, check: m.check, warn: m.warn });
  assert.deepEqual(m.launched, ['d3d11']); assert.deepEqual(r.warnings, []);

  m = mk({ swiftshader: 'Google SwiftShader' });
  r = await launchChecked({ info: { name: 'swiftshader', verified: false, reason: 'legacy' }, explicit: false, launch: m.launch, check: m.check, warn: m.warn });
  assert.deepEqual(m.launched, ['swiftshader']); assert.equal(r.slowPath, true); assert.deepEqual(r.warnings, []);
});

// the two tests below crash the OLD server (an uncaught exception in the request handler), so they stay last in the file
test('a missing rig file -> 500 and the server stays up', async () => {
  const { port } = await boot({ rigFile: path.join(base, 'no-such-rig.js') });
  assert.equal((await get(port, '/assets/muse-rig.js')).status, 500);
  assert.equal((await get(port, '/reel/scenes/a.js')).status, 200);
});

test('a bad % escape and a NUL byte -> 400 and the server still answers', async () => {
  const { port } = await boot();
  assert.equal((await get(port, '/reel/%E0%A4%A')).status, 400);
  assert.equal((await get(port, '/reel/scenes/a%00.js')).status, 400);
  assert.equal((await get(port, '/%')).status, 400);
  assert.equal((await get(port, '/reel/scenes/a.js')).status, 200);
});
