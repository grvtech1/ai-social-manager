// The worker never stays stuck: a job past its time limit is stopped (and says why), the next
// job runs, and a worker loop that stopped moving is reported to the dashboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createWorker, workerHealth } from '../src/jobs/worker.js';
import { enqueue } from '../src/jobs/queue.js';

const quiet = { info() {}, warn() {}, error() {} };

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('a job that hangs is stopped at its limit and the next job runs', async () => {
  const db = freshDb();
  const handlers = { 'test.hang': () => new Promise(() => {}), 'test.ok': async () => ({ done: true }) };
  enqueue(db, { type: 'test.hang', idempotencyKey: 'hang', maxAttempts: 1 });
  enqueue(db, { type: 'test.ok', idempotencyKey: 'ok' });
  const worker = createWorker({ db, handlers, log: quiet, maxRunMs: () => 300 });
  worker.start();
  try {
    await until(() => db.get("SELECT status FROM jobs WHERE type = 'test.ok'").status === 'succeeded');
    const hung = db.get("SELECT status, last_error FROM jobs WHERE type = 'test.hang'");
    assert.equal(hung.status, 'failed');
    assert.match(hung.last_error, /longer than/);
  } finally {
    await worker.stop(1000);
  }
});

test('health: a stopped loop or a job running far too long is reported; a paused worker is fine', () => {
  const now = Date.now();
  assert.equal(workerHealth({ running: true, lastLoopAt: now - 5000, current: null }, now).ok, true);
  assert.match(workerHealth({ running: true, lastLoopAt: now - 10 * 60_000, current: null }, now).problem, /stopped moving/);
  const long = workerHealth({ running: true, lastLoopAt: now - 3 * 3_600_000, current: { type: 'content.render', since: now - 3 * 3_600_000 } }, now, () => 2 * 3_600_000);
  assert.match(long.problem, /content\.render.*180 min/);
  assert.equal(workerHealth({ running: false, lastLoopAt: now - 3_600_000, current: null }, now).ok, true, 'paused is not a problem');
});
