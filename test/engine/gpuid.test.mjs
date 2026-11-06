// gpuid.test.mjs - F8: the GPU verdict has an identity (host, cpu, chrome path, flags hash + chrome version and WebGL renderer after launch) and is stored per machine.
// No browser: a fake browser object stands in for puppeteer; verdict files live in a temp folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GPU_FLAGS, GPU_RULE, launchArgs, deriveChoice, resolveGpu, resolveGpuInfo, checkRenderer, verdictEntry, gpuReport, machineIdentity, identityKey, readVerdicts, writeVerdict } from '../../src/reels/engine/lib/gpu.mjs';
import { launchChecked } from '../../src/reels/engine/lib/session.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const D = makeTmp(test, 'gpuid-');
let n = 0;
const files = () => ({ verdictFile: path.join(D, `v${++n}.json`), legacyFile: path.join(D, `legacy${n}.json`) });
const GOOD = { meanAbs_mean: 0.4, maxDiff_max: 20, pctOver8_mean: 0.4, pctOver8_worst: 1.2 };
const BAD = { meanAbs_mean: 3, maxDiff_max: 90, pctOver8_mean: 2.5, pctOver8_worst: 6 };
const ID = { host: 'LAPTOP-A', cpuModel: 'Fake CPU 9000', chrome: 'C:\\Tools\\Chrome\\chrome-headless-shell.exe' };
const ANGLE = 'ANGLE (Fake, Fake(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11-31.0.101.1234)';
const SOFT = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
const quiet = [];
const cap = (arr) => (...a) => { arr.push(a.join(' ')); };

function store(f, summary, over = {}) {
  writeVerdict({ summary, rule: GPU_RULE, renderer: ANGLE, chromeVersion: 'HeadlessChrome/152.0.1.2', at: 'now', ...over }, { file: f.verdictFile, identity: machineIdentity(ID) });
}
const resolve = (f, req = 'auto', identity = machineIdentity(ID), log = () => {}) => resolveGpuInfo(req, { ...f, identity, log });

/** a fake browser: version(), newPage() -> a page whose evaluate() returns the WebGL renderer; remembers what was opened and closed */
const DRIVER = '31.0.101.1234';
/** driver: the GPU driver version CDP SystemInfo.getInfo reports (null = the device list is empty, 'cdp-error' = the CDP session cannot be opened, 'no-cdp' = no target() at all) */
function fakeBrowser({ renderer = ANGLE, version = 'HeadlessChrome/152.0.1.2', driver = DRIVER } = {}) {
  const b = { pages: 0, closedPages: 0, closed: false, flags: null, cdpCalls: [], cdpDetached: 0 };
  b.version = async () => version;
  b.newPage = async () => { b.pages++; return { evaluate: async () => renderer, close: async () => { b.closedPages++; } }; };
  b.close = async () => { b.closed = true; };
  if (driver !== 'no-cdp') b.target = () => ({ createCDPSession: async () => {
    if (driver === 'cdp-error') throw new Error('no cdp');
    return { send: async (m) => { b.cdpCalls.push(m); return { gpu: { devices: driver === null ? [] : [{ vendorId: 32902, deviceId: 39745, driverVendor: 'Intel', driverVersion: driver }, { vendorId: 5140, deviceId: 140, driverVendor: 'Microsoft', driverVersion: '10.0.0.0' }] } }; },
      detach: async () => { b.cdpDetached++; } };
  } });
  return b;
}

test('paths that differ only in slashes or case give the same identity key', () => {
  const k = (chrome) => identityKey(machineIdentity({ ...ID, chrome }));
  if (process.platform === 'win32') {
    assert.equal(k('C:\\Tools\\Chrome\\chrome-headless-shell.exe'), k('c:/tools/chrome/CHROME-headless-shell.exe'));
    assert.equal(k('C:\\Tools\\Chrome\\..\\Chrome\\chrome-headless-shell.exe'), k('C:/Tools/Chrome/chrome-headless-shell.exe'));
  } else assert.equal(k('/opt/chrome/../chrome/headless'), k('/opt/chrome/headless'));
  assert.notEqual(k('C:\\Tools\\Chrome\\a.exe'), k('C:\\Tools\\Chrome\\b.exe'));
  assert.notEqual(identityKey(machineIdentity({ ...ID, cpuModel: 'other' })), identityKey(machineIdentity(ID)));
  assert.notEqual(identityKey(machineIdentity({ ...ID, host: 'other' })), identityKey(machineIdentity(ID)));
  assert.notEqual(identityKey(machineIdentity({ ...ID, flags: { swiftshader: ['--a'], d3d11: ['--b'] } })), identityKey(machineIdentity(ID)));
});

test('launchArgs gives puppeteer a COPY: puppeteer edits the list it is given (it merges --disable-features into its own flag), which used to change the flagsHash after the first launch', () => {
  for (const name of ['swiftshader', 'd3d11']) {
    const a = launchArgs(name);
    assert.deepEqual(a.slice(0, GPU_FLAGS[name].length), GPU_FLAGS[name]); assert.notEqual(a, GPU_FLAGS[name]);
    const before = machineIdentity().flagsHash;
    a.splice(a.findIndex((x) => x.startsWith('--disable-features=')), 1); a.push('--user-data-dir=x');       // what puppeteer does to it
    assert.equal(machineIdentity().flagsHash, before, name);
  }
});

// round 2 (Opus M3): every request that is not for the engine's own server goes to a dead proxy; the engine port is only known at launch, so it is added to the list there
// (the static GPU_FLAGS - and so the flagsHash of the GPU verdict - carry the dead proxy, never a port)
test('M3: the dead proxy is in the static flags; launchArgs adds <-loopback> plus the engine port to the bypass list (and only that), once', () => {
  for (const name of ['swiftshader', 'd3d11']) {
    assert.ok(GPU_FLAGS[name].includes('--proxy-server=http://127.0.0.1:9'), name);
    assert.ok(!GPU_FLAGS[name].some((x) => x.startsWith('--proxy-bypass-list')), 'the port must not be in the hashed flags');
    const a = launchArgs(name, { enginePort: 41234 }), b = a.filter((x) => x.startsWith('--proxy-bypass-list'));
    assert.deepEqual(b, ['--proxy-bypass-list=<-loopback>;127.0.0.1:41234'], name);
    assert.deepEqual(launchArgs(name).filter((x) => x.startsWith('--proxy-bypass-list')), ['--proxy-bypass-list=<-loopback>'], 'no engine (gpu-test --check): loopback is proxied too');
    assert.throws(() => launchArgs(name, { enginePort: 'x; --evil' }), /engine port/i, 'the port is validated: it ends up on the command line of Chrome');
  }
});

test('a legacy verdict -> swiftshader, unverified, reason legacy (even when its summary says d3d11)', () => {
  const f = files();
  fs.writeFileSync(f.legacyFile, JSON.stringify({ choice: 'd3d11', at: 'old', rule: GPU_RULE, summary: GOOD }));           // the live out/gpu-choice.json: no machine, no chrome
  assert.equal(deriveChoice(GOOD), 'd3d11');
  assert.deepEqual((({ name, verified, reason }) => ({ name, verified, reason }))(resolve(f)), { name: 'swiftshader', verified: false, reason: 'legacy' });
});

test('no verdict at all -> swiftshader, unverified, reason no-verdict', () => {
  const r = resolve(files());
  assert.deepEqual([r.name, r.verified, r.reason], ['swiftshader', false, 'no-verdict']);
});

test('a changed cpu or flags hash -> unverified, and the reason names what changed; a changed chrome path too', () => {
  const f = files(); store(f, GOOD);
  for (const [over, field] of [[{ cpuModel: 'New CPU' }, 'cpuModel'], [{ flags: { swiftshader: ['--x'], d3d11: ['--y'] } }, 'flagsHash'], [{ chrome: 'C:\\Elsewhere\\chrome.exe' }, 'chromePath'], [{ host: 'LAPTOP-B' }, 'host']]) {
    const r = resolve(f, 'auto', machineIdentity({ ...ID, ...over }));
    assert.deepEqual([r.name, r.verified], ['swiftshader', false], field);
    assert.match(r.reason, new RegExp(`^mismatch:.*${field}`), field);
  }
});

test('a changed chromeVersion (known up front) -> unverified; after launch checkRenderer says the same', async () => {
  const f = files(); store(f, GOOD);
  const r = resolve(f, 'auto', { ...machineIdentity(ID), chromeVersion: 'HeadlessChrome/153.0.0.0' });
  assert.deepEqual([r.name, r.verified], ['swiftshader', false]); assert.match(r.reason, /chromeVersion/);
  const ok = resolve(f);
  const c = await checkRenderer(fakeBrowser({ version: 'HeadlessChrome/153.0.0.0' }), ok);
  assert.equal(c.match, false); assert.match(c.reason, /chrome version/i);
});

test('match -> d3d11 verified (with the verdict renderer and chrome version for the check after launch)', () => {
  const f = files(); store(f, GOOD);
  const r = resolve(f);
  assert.deepEqual([r.name, r.verified, r.reason, r.renderer, r.chromeVersion], ['d3d11', true, 'verdict', ANGLE, 'HeadlessChrome/152.0.1.2']);
});

test('stored choice is ignored; the summary decides', () => {
  const f = files(); store(f, GOOD, { choice: 'swiftshader' });
  assert.equal(resolve(f).name, 'd3d11');
  const g = files(); store(g, BAD, { choice: 'd3d11' });
  const r = resolve(g);
  assert.deepEqual([r.name, r.verified, r.reason], ['swiftshader', true, 'verdict'], 'a verified verdict that says "d3d11 is too different here" is not a missing verdict');
  const h = files(); store(h, null);                                                // gpu-test could not start d3d11 at all
  assert.equal(resolve(h).name, 'swiftshader');
});

test('an explicit --gpu is taken as it is; an unknown name throws; resolveGpu(req) is resolveGpuInfo(req).name', () => {
  const f = files();
  assert.deepEqual((({ name, verified, reason }) => ({ name, verified, reason }))(resolve(f, 'd3d11')), { name: 'd3d11', verified: true, reason: 'explicit' });
  assert.equal(resolve(f, 'swiftshader').name, 'swiftshader');
  assert.throws(() => resolve(f, 'vulkan'), /--gpu must be auto\|swiftshader\|d3d11/);
  assert.equal(resolveGpu('d3d11'), 'd3d11');
});

test('the slow path prints one loud line with the reason and the fix, once per reason', () => {
  const f = files(), lines = [];
  resolve(f, 'auto', machineIdentity(ID), cap(lines)); resolve(f, 'auto', machineIdentity(ID), cap(lines));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /rendering on the slow CPU path \(SwiftShader, about 3x slower\): .*; run node gpu-test\.mjs <spec>/);
  store(f, GOOD); const ok = []; resolve(f, 'auto', machineIdentity(ID), cap(ok)); assert.deepEqual(ok, [], 'a verified verdict prints nothing');
});

test('checkRenderer reads the renderer in its own about:blank page and closes it; no verdict to compare -> match null', async () => {
  const b = fakeBrowser();
  const c = await checkRenderer(b, null);
  assert.deepEqual([c.renderer, c.chromeVersion, c.match, c.fellBack], [ANGLE, 'HeadlessChrome/152.0.1.2', null, false]);
  assert.deepEqual([b.pages, b.closedPages], [1, 1]);
});

// the ONE launch-and-verify path is launchChecked (lib/session.mjs; the R3 integrator removed the second copy, gpu.launchVerified): these three run it with the real checkRenderer
test('a renderer mismatch after launch -> relaunch on swiftshader + warning', async () => {
  const f = files(); store(f, GOOD);
  const launches = [], lines = [], browsers = [];
  const launch = async (name) => { launches.push(name); const b = fakeBrowser({ renderer: launches.length === 1 ? 'ANGLE (Fake, Fake(R) UHD Graphics, D3D11-32.0.0.9999)' : SOFT }); browsers.push(b); return b; };
  const info = resolve(f), r = await launchChecked({ info, explicit: false, launch, check: checkRenderer, warn: cap(lines) });
  assert.deepEqual(launches, ['d3d11', 'swiftshader']);
  assert.equal(browsers[0].closed, true, 'the first Chrome is closed'); assert.equal(browsers[1].closed, false);
  assert.deepEqual([r.name, r.slowPath, r.browser === browsers[1]], ['swiftshader', true, true]);
  assert.equal(lines.length, 1); assert.match(lines[0], /WARNING.*renderer changed.*(relaunching|rendering) on the slow CPU path/);
  assert.equal(r.warnings[0].code, 'gpu_renderer_mismatch');
  assert.equal(gpuReport(info, { requested: 'auto', used: r.name, renderer: r.renderer }).gpu.slowPath, true);
});

test('a changed chrome version with the same renderer -> relaunch on swiftshader (checkRenderer match:false counts, not only the renderer string)', async () => {
  const f = files(); store(f, GOOD);
  const launches = [], lines = [], browsers = [];
  const launch = async (name) => { launches.push(name); const b = fakeBrowser({ version: 'HeadlessChrome/153.0.0.0' }); browsers.push(b); return b; };
  const r = await launchChecked({ info: resolve(f), explicit: false, launch, check: checkRenderer, warn: cap(lines) });
  assert.deepEqual(launches, ['d3d11', 'swiftshader']); assert.equal(browsers[0].closed, true);
  assert.deepEqual([r.name, r.slowPath], ['swiftshader', true]);
  assert.equal(r.warnings[0].code, 'gpu_renderer_mismatch'); assert.match(lines[0], /chrome version changed/i);
});

test('a matching renderer launches once without a warning; --gpu d3d11 explicit that falls back warns but keeps the browser', async () => {
  const f = files(); store(f, GOOD); const lines = [];
  let launches = 0;
  const r = await launchChecked({ info: resolve(f), explicit: false, launch: async () => { launches++; return fakeBrowser(); }, check: checkRenderer, warn: cap(lines) });
  assert.deepEqual([launches, lines.length, r.name, r.slowPath], [1, 0, 'd3d11', false]);
  launches = 0;
  const einfo = resolve(files(), 'd3d11'), e = await launchChecked({ info: einfo, explicit: true, launch: async () => { launches++; return fakeBrowser({ renderer: SOFT }); }, check: checkRenderer, warn: cap(lines) });
  assert.equal(launches, 1); assert.equal(e.name, 'd3d11'); assert.equal(e.warnings[0].code, 'gpu_fallback');
  assert.match(lines.at(-1), /WARNING.*fell back.*d3d11/i);
});

test('RESULT gpu.slowPath is true whenever the render runs on SwiftShader (as session.mjs reports it); false on d3d11', () => {
  const f = files(), legacy = resolve(f);
  const g = gpuReport(legacy, { requested: 'auto', used: 'swiftshader', renderer: null });
  assert.deepEqual(g.gpu, { requested: 'auto', used: 'swiftshader', verified: false, slowPath: true, renderer: null, reason: 'no-verdict' });
  assert.equal(g.warnings.length, 1); assert.equal(g.warnings[0].code, 'gpu_unverified'); assert.match(g.warnings[0].msg, /gpu-test/);
  store(f, GOOD);
  const ok = gpuReport(resolve(f), { requested: 'auto', used: 'd3d11', renderer: ANGLE });
  assert.deepEqual([ok.gpu.slowPath, ok.gpu.verified, ok.gpu.renderer, ok.warnings.length], [false, true, ANGLE, 0]);
  const sw = gpuReport(resolve(f, 'swiftshader'), { requested: 'swiftshader', used: 'swiftshader', renderer: SOFT });
  assert.deepEqual([sw.gpu.slowPath, sw.warnings.length], [true, 0], 'asked for on purpose: slow, but nothing to warn about');
});

test('the verdict file is one map per machine: a second identity keeps the first; the file is rewritten whole', () => {
  const f = files();
  store(f, GOOD);
  writeVerdict({ summary: BAD, rule: GPU_RULE, renderer: 'other', chromeVersion: 'v', at: 'later' }, { file: f.verdictFile, identity: machineIdentity({ ...ID, host: 'LAPTOP-B' }) });
  const map = readVerdicts(f.verdictFile);
  assert.equal(Object.keys(map).length, 2);
  assert.equal(map[identityKey(machineIdentity(ID))].renderer, ANGLE);
  assert.deepEqual(map[identityKey(machineIdentity(ID))].identity.host, 'LAPTOP-A');
  assert.deepEqual(readVerdicts(path.join(D, 'does-not-exist.json')), {});
  fs.writeFileSync(f.verdictFile, '{broken'); assert.deepEqual(readVerdicts(f.verdictFile), {});
});

// ---- round 2 (Sonnet M4): the WebGL renderer string has no driver version on this machine ("ANGLE (Intel, Intel(R) UHD Graphics (0x00009B41) Direct3D11 vs_5_0 ps_5_0, D3D11)"),
// so a GPU driver update was not noticed. The version comes from CDP SystemInfo.getInfo (gpu.devices[0].driverVersion), is stored in the verdict and compared like the renderer.
test('M4: checkRenderer reads the driver version through CDP SystemInfo.getInfo (first device) and detaches the session; no CDP / empty list / error -> null, never a throw', async () => {
  const b = fakeBrowser();
  const c = await checkRenderer(b, null);
  assert.equal(c.driverVersion, DRIVER); assert.deepEqual(b.cdpCalls, ['SystemInfo.getInfo']); assert.equal(b.cdpDetached, 1);
  for (const driver of [null, 'cdp-error', 'no-cdp']) assert.equal((await checkRenderer(fakeBrowser({ driver }), null)).driverVersion, null, String(driver));
});

test('M4: a changed driver version with the same renderer string and chrome -> match:false naming both versions; launchChecked relaunches on swiftshader with the loud line', async () => {
  const f = files(); store(f, GOOD, { driverVersion: DRIVER });
  const info = resolve(f);
  assert.equal(info.driverVersion, DRIVER, 'resolveGpuInfo hands the stored driver version back');
  const c = await checkRenderer(fakeBrowser({ driver: '32.0.101.9999' }), info);
  assert.equal(c.match, false); assert.match(c.reason, /driver/i); assert.ok(c.reason.includes(DRIVER) && c.reason.includes('32.0.101.9999'), c.reason);
  const launches = [], lines = [];
  const r = await launchChecked({ info, explicit: false, launch: async (name) => { launches.push(name); return fakeBrowser({ driver: '32.0.101.9999' }); }, check: checkRenderer, warn: cap(lines) });
  assert.deepEqual(launches, ['d3d11', 'swiftshader']); assert.deepEqual([r.name, r.slowPath], ['swiftshader', true]);
  assert.equal(r.warnings[0].code, 'gpu_renderer_mismatch'); assert.match(lines[0], /WARNING.*driver.*(rendering|relaunching) on the slow CPU path/i);
});

test('M4: the same driver launches once without a warning; a verdict made before M4 (no driverVersion) is not compared; an unreadable driver with a stored one = mismatch', async () => {
  const f = files(); store(f, GOOD, { driverVersion: DRIVER });
  assert.equal((await checkRenderer(fakeBrowser(), resolve(f))).match, true);
  const lines = [];
  const r = await launchChecked({ info: resolve(f), explicit: false, launch: async () => fakeBrowser(), check: checkRenderer, warn: cap(lines) });
  assert.deepEqual([r.name, lines.length, r.driverVersion], ['d3d11', 0, DRIVER]);
  const old = files(); store(old, GOOD);                                                         // no driverVersion stored
  assert.equal((await checkRenderer(fakeBrowser({ driver: '99.0.0.1' }), resolve(old))).match, true);
  const g = await checkRenderer(fakeBrowser({ driver: null }), resolve(f));
  assert.equal(g.match, false); assert.match(g.reason, /driver version could not be read/i);
});

test('M4: gpu-test stores driverVersion in the verdict entry; an identity that knows another driverVersion (gpu-test --check) -> unverified, mismatch names driverVersion', () => {
  const entry = verdictEntry({ summary: GOOD, renderer: ANGLE, chromeVersion: 'HeadlessChrome/152.0.1.2', driverVersion: DRIVER });
  assert.equal(entry.driverVersion, DRIVER);
  assert.equal(verdictEntry({ summary: GOOD }).driverVersion, null, 'optional: absent when unknown');
  const f = files(); writeVerdict(entry, { file: f.verdictFile, identity: machineIdentity(ID) });
  const same = resolve(f, 'auto', { ...machineIdentity(ID), chromeVersion: 'HeadlessChrome/152.0.1.2', driverVersion: DRIVER });
  assert.deepEqual([same.name, same.verified], ['d3d11', true]);
  const other = resolve(f, 'auto', { ...machineIdentity(ID), chromeVersion: 'HeadlessChrome/152.0.1.2', driverVersion: '32.0.101.9999' });
  assert.deepEqual([other.name, other.verified], ['swiftshader', false]); assert.match(other.reason, /^mismatch:.*driverVersion/);
});
