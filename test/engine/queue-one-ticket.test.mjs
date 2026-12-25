// queue-one-ticket.test.mjs - two acquire() calls from ONE process while the lock is held by someone else used to drop two tickets (the module keeps one `mine`), and the orphan of the first stayed
// at the head of the queue for ever ("position 2 of 2; held by nobody"). Now the second call shares the first: one ticket, and both resolve when the holder lets go.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const d = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-one-'));
Object.assign(process.env, { REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_LOCK_POLL_MS: '40' });
delete process.env.REEL_IGNORE_FX_LOCK;
const Q = await import('../../src/reels/engine/lib/queue.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tickets = () => (fs.existsSync(process.env.REEL_QUEUE) ? fs.readdirSync(process.env.REEL_QUEUE).filter((f) => f.endsWith('.json')) : []);

test('two acquire() calls in one process behind a live holder leave ONE ticket and both finish when the holder is gone', async (t) => {
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
  t.after(() => holder.kill());
  fs.mkdirSync(process.env.REEL_LOCK);
  fs.writeFileSync(path.join(process.env.REEL_LOCK, 'owner.txt'), `holder ${new Date().toISOString()} pid=${holder.pid}`);
  const logs = [], first = Q.acquire('first', { log: (m) => logs.push(m) }), second = Q.acquire('second', { log: (m) => logs.push(m) });
  await sleep(400);
  assert.equal(tickets().length, 1, `tickets: ${tickets().join(', ')}`);
  assert.equal(Q.isHeld(), false, 'the holder is alive: nothing is taken');
  holder.kill(); await new Promise((r) => holder.once('exit', r));
  await Promise.all([first, second]);
  assert.equal(Q.isHeld(), true);
  assert.deepEqual(tickets(), [], 'no ticket is left behind');
  Q.release();
  assert.equal(fs.existsSync(process.env.REEL_LOCK), false, 'the lock is released');
});
