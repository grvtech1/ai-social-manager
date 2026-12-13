import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { enqueue, claimNext, fail, complete, recoverExpiredLeases, retryJob, backoffMs, getJob, resumePaused } from '../src/jobs/queue.js';

test('idempotency keys prevent duplicate jobs, including after completion', () => {
  const db = freshDb();
  const a = enqueue(db, { type: 'research.run', idempotencyKey: 'research:2026-10-02' });
  const b = enqueue(db, { type: 'research.run', idempotencyKey: 'research:2026-10-02' });
  assert.equal(a.id, b.id);
  const job = claimNext(db, 'w', 60_000);
  complete(db, job.id, { ok: true });
  const c = enqueue(db, { type: 'research.run', idempotencyKey: 'research:2026-10-02' });
  assert.equal(c.id, a.id, 'a finished daily job is not re-created the same day');
  const d = enqueue(db, { type: 'research.run', idempotencyKey: 'research:2026-10-02', allowRepeat: true });
  assert.notEqual(d.id, a.id);
});

test('retryable failures back off exponentially; others stop', () => {
  const db = freshDb();
  enqueue(db, { type: 'x', maxAttempts: 3 });
  const j = claimNext(db, 'w', 60_000);
  const after = fail(db, j.id, Object.assign(new Error('timeout'), {}), { retryable: true });
  assert.equal(after.status, 'queued');
  assert.ok(new Date(after.run_after) > new Date());
  assert.equal(claimNext(db, 'w', 60_000), null, 'not runnable before backoff');
  enqueue(db, { type: 'y' });
  const k = claimNext(db, 'w', 60_000);
  assert.equal(fail(db, k.id, new Error('bad input')).status, 'failed');
  assert.ok(backoffMs(1, () => 0.5) < backoffMs(3, () => 0.5));
  assert.ok(backoffMs(20, () => 0.5) <= 60 * 60_000 * 1.2);
});

test('a retry waits at least as long as the provider asked (Retry-After)', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.script', maxAttempts: 3 });
  const j = claimNext(db, 'w', 60_000);
  const before = Date.now();
  const err = Object.assign(new Error('rate limit'), { details: { retryAfterSec: 120 } });
  const after = fail(db, j.id, err, { retryable: true });
  assert.equal(after.status, 'queued');
  assert.ok(new Date(after.run_after).getTime() >= before + 120_000, 'not before the provider allows it');
});

test('crash recovery re-queues idempotent work but sends publishing to reconciliation', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.render', payload: { contentId: 'c1' } });
  enqueue(db, { type: 'publish.post', payload: { postId: 'p1' } });
  claimNext(db, 'old-process', 1000);
  claimNext(db, 'old-process', 1000);
  const r = recoverExpiredLeases(db, new Date(Date.now() + 5000));
  assert.equal(r.requeued, 1);
  assert.equal(r.needsReconciliation.length, 1);
  assert.equal(r.needsReconciliation[0].payload.postId, 'p1');
  const pub = db.get("SELECT status FROM jobs WHERE type = 'publish.post'");
  assert.equal(pub.status, 'failed', 'an interrupted publish is never blindly retried');
  assert.throws(() => retryJob(db, r.needsReconciliation[0].id), /retried from the post/);
});

test('paused jobs resume on demand', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.script' });
  const j = claimNext(db, 'w', 60_000);
  fail(db, j.id, new Error('budget'), { paused: true });
  assert.equal(getJob(db, j.id).status, 'paused');
  assert.equal(resumePaused(db, ['content.script']), 1);
  assert.equal(getJob(db, j.id).status, 'queued');
});

test('lease recovery: the job this app is running is never taken back; a job interrupted past its attempts stops', () => {
  const db = freshDb();
  // After a sleep the live job's lease looks expired; the worker says it is running it.
  enqueue(db, { type: 'content.render', payload: { contentId: 'c1' }, maxAttempts: 2 });
  const live = claimNext(db, 'this-app', 1000);
  const r = recoverExpiredLeases(db, new Date(Date.now() + 5000), { exclude: [live.id] });
  assert.equal(r.requeued, 0);
  assert.equal(getJob(db, live.id).status, 'running', 'left to its worker');
  // A job that ends the app on every start: re-queued while within its attempts (+1), then stopped.
  enqueue(db, { type: 'takes.join', payload: { contentId: 'c2' }, maxAttempts: 1 });
  const first = claimNext(db, 'old-process', 1000);
  assert.equal(recoverExpiredLeases(db, new Date(Date.now() + 5000), { exclude: [live.id] }).requeued, 1, 'one more go after an interruption');
  assert.equal(claimNext(db, 'old-process', 1000, new Date(Date.now() + 6000)).id, first.id);
  const again = recoverExpiredLeases(db, new Date(Date.now() + 12000), { exclude: [live.id] });
  assert.deepEqual([again.requeued, again.stopped], [0, 1]);
  const stopped = getJob(db, first.id);
  assert.equal(stopped.status, 'failed');
  assert.match(stopped.last_error, /Interrupted 2 times/);
});

test('jobs queued in the same millisecond run in the order they were queued, whatever their random ids sort like', () => {
  const db = freshDb();
  const when = '2026-12-13T10:00:00.000Z';
  // The ids carry a random tail, so two jobs made in one millisecond can have ids in either order: the first-queued gets the LATER id here.
  ['job_zzz', 'job_mmm', 'job_aaa'].forEach((id, i) => {
    db.run(`INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at) VALUES (?, ?, '{}', 'queued', 0, 0, 1, ?, ?, ?)`, id, `t.${i}`, when, when, when);
  });
  const order = [1, 2, 3].map(() => claimNext(db, 'w', 60_000, new Date('2026-12-13T10:00:01.000Z')).type);
  assert.deepEqual(order, ['t.0', 't.1', 't.2']);
});
