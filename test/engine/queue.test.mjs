// FIFO render queue (lib/queue.mjs): order is preserved, no two holders overlap, a dead owner / dead ticket is recovered by pid (never by age),
// a live owner is waited for, fx-test.lock is waited for and can be ignored. Real child processes; lock + queue live in a temp folder (REEL_LOCK / REEL_QUEUE).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lockchild.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEAD = 99999999;

function arena() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-'));
  const env = { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_LOCK_POLL_MS: '60' };
  delete env.REEL_IGNORE_FX_LOCK;
  const log = path.join(d, 'log.txt');
  const child = (name, hold, maxWait = '') => new Promise((res) => {
    const p = spawn(process.execPath, [CHILD, name, String(hold), log, maxWait], { env, stdio: 'ignore' });
    p.on('exit', (code) => res(code));
  });
  const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(' ')) : []);
  return { d, env, log, child, lines, lock: env.REEL_LOCK, queue: env.REEL_QUEUE, fx: env.REEL_FX_LOCK };
}

test('three waiters get the lock in arrival order and never overlap', async () => {
  const a = arena();
  const runs = [a.child('A', 700), sleep(250).then(() => a.child('B', 300)), sleep(500).then(() => a.child('C', 300))];
  const codes = await Promise.all(runs);
  assert.deepEqual(codes, [0, 0, 0]);
  const L = a.lines().map(([ev, name, t]) => [ev, name, +t]);
  assert.deepEqual(L.map(([ev, n]) => `${ev}:${n}`), ['start:A', 'end:A', 'start:B', 'end:B', 'start:C', 'end:C']);   // strict alternation = no overlap, FIFO
  assert.ok(!fs.existsSync(a.lock), 'lock released');
  assert.deepEqual(fs.existsSync(a.queue) ? fs.readdirSync(a.queue) : [], [], 'no tickets left behind');
});

test('a ticket whose process is dead does not block the queue (pid, not age)', async () => {
  const a = arena();
  fs.mkdirSync(a.queue, { recursive: true });
  fs.writeFileSync(path.join(a.queue, `${String(Date.now() - 5000).padStart(15, '0')}-${String(DEAD).padStart(8, '0')}.json`), JSON.stringify({ pid: DEAD, owner: 'ghost', ts: Date.now() - 5000 }));
  assert.equal(await a.child('A', 50, '5000'), 0);
  assert.deepEqual(a.lines().map((l) => l[0]), ['start', 'end']);
});

test('a lock left by a dead owner is cleared by the next in the queue; a live owner is waited for', async () => {
  const a = arena();
  fs.mkdirSync(a.lock);
  fs.writeFileSync(path.join(a.lock, 'owner.txt'), `crashed ${new Date().toISOString()} pid=${DEAD}`);
  assert.equal(await a.child('A', 50, '5000'), 0, 'stale lock cleared, A runs');
  fs.mkdirSync(a.lock);
  fs.writeFileSync(path.join(a.lock, 'owner.txt'), `me ${new Date().toISOString()} pid=${process.pid}`);          // this test process is alive
  assert.equal(await a.child('B', 50, '600'), 3, 'a live owner is never taken from');
  assert.match(a.lines().pop().join(' '), /error:render lock not available/);
  assert.ok(fs.existsSync(a.lock), 'the live owner\'s lock is untouched');
});

test('an old-style lock (no pid) is never cleared automatically', async () => {
  const a = arena();
  fs.mkdirSync(a.lock);
  fs.writeFileSync(path.join(a.lock, 'owner.txt'), 'old runner 2026-11-04T10:00:00Z');
  assert.equal(await a.child('A', 50, '500'), 3);
  assert.ok(fs.existsSync(a.lock));
});

test('fx-test.lock is waited for (never touched); REEL_IGNORE_FX_LOCK=1 skips the wait', async () => {
  const a = arena();
  fs.writeFileSync(a.fx, 'effects workflow');
  const t0 = Date.now(), run = a.child('A', 50);
  await sleep(500); assert.equal(a.lines().length, 0, 'still waiting for the effects lock');
  fs.rmSync(a.fx); assert.equal(await run, 0); assert.ok(Date.now() - t0 >= 500);
  fs.writeFileSync(a.fx, 'effects workflow');
  const env2 = { ...a.env, REEL_IGNORE_FX_LOCK: '1' };
  const code = await new Promise((res) => spawn(process.execPath, [CHILD, 'B', '50', a.log], { env: env2, stdio: 'ignore' }).on('exit', res));
  assert.equal(code, 0); assert.ok(fs.existsSync(a.fx), 'the effects lock is never removed');
});

test('lock-status reports owner, queue and dead processes', async () => {
  const a = arena();
  fs.mkdirSync(a.lock); fs.writeFileSync(path.join(a.lock, 'owner.txt'), `x ${new Date().toISOString()} pid=${process.pid}`);
  fs.mkdirSync(a.queue, { recursive: true });
  fs.writeFileSync(path.join(a.queue, `${String(Date.now()).padStart(15, '0')}-${String(DEAD).padStart(8, '0')}.json`), JSON.stringify({ pid: DEAD, owner: 'gone one', ts: Date.now() - 120000 }));
  const out = await new Promise((res) => { let s = ''; const p = spawn(process.execPath, [path.join(path.dirname(CHILD), '..', '..', '..', 'src', 'reels', 'engine', 'lock-status.mjs')], { env: a.env }); p.stdout.on('data', (d) => { s += d; }); p.on('exit', (c) => res({ c, s })); });
  assert.equal(out.c, 1);
  assert.match(out.s, /HELD by "x .* pid=\d+" .*process alive/);
  assert.match(out.s, /1\. pid 99999999 DEAD/);
});
