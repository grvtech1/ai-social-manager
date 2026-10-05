// Cancellation must settle before the next job. Uncooperative work is quarantined and fenced.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createWorker, workerHealth } from '../src/jobs/worker.js';
import { enqueue } from '../src/jobs/queue.js';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { createContentItem } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';

const quiet = { info() {}, warn() {}, error() {} };

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('a cooperative job is cancelled at its limit before the next job runs', async () => {
  const db = freshDb();
  const handlers = { 'test.hang': (_, ctx) => new Promise((_, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true })), 'test.ok': async () => ({ done: true }) };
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

test('uncooperative work retains the worker slot, blocks late writes, and cannot be retried while live', async () => {
  const db = freshDb();
  let release, blocked, next = false;
  const gate = new Promise(r => { release = r; });
  const handlers = {
    'test.late': async () => {
      await gate;
      try { db.audit('test', 'late_write', 'job', {}); } catch (err) { blocked = err.code; }
    },
    'test.next': async () => { next = true; },
  };
  const j = enqueue(db, { type: 'test.late', idempotencyKey: 'late' });
  enqueue(db, { type: 'test.next', idempotencyKey: 'next' });
  const worker = createWorker({ db, handlers, log: quiet, maxRunMs: () => 100 });
  worker.start();
  try {
    await until(() => worker.status().current?.cancelling);
    assert.equal(next, false);
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', j.id).status, 'running');
    assert.match(workerHealth(worker.status()).problem, /Cancellation is pending/);
    await worker.stop(10);
    worker.start();
    assert.equal(worker.status().running, false, 'a second loop cannot start over a live handler');
    release();
    await until(() => worker.status().current === null);
    assert.equal(blocked, 'job_timeout');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'late_write'").n, 0);
    worker.start();
    await until(() => next);
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', j.id).status, 'failed');
  } finally { release(); await worker.stop(3000); }
});

test('a superseded lease cannot write or complete another execution', async () => {
  const db = freshDb();
  let release, started = false, blocked;
  const gate = new Promise(r => { release = r; });
  const job = enqueue(db, { type: 'test.old', idempotencyKey: 'old' });
  const worker = createWorker({ db, log: quiet, handlers: { 'test.old': async () => {
    started = true; await gate;
    try { db.audit('test', 'obsolete_write', null, {}); } catch (err) { blocked = err.code; }
  } } });
  worker.start();
  try {
    await until(() => started);
    db.run("UPDATE jobs SET lease_owner = 'replacement', attempts = attempts + 1 WHERE id = ?", job.id);
    release(); await until(() => worker.status().current === null);
    assert.equal(blocked, 'job_obsolete');
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'running');
  } finally { release(); await worker.stop(3000); }
});

test('a cancelled render is finalized outside its fenced handler, preserving unrelated history', async () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Render timeout', series: 'ai-in-30', pillar: 'tutorial' });
  db.run("UPDATE content_items SET state='scripted' WHERE id=?", item.id);
  db.run("INSERT INTO renders (id,content_id,version_id,status,created_at) VALUES ('old-render',?,'v-old','running','2000-01-01T00:00:00.000Z')", item.id);
  const job = enqueue(db, { type: 'content.render', payload: { contentId: item.id }, idempotencyKey: 'render-timeout' });
  const worker = createWorker({ db, log: quiet, maxRunMs: () => 100, handlers: {
    'content.render': async (_, ctx) => {
      db.run("INSERT INTO renders (id,content_id,version_id,status,created_at) VALUES ('new-render',?,'v-new','running',?)", item.id, nowIso());
      await new Promise((_, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true }));
    },
  } });
  worker.start();
  try {
    await until(() => db.get('SELECT status FROM jobs WHERE id=?', job.id).status === 'failed');
    assert.equal(db.get("SELECT status FROM renders WHERE id='new-render'").status, 'failed');
    assert.equal(db.get("SELECT status FROM renders WHERE id='old-render'").status, 'running');
    assert.equal(db.get('SELECT state FROM content_items WHERE id=?', item.id).state, 'failed');
  } finally { await worker.stop(3000); }
});

test('timeout kills an actual child process before releasing the next job', async () => {
  const db = freshDb();
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'cancel-child-'));
  const ready = path.join(dir, 'ready'), late = path.join(dir, 'late');
  let next = false;
  const childCode = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(ready)},'ready');setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},'late'),3000);`;
  enqueue(db, { type: 'test.process', idempotencyKey: 'process' });
  enqueue(db, { type: 'test.next', idempotencyKey: 'after-process' });
  const worker = createWorker({ db, log: quiet, maxRunMs: () => 1200, handlers: {
    'test.process': () => runBinary(process.execPath, ['-e', childCode]),
    'test.next': async () => { next = true; },
  } });
  worker.start();
  try {
    await until(() => fs.existsSync(ready));
    await until(() => next);
    await new Promise(r => setTimeout(r, 2200));
    assert.equal(fs.existsSync(late), false, 'child cannot perform its delayed file write');
    assert.equal(db.get("SELECT status FROM jobs WHERE type='test.process'").status, 'failed');
  } finally { await worker.stop(3000); }
});

test('health: a stopped loop or a job running far too long is reported; a paused worker is fine', () => {
  const now = Date.now();
  assert.equal(workerHealth({ running: true, lastLoopAt: now - 5000, current: null }, now).ok, true);
  assert.match(workerHealth({ running: true, lastLoopAt: now - 10 * 60_000, current: null }, now).problem, /stopped moving/);
  const long = workerHealth({ running: true, lastLoopAt: now - 3 * 3_600_000, current: { type: 'content.render', since: now - 3 * 3_600_000 } }, now, () => 2 * 3_600_000);
  assert.match(long.problem, /content\.render.*180 min/);
  assert.equal(workerHealth({ running: false, lastLoopAt: now - 3_600_000, current: null }, now).ok, true, 'paused is not a problem');
});

test('start cannot create a second loop while an idle stop is still pending', async () => {
  const db = freshDb();
  const worker = createWorker({ db, handlers: {}, log: quiet });
  worker.start();
  await worker.stop(1);
  worker.start();
  assert.equal(worker.status().running, false);
  await worker.stop(3000);
  worker.start();
  assert.equal(worker.status().running, true);
  await worker.stop(3000);
});
