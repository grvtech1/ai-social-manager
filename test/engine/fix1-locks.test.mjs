// fix1-locks.test.mjs - R3 phase 0, fix round 1: lock identity and the test hooks.
//   Opus H2  a dead render's pid that Windows hands to a SYSTEM / service process: the start-time probe must work for those pids (CIM), and an unreadable start time of a pid we are not
//            allowed to signal (EPERM) may not keep a lock alive forever (6 h bound)
//   Opus L7  a probe result is cached for 60 s (was 5 min)
//   Opus L5 / Sonnet L14  REEL_TEST_BOOT_MS and REEL_TEST_CRASH_AT work only with REEL_TEST=1, otherwise ignored with ONE warning; render.mjs uses the shared ENGINE constant
//   Opus L6  several _npx copies of the same puppeteer-core version: the lowest hash still wins, but the choice is announced and the pin is named
// No browser, no lock use: a private lock/queue folder and injected probes. (The one real PowerShell probe test reads a SYSTEM-owned pid and skips where there is none.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmp } from './helpers/tmpdir.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), RUNNER = path.join(HERE, '..', '..', 'src', 'reels', 'engine');
const HOUR = 3_600_000, BOOT = Date.now() - 12 * HOUR;
const D = makeTmp(test, 'fix1-lock-');
Object.assign(process.env, { REEL_LOCK: path.join(D, 'lock'), REEL_QUEUE: path.join(D, 'queue'), REEL_FX_LOCK: path.join(D, 'fx.lock'), REEL_TEST: '1', REEL_TEST_BOOT_MS: String(BOOT) });
const Q = await import('../../src/reels/engine/lib/queue.mjs');

test.afterEach(() => { Q.setStartProbe(null); Q.setPidProbe?.(null); });

/** a pid of a service process we are NOT allowed to signal (EPERM) - the pid a dead render's number may be handed to; null where there is none (not Windows, or elevated) */
function systemPid() {
  if (process.platform !== 'win32') return null;
  const rows = spawnSync('tasklist', ['/FI', 'IMAGENAME eq svchost.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
  for (const l of rows) { const pid = Number(l.split('","')[1]); try { process.kill(pid, 0); } catch (e) { if (e.code === 'EPERM') return pid; } }
  return null;
}

// ---- H2
test('H2: the default probe reads the start time of a SYSTEM-owned pid (CIM CreationDate), which GetProcessById().StartTime cannot', { skip: process.platform !== 'win32' }, (t) => {
  const pid = systemPid(); if (!pid) { t.skip('no svchost.exe pid that this account may not signal'); return; }
  const start = Q.defaultStartProbe(pid);
  assert.ok(Number.isFinite(start), `the probe returned ${start} for pid ${pid}`);
  assert.ok(start > Date.now() - 400 * 24 * HOUR && start <= Date.now(), `start ${new Date(start).toISOString()} is not a plausible process start`);
});

test('H2: a dead render whose pid now belongs to a SYSTEM process is STALE (real probe, no injection)', { skip: process.platform !== 'win32' }, (t) => {
  const pid = systemPid(); if (!pid) { t.skip('no svchost.exe pid that this account may not signal'); return; }
  const hourAgo = Date.now() - HOUR;                                          // the record says the owner started an hour ago; the service started long before
  const j = Q.judge({ pid, start: hourAgo, boot: BOOT, since: hourAgo });
  assert.equal(j.stale, true, JSON.stringify(j)); assert.match(j.reason, /reused/);
});

const rec = (over = {}) => ({ pid: 4242, start: Date.now() - HOUR, boot: BOOT, since: Date.now() - HOUR, ...over });
const foreign = () => Q.setPidProbe((pid) => (pid === 4242 ? 'foreign' : 'alive'));

test('H2: same pid, EPERM, and the OS start time matches the record -> alive', () => {
  foreign(); const r = rec(); Q.setStartProbe(() => r.start + 40);
  const j = Q.judge(r); assert.equal(j.stale, false, JSON.stringify(j));
});

test('H2: same pid, EPERM, another start time -> stale (the pid was reused)', () => {
  foreign(); const r = rec(); Q.setStartProbe(() => r.start + 2 * HOUR);
  const j = Q.judge(r); assert.equal(j.stale, true); assert.match(j.reason, /reused/);
});

test('H2: EPERM + unknown start time + a record younger than 6 h -> alive (a live render is never cleared)', () => {
  foreign(); Q.setStartProbe(() => null);
  for (const age of [60_000, 5 * HOUR + 59 * 60_000]) {
    const r = rec({ start: Date.now() - age, since: Date.now() - age }), j = Q.judge(r);
    assert.equal(j.stale, false, `age ${age} ms: ${JSON.stringify(j)}`);
  }
});

test('H2: EPERM + unknown start time + a record older than 6 h -> stale (a wedge cannot last forever)', () => {
  foreign(); Q.setStartProbe(() => null);
  const old = Date.now() - 7 * HOUR, j = Q.judge(rec({ start: old, since: old }));
  assert.equal(j.stale, true, JSON.stringify(j)); assert.match(j.reason, /6 h|hours/);
  // the record is judged by the NEWER of its start and its lock time: a lock taken a minute ago by an old process is not cleared
  assert.equal(Q.judge(rec({ start: old, since: Date.now() - 60_000 })).stale, false);
});

test('H2: the bound applies only to EPERM pids: a pid we may signal whose start time is unknown stays alive, however old', () => {
  Q.setPidProbe(() => 'alive'); Q.setStartProbe(() => null);
  const old = Date.now() - 30 * HOUR;
  assert.equal(Q.judge(rec({ start: old, since: old, boot: BOOT })).stale, false);
});

// ---- L7
test('L7: a probe result is reused for 60 s, then asked again', () => {
  let calls = 0; Q.setStartProbe(() => { calls++; return 1000; });
  Q.startOf(7, 0); Q.startOf(7, 59_000); assert.equal(calls, 1, 'inside 60 s: cached');
  Q.startOf(7, 61_000); assert.equal(calls, 2, 'after 60 s: probed again');
});

test('H2: the probe still takes only a positive integer pid (nothing from a file reaches a command line)', () => {
  for (const bad of ['1; calc', '4242 & calc', -1, 0, 1.5, NaN, null, undefined, '4242']) assert.equal(Q.defaultStartProbe(bad), null, String(bad));
});

// ---- L5 / L14
function child(code, env) {
  const clean = { ...process.env }; delete clean.REEL_TEST; delete clean.REEL_TEST_BOOT_MS; delete clean.REEL_TEST_CRASH_AT;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: RUNNER, encoding: 'utf8', env: { ...clean, ...env } });
}
const URL_OF = (f) => JSON.stringify(new URL(`file:///${path.join(RUNNER, f).replace(/\\/g, '/')}`).href);

test('L5: REEL_TEST_BOOT_MS without REEL_TEST=1 is ignored with ONE warning naming the variable; with REEL_TEST=1 it works', () => {
  const code = `import { bootMs } from ${URL_OF('lib/queue.mjs')}; bootMs(); bootMs(); console.log('BOOT ' + bootMs());`;
  const off = child(code, { REEL_TEST_BOOT_MS: '12345' });
  assert.equal(off.status, 0, off.stderr); assert.notEqual(off.stdout.trim(), 'BOOT 12345', 'ignored');
  assert.equal(off.stderr.split(/\r?\n/).filter((l) => /REEL_TEST_BOOT_MS/.test(l)).length, 1, `one warning line, got: ${off.stderr}`);
  const on = child(code, { REEL_TEST_BOOT_MS: '12345', REEL_TEST: '1' });
  assert.equal(on.stdout.trim(), 'BOOT 12345'); assert.doesNotMatch(on.stderr, /REEL_TEST_BOOT_MS/);
});

test('L5: REEL_TEST_CRASH_AT without REEL_TEST=1 does not kill the process (one warning); with REEL_TEST=1 it does', () => {
  const code = `import { crashPoint } from ${URL_OF('lib/fsx.mjs')}; crashPoint('here'); crashPoint('here'); console.log('SURVIVED');`;
  const off = child(code, { REEL_TEST_CRASH_AT: 'here' });
  assert.equal(off.status, 0, `${off.status} ${off.stderr}`); assert.match(off.stdout, /SURVIVED/);
  assert.equal(off.stderr.split(/\r?\n/).filter((l) => /REEL_TEST_CRASH_AT/.test(l)).length, 1, `one warning line, got: ${off.stderr}`);
  const on = child(code, { REEL_TEST_CRASH_AT: 'here', REEL_TEST: '1' });
  assert.notEqual(on.status, 0); assert.doesNotMatch(on.stdout, /SURVIVED/);
});

test('L14: render.mjs takes the engine label from the shared ENGINE constant of windows.mjs', async () => {
  const { ENGINE } = await import('../../src/reels/engine/lib/windows.mjs');
  assert.equal(ENGINE, 'v1.2-p0');
  const src = fs.readFileSync(path.join(RUNNER, 'render.mjs'), 'utf8');
  assert.doesNotMatch(src, /['"]v1\.2-p0['"]/, 'render.mjs must not carry its own copy of the label');
  assert.match(src, /engine: ENGINE/);
});

// ---- L6
test('L6: three npx copies of the same puppeteer-core -> the lowest hash wins, and the choice is announced with the pin to set', async () => {
  const { findPuppeteer } = await import('../../src/reels/engine/lib/paths.mjs');
  const root = makeTmp(test, 'fix1-npm-');
  const put = (hash, version) => { const d = path.join(root, '_npx', hash, 'node_modules', 'puppeteer-core'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'puppeteer-core', version })); };
  put('ccc3', '25.16.0'); put('aaa1', '25.16.0'); put('bbb2', '25.16.0'); put('zzz9', '25.15.0');
  const said = [], found = findPuppeteer({ npmCache: root, pin: '25.16.x', warn: (m) => said.push(m) });
  assert.equal(path.basename(path.dirname(found.modules)), 'aaa1');
  assert.equal(said.length, 1, JSON.stringify(said));
  for (const h of ['aaa1', 'bbb2', 'ccc3']) assert.ok(said[0].includes(h), `the message lists ${h}`);
  assert.ok(!said[0].includes('zzz9'), 'another version is not a candidate');
  assert.match(said[0], /REEL_PUPPETEER/); assert.match(said[0], /puppeteerVersion/);
  said.length = 0; put('only', '25.17.0');
  assert.equal(path.basename(path.dirname(findPuppeteer({ npmCache: root, pin: '25.17.x', warn: (m) => said.push(m) }).modules)), 'only'); assert.equal(said.length, 0, 'a unique choice is silent');
});
