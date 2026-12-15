// Fix D-C-5: Backup failure not surfaced on the Operations dashboard.
// Bug: a failed ops.backup job has no persistent outcome that the /api/ops route can return.
//      The dashboard only sees listBackups() (files on disk) and vault.lastError (vault copy only).
//      A total backup failure (disk full, tar error) is invisible beyond the Telegram alert.
// Fix: add lastBackupOutcome(db) to backup.js; read the most recent finished ops.backup job.
//      Expose it as lastBackup in the /api/ops response.
//      A failed backup must never be reported as ok.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { lastBackupOutcome } from '../src/ops/backup.js';

function insertJob(db, { status, last_error = null } = {}) {
  const now = nowIso();
  db.run(
    `INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, last_error, created_at, updated_at, finished_at)
     VALUES (?, 'ops.backup', '{}', ?, 0, 1, 1, ?, ?, ?, ?, ?)`,
    newId('job'), status, now, last_error, now, now, now,
  );
}

// ── test 1 ─────────────────────────────────────────────────────────────────
// BEFORE fix: lastBackupOutcome is not exported → TypeError.
// AFTER  fix: returns { ok: false, problem: '...', at: '...' }.
test('lastBackupOutcome: returns { ok: false, problem } when the last job failed', () => {
  const db = freshDb('bkst-1');
  insertJob(db, { status: 'failed', last_error: 'tar.exe Write error: disk full' });
  const outcome = lastBackupOutcome(db);
  assert.ok(outcome !== null, 'must return an outcome, not null');
  assert.equal(outcome.ok, false, 'failed job must have ok=false');
  assert.match(outcome.problem, /Write error|disk full/i, 'problem must contain the error text');
  assert.ok(typeof outcome.at === 'string' && outcome.at.length > 0, 'at must be an ISO string');
  db.close();
});

// ── test 2 ─────────────────────────────────────────────────────────────────
test('lastBackupOutcome: returns { ok: true, at } when the last job succeeded', () => {
  const db = freshDb('bkst-2');
  insertJob(db, { status: 'succeeded' });
  const outcome = lastBackupOutcome(db);
  assert.ok(outcome !== null);
  assert.equal(outcome.ok, true, 'succeeded job must have ok=true');
  assert.ok(!outcome.problem, 'a successful backup has no problem');
  assert.ok(typeof outcome.at === 'string');
  db.close();
});

// ── test 3 ─────────────────────────────────────────────────────────────────
test('lastBackupOutcome: returns null when no backup job has ever run', () => {
  const db = freshDb('bkst-3');
  const outcome = lastBackupOutcome(db);
  assert.equal(outcome, null, 'no jobs → null');
  db.close();
});

// ── test 4 ─────────────────────────────────────────────────────────────────
// Running/queued jobs have no outcome yet.
test('lastBackupOutcome: ignores in-progress jobs (running/queued)', () => {
  const db = freshDb('bkst-4');
  insertJob(db, { status: 'running' });
  insertJob(db, { status: 'queued' });
  const outcome = lastBackupOutcome(db);
  assert.equal(outcome, null, 'in-progress jobs must not be reported as an outcome');
  db.close();
});

// ── test 5 ─────────────────────────────────────────────────────────────────
// The most recent completed job wins; a newer failure after an old success is reported.
test('lastBackupOutcome: reports the most recent completed job', () => {
  const db = freshDb('bkst-5');
  // Insert succeed first, then fail.
  insertJob(db, { status: 'succeeded' });
  // Small sleep so updated_at is later
  insertJob(db, { status: 'failed', last_error: 'Network error' });
  const outcome = lastBackupOutcome(db);
  assert.equal(outcome.ok, false, 'most recent (failed) job is returned');
  db.close();
});

test('lastBackupOutcome: two jobs saved in the same millisecond give the later one, whichever way round', () => {
  for (const order of [['succeeded', 'failed'], ['failed', 'succeeded']]) {
    const db = freshDb('bkst-tie');
    for (const status of order) insertJob(db, { status, ...(status === 'failed' ? { last_error: 'Network error' } : {}) });
    db.run("UPDATE jobs SET updated_at = '2026-12-15T00:00:00.000Z', finished_at = '2026-12-15T00:00:00.000Z'");
    assert.equal(lastBackupOutcome(db).ok, order[1] === 'succeeded', order.join(' then '));
    db.close();
  }
});

// ── test 6 ─────────────────────────────────────────────────────────────────
// CRITICAL: a failed backup must NEVER be reported as a success.
test('lastBackupOutcome: a failed backup is never reported as ok=true', () => {
  const db = freshDb('bkst-6');
  for (const error of ['disk full', 'tar.exe exited with code 1', 'The backup was written but failed its integrity check']) {
    insertJob(db, { status: 'failed', last_error: error });
    const outcome = lastBackupOutcome(db);
    assert.notEqual(outcome?.ok, true, `failed job with "${error}" must not report ok=true`);
  }
  db.close();
});
