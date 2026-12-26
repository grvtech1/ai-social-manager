// One database write that fails (a full or locked disk) never stops the worker, and nothing is sent twice because of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createWorker, workerHealth } from '../src/jobs/worker.js';
import { createScheduler } from '../src/jobs/scheduler.js';
import { enqueue } from '../src/jobs/queue.js';
import { updateOps } from '../src/core/settings.js';
import { IntegrationError } from '../src/core/errors.js';
import { nowIso } from '../src/core/util.js';

const quiet = { info() {}, warn() {}, error() {} };
const diskFull = () => Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
const soon = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))); // the worker's waits, shortened
const SAID = 'The app could not save its work. Free some disk space.';

async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** The database, refusing the first `times` statements that match: what a full or locked disk does. */
function flaky(db, matches, times = 1) {
  let left = times;
  const guard = (name) => (sql, ...p) => {
    if (left > 0 && matches(String(sql))) { left -= 1; throw diskFull(); }
    return db[name](sql, ...p);
  };
  const wrapped = { ...db, get: guard('get'), all: guard('all'), run: guard('run'), tx: (fn) => db.tx(() => fn(wrapped)) };
  return Object.assign(wrapped, { refused: () => times - left });
}

async function runWith(db, broken, handlers, types, check, options = {}) {
  for (const type of types) enqueue(db, { type, idempotencyKey: type, maxAttempts: 1 });
  const worker = createWorker({ db: broken, handlers, log: quiet, wait: soon, ...options });
  worker.start();
  try { await check(worker); } finally { await worker.stop(3000); }
}
const statusOf = (db, type) => db.get('SELECT status FROM jobs WHERE type = ?', type).status;
const ok = { 'test.first': async () => ({}), 'test.next': async () => ({}) };

test('the settings cannot be read once: the worker goes on and says the work could not be saved', async () => {
  const db = freshDb();
  const broken = flaky(db, (sql) => sql.includes("key = 'ops'"));
  await runWith(db, broken, ok, ['test.next'], async (worker) => {
    await until(() => statusOf(db, 'test.next') === 'succeeded');
    assert.equal(broken.refused(), 1);
    assert.equal(worker.status().lastProblem.text, SAID);
    assert.equal(workerHealth(worker.status()).ok, false);
  });
});

test('a failure that cannot be written: the job keeps its lease, is not run again, and the next job runs', async () => {
  const db = freshDb();
  let runs = 0;
  const handlers = { ...ok, 'test.first': async () => { runs += 1; throw new Error('boom'); } };
  const broken = flaky(db, (sql) => sql.startsWith("UPDATE jobs SET status = 'failed'"));
  await runWith(db, broken, handlers, ['test.first', 'test.next'], async (worker) => {
    await until(() => statusOf(db, 'test.next') === 'succeeded');
    assert.equal(runs, 1);
    assert.equal(statusOf(db, 'test.first'), 'running', 'the row is left to its lease, not closed by force');
    assert.deepEqual(worker.liveJobIds(), []);
    assert.equal(worker.status().current, null);
  });
});

test('a heartbeat that cannot be written does not end the app or the job', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const db = freshDb();
  let release, started = false;
  const gate = new Promise((r) => { release = r; });
  const handlers = { ...ok, 'test.first': async () => { started = true; await gate; } };
  const broken = flaky(db, (sql) => sql.startsWith('UPDATE jobs SET lease_expires_at'));
  await runWith(db, broken, handlers, ['test.first', 'test.next'], async (worker) => {
    try {
      await until(() => started);
      t.mock.timers.tick(60_000);
      assert.equal(broken.refused(), 1);
      assert.equal(worker.status().lastProblem.text, SAID);
      release();
      await until(() => statusOf(db, 'test.first') === 'succeeded' && statusOf(db, 'test.next') === 'succeeded');
    } finally { release(); }
  });
});

test('the time limit still cancels the job when its note cannot be written', async () => {
  const db = freshDb();
  const handlers = { ...ok, 'test.first': (_, ctx) => new Promise((_resolve, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true })) };
  const broken = flaky(db, (sql) => sql.startsWith('UPDATE jobs SET last_error = ?'));
  await runWith(db, broken, handlers, ['test.first', 'test.next'], async () => {
    await until(() => statusOf(db, 'test.next') === 'succeeded');
    assert.equal(broken.refused(), 1);
    assert.equal(statusOf(db, 'test.first'), 'failed');
  }, { maxRunMs: () => 100 });
});

test('a publish.post whose failure cannot be written is never sent twice: recovery asks the platform', async () => {
  const db = freshDb();
  const at = nowIso();
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('pst_1', 'cnt_x', 'youtube', 'ver_x', 'apr_x', 'uploading', 'api', ?, ?)", at, at);
  updateOps(db, { paused: { scheduler: true } }, 'test'); // the tick only recovers
  let sends = 0;
  const handlers = { 'publish.post': async () => { sends += 1; throw new IntegrationError('the network ended', { retryable: true }); } };
  const job = enqueue(db, { type: 'publish.post', payload: { postId: 'pst_1' }, idempotencyKey: 'publish:pst_1:1', maxAttempts: 4 });
  const broken = flaky(db, (sql) => sql.startsWith("UPDATE jobs SET status = 'failed'"));
  const worker = createWorker({ db: broken, handlers, log: quiet, wait: soon, types: ['publish.post'] });
  worker.start();
  try {
    await until(() => broken.refused() === 1 && worker.status().current === null);
    await new Promise((r) => setTimeout(r, 200)); // many idle polls later
    assert.equal(sends, 1);
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'running');
    db.run("UPDATE jobs SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", job.id); // five minutes later
    createScheduler({ db, getSettings: () => settingsFor(db), log: quiet, liveJobs: () => worker.liveJobIds() }).tick();
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'failed');
    assert.equal(db.get("SELECT state FROM posts WHERE id = 'pst_1'").state, 'needs_reconciliation');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.reconcile'").n, 1);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post'").n, 1);
    assert.equal(sends, 1);
  } finally { await worker.stop(3000); }
});

test('health: a write that failed is told for ten minutes, also from the publish lane, not when he paused the work', () => {
  const now = Date.now();
  const lastProblem = { at: now - 60_000, text: SAID };
  const status = { running: true, lastLoopAt: now, current: null, lastProblem };
  assert.equal(workerHealth(status, now).problem, SAID);
  assert.equal(workerHealth({ ...status, lastLoopAt: now + 10 * 60_000 }, now + 10 * 60_000).ok, true);
  assert.equal(workerHealth({ ...status, running: false }, now).ok, true);
  assert.equal(workerHealth({ running: true, lastLoopAt: now, current: null, lane: status }, now).ok, false);
});
