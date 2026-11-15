// 15 Nov 2026: the laptop slept, woke for 9 s at 05:07 (a wake timer) and slept again. A YouTube job started 2 s into that wake,
// touched the USB drive D: before it was back (9 disk errors, 2 NTFS journal failures) and froze until the next wake 7 h later.
// After a wake the worker now holds the next job for a short time, so drives and the network are ready. A fake clock: no real waits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createWorker, WAKE_GRACE_MS } from '../src/jobs/worker.js';
import { enqueue } from '../src/jobs/queue.js';

const HOUR = 3_600_000;

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** A worker whose clock and waits are fake: `plan(nthWait, ms)` returns how far the clock moves for that wait (a sleep = hours). */
function setup(plan) {
  const db = freshDb();
  let t = 1_000_000_000;
  const notes = [];
  const run = { ranAt: null, waits: 0 };
  const log = { info: (m) => notes.push(m), warn() {}, error() {} };
  const wait = async (ms) => {
    run.waits += 1;
    t += plan(run.waits, ms, db) ?? ms;
    await new Promise((r) => setImmediate(r));
  };
  const handlers = { 'test.job': async () => { run.ranAt = t; return { ok: true }; } };
  const worker = createWorker({ db, handlers, log, clock: () => t, wait });
  return { db, worker, notes, run, now: () => t };
}

test('after the PC wakes, the next job waits at least WAKE_GRACE_MS of awake time before it starts', async () => {
  let wokeAt = null;
  const s = setup((n, ms, db) => {
    if (n !== 1) return ms;
    enqueue(db, { type: 'test.job', idempotencyKey: 'after-wake' }); // the job became due while the PC slept
    wokeAt = 1_000_000_000 + 5 * HOUR;
    return 5 * HOUR; // the first idle wait spans a 5-hour sleep
  });
  s.worker.start();
  try {
    await until(() => s.run.ranAt !== null);
    assert.ok(WAKE_GRACE_MS >= 30_000 && WAKE_GRACE_MS <= 120_000, 'a short hold: drives are back in seconds, posts are not held long');
    assert.ok(s.run.ranAt - wokeAt >= WAKE_GRACE_MS, `held ${s.run.ranAt - wokeAt} ms after the wake`);
    assert.ok(s.notes.some((m) => /woke up/i.test(m)), 'the log says why the job waits');
  } finally {
    await s.worker.stop(1000);
  }
});

test('a second sleep during the hold starts the hold again', async () => {
  let secondWakeAt = null;
  const s = setup((n, ms, db) => {
    if (n === 1) {
      enqueue(db, { type: 'test.job', idempotencyKey: 'two-sleeps' });
      return 5 * HOUR;
    }
    if (n === 5) { // a few seconds into the hold the PC sleeps again (lid closed) for 7 hours
      secondWakeAt = s.now() + 7 * HOUR;
      return 7 * HOUR;
    }
    return ms;
  });
  s.worker.start();
  try {
    await until(() => s.run.ranAt !== null);
    assert.ok(secondWakeAt !== null, 'the second sleep happened during the hold');
    assert.ok(s.run.ranAt - secondWakeAt >= WAKE_GRACE_MS, `held ${s.run.ranAt - secondWakeAt} ms after the second wake`);
  } finally {
    await s.worker.stop(1000);
  }
});

test('without a sleep the worker takes a due job at once (no hold) and its loop keeps moving', async () => {
  let enqueuedAt = null;
  const s = setup((n, ms, db) => {
    if (n === 1) { enqueue(db, { type: 'test.job', idempotencyKey: 'no-sleep' }); enqueuedAt = s.now() + ms; }
    return ms;
  });
  s.worker.start();
  try {
    await until(() => s.run.ranAt !== null);
    assert.ok(s.run.ranAt - enqueuedAt < 10_000, `taken ${s.run.ranAt - enqueuedAt} ms after it was due`);
    assert.ok(!s.notes.some((m) => /woke up/i.test(m)), 'no wake was seen');
    assert.ok(s.now() - s.worker.status().lastLoopAt < 10_000, 'the loop time is the worker clock');
  } finally {
    await s.worker.stop(1000);
  }
});
