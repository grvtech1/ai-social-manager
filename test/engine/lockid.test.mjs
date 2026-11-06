// lockid.test.mjs - F6: lock owner identity (boot time + process start time), stale rules, release check, --lock-wait, lock-status --json.
// No browser. Fake boot time through REEL_TEST_BOOT_MS and a fake process-start probe (setStartProbe): no test depends on the wall clock, so a laptop that
// sleeps mid-test cannot break them. Real child processes where the behaviour is "another process takes / clears the lock", as in queue.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmp } from './helpers/tmpdir.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), RUNNER = path.join(HERE, '..', '..', 'src', 'reels', 'engine'), CHILD = path.join(HERE, 'fixtures', 'lockchild.mjs');
const DEAD = 99999999, HOUR = 3_600_000;
const BOOT = Date.now() - 6 * HOUR;                                     // the fake "this boot": fixed for the whole run and 6 h back, so every record made during the run is after it (a sleeping laptop only moves "now" later)

// the in-process module reads its folders from the environment when it is first imported
const D = makeTmp(test, 'lockid-');
Object.assign(process.env, { REEL_LOCK: path.join(D, 'lock'), REEL_QUEUE: path.join(D, 'queue'), REEL_FX_LOCK: path.join(D, 'fx.lock'), REEL_LOCK_POLL_MS: '20', REEL_TEST: '1', REEL_TEST_BOOT_MS: String(BOOT) });
delete process.env.REEL_IGNORE_FX_LOCK; delete process.env.REEL_LOCK_WAIT_MIN;
const Q = await import('../../src/reels/engine/lib/queue.mjs');
const { EngineError } = await import('../../src/reels/engine/lib/result.mjs');
const LOCK = process.env.REEL_LOCK, QUEUE = process.env.REEL_QUEUE, FX = process.env.REEL_FX_LOCK;
const MY_START = Q.identity().start;

function reset() {
  Q.release(); Q.setStartProbe(null);
  for (const p of [LOCK, QUEUE, FX]) fs.rmSync(p, { recursive: true, force: true });
  process.env.REEL_TEST_BOOT_MS = String(BOOT);
}
const putOwner = (line) => { fs.mkdirSync(LOCK, { recursive: true }); fs.writeFileSync(path.join(LOCK, 'owner.txt'), line); };
const putTicket = (ts, rec) => {
  fs.mkdirSync(QUEUE, { recursive: true });
  fs.writeFileSync(path.join(QUEUE, `${String(ts).padStart(15, '0')}-${String(rec.pid).padStart(8, '0')}.json`), JSON.stringify({ owner: 'someone', job: 'render', ts, ...rec }));
};
const tryAcquire = (maxWaitMs = 200) => Q.acquire('lockid test', { maxWaitMs, pollMs: 20, log: () => {} }).then(() => null, (e) => e);

/** a private arena for child processes */
function arena(extra = {}) {
  const d = makeTmp(test, 'lockid-c-');
  const env = { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_LOCK_POLL_MS: '40', ...extra };
  delete env.REEL_IGNORE_FX_LOCK; if (!('REEL_LOCK_WAIT_MIN' in extra)) delete env.REEL_LOCK_WAIT_MIN;
  const log = path.join(d, 'log.txt');
  const child = (name, hold, maxWait = '') => new Promise((res) => spawn(process.execPath, [CHILD, name, String(hold), log, maxWait], { env, stdio: 'ignore' }).on('exit', res));
  const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const status = (...args) => new Promise((res) => { let s = ''; const p = spawn(process.execPath, [path.join(RUNNER, 'lock-status.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'ignore'] }); p.stdout.on('data', (x) => { s += x; }); p.on('close', (c) => res({ c, s, last: s.split(/\r?\n/).filter((l) => l.trim()).pop() })); });
  return { d, env, log, child, lines, status, lock: env.REEL_LOCK, queue: env.REEL_QUEUE, fx: env.REEL_FX_LOCK };
}
const mkOwner = (a, line) => { fs.mkdirSync(a.lock, { recursive: true }); fs.writeFileSync(path.join(a.lock, 'owner.txt'), line); };

test('the owner record keeps the old line and adds start, boot and host; tickets carry the same fields', async () => {
  reset();
  assert.equal(await tryAcquire(2000), null);
  const text = fs.readFileSync(path.join(LOCK, 'owner.txt'), 'utf8');
  assert.match(text, new RegExp(`^lockid test \\S+ pid=${process.pid} start=${MY_START} boot=${BOOT} host=\\S+$`));
  assert.equal(Q.readOwner().pid, process.pid); assert.equal(Q.readOwner().start, MY_START); assert.equal(Q.readOwner().boot, BOOT);
  Q.release(); assert.ok(!fs.existsSync(LOCK));
  putOwner(`other ${new Date().toISOString()} pid=${process.pid}`);                          // a live owner: our acquire waits, its ticket is visible meanwhile
  const p = tryAcquire(100_000);
  for (let i = 0; i < 500 && !(fs.existsSync(QUEUE) && fs.readdirSync(QUEUE).length); i++) await new Promise((r) => setTimeout(r, 10));
  const t = JSON.parse(fs.readFileSync(path.join(QUEUE, fs.readdirSync(QUEUE)[0]), 'utf8'));
  assert.deepEqual([t.pid, t.start, t.boot, typeof t.host], [process.pid, MY_START, BOOT, 'string']);
  fs.rmSync(LOCK, { recursive: true }); assert.equal(await p, null); Q.release();
});

test('a lock whose boot is before this boot is cleared by the queue head', async () => {
  const a = arena({ REEL_TEST_BOOT_MS: String(BOOT) });
  mkOwner(a, `old ${new Date().toISOString()} pid=${process.pid} boot=${BOOT - HOUR}`);       // the pid is alive (this test) - only the boot says it is from before the restart
  assert.equal(await a.child('A', 20, '4000'), 0, 'stale lock cleared, A ran');
  assert.deepEqual(a.lines().map((l) => l.split(' ')[0]), ['start', 'end']);
});

test('a pre-boot ticket does not block the queue', async () => {
  const a = arena({ REEL_TEST_BOOT_MS: String(BOOT) });
  fs.mkdirSync(a.queue, { recursive: true });
  const ts = Date.now() - 5000;                                                               // sorts before the ticket of the child
  fs.writeFileSync(path.join(a.queue, `${String(ts).padStart(15, '0')}-${String(process.pid).padStart(8, '0')}.json`), JSON.stringify({ pid: process.pid, owner: 'ghost of the last boot', ts, boot: BOOT - HOUR }));
  assert.equal(await a.child('A', 20, '4000'), 0);
});

test('alive pid + wrong start time = stale (judge, and the queue head clears the lock)', async () => {
  reset();
  Q.setStartProbe(() => MY_START + 60_000);                                                   // the OS says this pid started a minute after what the record claims
  const rec = { pid: process.pid, start: MY_START, boot: BOOT, since: BOOT };
  const j = Q.judge(rec); assert.equal(j.stale, true); assert.equal(j.alive, true); assert.match(j.reason, /pid reused|started/);
  putOwner(`reused ${new Date().toISOString()} pid=${process.pid} start=${MY_START} boot=${BOOT}`);
  assert.equal(await tryAcquire(2000), null); assert.equal(Q.isHeld(), true); Q.release();
});

test('alive pid + matching start = waited for', async () => {
  reset();
  Q.setStartProbe(() => MY_START + 1000);                                                     // inside the 5 s tolerance
  putOwner(`live ${new Date().toISOString()} pid=${process.pid} start=${MY_START} boot=${BOOT}`);
  assert.equal(Q.judge(Q.readOwner()).stale, false);
  const e = await tryAcquire(150);
  assert.ok(e instanceof EngineError && e.code === 'engine_busy', String(e));
  assert.ok(fs.existsSync(LOCK), 'the live owner\'s lock is untouched');
});

test('probe unknown = waited for', async () => {
  reset();
  Q.setStartProbe(() => null);                                                                // powershell blocked / access denied / unsupported OS
  putOwner(`live ${new Date().toISOString()} pid=${process.pid} start=${MY_START + 99_000_000} boot=${BOOT}`);
  assert.equal(Q.judge(Q.readOwner()).stale, false);
  const e = await tryAcquire(150);
  assert.equal(e?.code, 'engine_busy'); assert.ok(fs.existsSync(LOCK));
});

test('a live owner whose OS start time matches is never cleared by the boot rule (os.uptime may not count sleep)', () => {
  reset();
  Q.setStartProbe(() => MY_START);
  const j = Q.judge({ pid: process.pid, start: MY_START, boot: BOOT - 10 * HOUR, since: BOOT - 10 * HOUR });
  assert.equal(j.stale, false); assert.match(j.reason, /alive/);
  Q.setStartProbe(() => null);                                                                // identity cannot be confirmed: now the boot rule applies
  assert.equal(Q.judge({ pid: process.pid, start: MY_START, boot: BOOT - 10 * HOUR, since: BOOT - 10 * HOUR }).stale, true);
});

test('the boot rule: 120 s of slack; a legacy record (no boot field) is judged by the lock folder time', () => {
  reset();
  Q.setStartProbe(() => null);
  assert.equal(Q.judge({ pid: process.pid, boot: BOOT - 119_000 }).stale, false);
  assert.equal(Q.judge({ pid: process.pid, boot: BOOT - 121_000 }).stale, true);
  assert.equal(Q.judge({ pid: null, since: BOOT + 5_000 }).stale, false, 'a legacy lock created after the boot');
  const old = Q.judge({ pid: null, since: BOOT - HOUR });
  assert.equal(old.stale, true); assert.match(old.reason, /before this boot/);
  assert.equal(Q.judge({ pid: DEAD, boot: BOOT }).stale, true); assert.match(Q.judge({ pid: DEAD, boot: BOOT }).reason, /gone/);
  assert.equal(Q.judge({ pid: null, since: BOOT + 1 }).alive, null, 'no pid: liveness unknown');
});

test('release never deletes a lock it does not own', async () => {
  reset();
  assert.equal(await tryAcquire(2000), null);
  putOwner(`someone else ${new Date().toISOString()} pid=${process.pid + 1} start=${MY_START} boot=${BOOT}`);   // our lock was cleared as stale and re-taken by another process
  Q.release();
  assert.ok(fs.existsSync(LOCK), 'the other owner\'s lock is still there');
  assert.equal(Q.isHeld(), false, 'but we no longer think we hold it');
  reset();
  assert.equal(await tryAcquire(2000), null); Q.release(); assert.ok(!fs.existsSync(LOCK), 'our own lock is removed');
});

test('--lock-wait 0 -> engine_busy at once, with the holder and the position', { timeout: 15000 }, async () => {
  reset();
  putOwner(`other ${new Date().toISOString()} pid=${process.pid}`);
  const e = await Q.acquire('x', { maxWaitMs: 0, pollMs: 600_000, log: () => {} }).then(() => null, (err) => err);   // one poll would take 10 minutes: "at once" means no poll
  assert.ok(e instanceof EngineError, String(e)); assert.equal(e.code, 'engine_busy'); assert.match(e.message, /^render lock not available/);
  assert.deepEqual([e.details.holderAlive, e.details.position, e.details.waitedMin, e.details.fx], [true, 1, 0, false]);
  assert.equal(e.details.holder.pid, process.pid);
  assert.deepEqual(fs.existsSync(QUEUE) ? fs.readdirSync(QUEUE) : [], [], 'our ticket is gone');
  fs.rmSync(FX, { force: true }); fs.writeFileSync(FX, 'effects workflow'); fs.rmSync(LOCK, { recursive: true });
  const f = await Q.acquire('x', { maxWaitMs: 0, pollMs: 600_000, log: () => {} }).then(() => null, (err) => err);
  assert.equal(f.code, 'engine_busy'); assert.equal(f.details.fx, true); assert.equal(f.details.reason, 'fx-lock'); assert.match(f.message, /fx-test\.lock/);
});

test('REEL_LOCK_WAIT_MIN=0 means try once (0 is not replaced by the 40 min default)', async () => {
  const a = arena({ REEL_LOCK_WAIT_MIN: '0' });
  mkOwner(a, `other ${new Date().toISOString()} pid=${process.pid}`);
  assert.equal(await a.child('A', 20), 3);                                                    // lockchild: exit 3 = the lock was not available
  assert.match(a.lines().pop(), /error:render lock not available/);
});

test('the start-time probe: cached per pid for 60 seconds (injected clock), the pid is a number only', () => {
  reset();
  let calls = 0; Q.setStartProbe(() => { calls++; return 42; });
  assert.equal(Q.startOf(1234, 1_000), 42); assert.equal(Q.startOf(1234, 1_000 + 59_000), 42); assert.equal(calls, 1);
  assert.equal(Q.startOf(1234, 1_000 + 61_000), 42); assert.equal(calls, 2);
  assert.equal(Q.startOf(1235, 1_000), 42); assert.equal(calls, 3, 'a different pid has its own entry');
  Q.setStartProbe(null);
  for (const bad of ['1; calc', '12abc', -4, 0, 1.5, NaN, null, undefined, {}]) assert.equal(Q.defaultStartProbe(bad), null, `refused: ${String(bad)}`);
});

test('the real probe reads the start time of this very process (PowerShell on Windows, /proc on Linux)', { timeout: 20000 }, () => {
  const t = Q.defaultStartProbe(process.pid), expect = Date.now() - process.uptime() * 1000;
  if (t === null) { assert.ok(!['win32', 'linux'].includes(process.platform), 'the probe returned unknown on a supported OS'); return; }
  assert.ok(Math.abs(t - expect) < 5000, `probe ${new Date(t).toISOString()} vs node ${new Date(expect).toISOString()}`);
});

test('lock-status --json: states free / held / stale / legacy-held, reasons, queue, then RESULT; exit 0 free, 1 otherwise', { timeout: 60000 }, async () => {
  const a = arena({ REEL_TEST_BOOT_MS: String(Date.now() - HOUR) });                          // "this boot" was an hour ago: records written now are after it
  const last = (r) => JSON.parse(r.last.slice(7)), snap = (r) => JSON.parse(r.s.slice(0, r.s.indexOf('RESULT ')));

  let r = await a.status('--json');
  assert.equal(r.c, 0); assert.ok(r.last.startsWith('RESULT ')); assert.equal(snap(r).state, 'free'); assert.deepEqual([last(r).ok, last(r).code, last(r).state], [true, 'ok', 'free']);

  mkOwner(a, `x ${new Date().toISOString()} pid=${process.pid}`);
  r = await a.status('--json');
  assert.equal(r.c, 1); assert.equal(snap(r).state, 'held'); assert.equal(snap(r).holder.alive, true); assert.match(snap(r).holder.reason, /alive/);
  assert.deepEqual([last(r).ok, last(r).code, last(r).exit, last(r).retryable], [false, 'engine_busy', 1, true]);

  mkOwner(a, `x ${new Date().toISOString()} pid=${DEAD}`);
  r = await a.status('--json');
  assert.equal(snap(r).state, 'stale'); assert.equal(snap(r).holder.alive, false); assert.match(snap(r).holder.reason, /gone/);

  mkOwner(a, 'old runner 2026-11-04T10:00:00Z');
  r = await a.status('--json');
  assert.equal(snap(r).state, 'legacy-held'); assert.equal(snap(r).holder.pid, null); assert.match(snap(r).holder.reason, /no pid/);

  mkOwner(a, `x ${new Date().toISOString()} pid=${process.pid} boot=${Date.now() - 10 * HOUR}`);   // alive pid but recorded before this boot, identity not confirmable
  fs.mkdirSync(a.queue, { recursive: true });
  fs.writeFileSync(path.join(a.queue, `${String(Date.now()).padStart(15, '0')}-${String(DEAD).padStart(8, '0')}.json`), JSON.stringify({ pid: DEAD, owner: 'gone one', ts: Date.now() - 120000 }));
  fs.writeFileSync(path.join(a.queue, `${String(Date.now() + 1).padStart(15, '0')}-${String(process.pid).padStart(8, '0')}.json`), JSON.stringify({ pid: process.pid, owner: 'live one', ts: Date.now() }));
  r = await a.status('--json');
  assert.equal(snap(r).state, 'stale'); assert.match(snap(r).holder.reason, /before this boot/);
  const [q1, q2] = snap(r).queue;
  assert.deepEqual([q1.pid, q1.alive, q1.stale, /gone/.test(q1.reason)], [DEAD, false, true, true]);
  assert.deepEqual([q2.pid, q2.alive, q2.stale], [process.pid, true, false]);
  assert.equal(typeof snap(r).boot, 'number');

  fs.rmSync(a.lock, { recursive: true }); fs.writeFileSync(a.fx, 'effects workflow');
  r = await a.status('--json');
  assert.equal(r.c, 1); assert.equal(snap(r).state, 'free'); assert.equal(snap(r).fx, true);
});
