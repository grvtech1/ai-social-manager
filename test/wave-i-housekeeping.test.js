// Wave I item 7: housekeeping — prune job_events / ai_cache / health_alerts older than setting.
// Note: audit_log is no longer pruned (finding 5 fix — it holds the security trail).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { pruneDbTables } from '../src/ops/prune.js';

function insertOldJobEvent(db, jobId, daysAgo) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  // job_events needs a valid job_id (FK), insert a minimal jobs row first
  db.run(`INSERT OR IGNORE INTO jobs (id, type, status) VALUES (?, 'test', 'succeeded')`, jobId);
  db.run(`INSERT INTO job_events (job_id, at, level, message) VALUES (?, ?, 'info', 'old event')`, jobId, at);
}

function insertOldAiCache(db, key, daysAgo) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  db.run(`INSERT INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, 'test', 'test', '{}', ?)`, key, at);
}

function insertOldAuditLog(db, action, daysAgo) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  db.run(`INSERT INTO audit_log (at, actor, action) VALUES (?, 'test', ?)`, at, action);
}

test('pruneDbTables: removes job_events older than cutoff', () => {
  const db = freshDb();
  insertOldJobEvent(db, 'job_old', 100);
  insertOldJobEvent(db, 'job_recent', 5);

  const result = pruneDbTables(db, { olderThanDays: 90 });

  assert.equal(result.jobEvents, 1, 'should delete 1 old job_event');
  assert.equal(db.all('SELECT id FROM job_events').length, 1, 'recent event should remain');
});

test('pruneDbTables: removes ai_cache older than cutoff', () => {
  const db = freshDb();
  insertOldAiCache(db, 'old-key', 100);
  insertOldAiCache(db, 'recent-key', 5);

  const result = pruneDbTables(db, { olderThanDays: 90 });

  assert.equal(result.aiCache, 1, 'should delete 1 old ai_cache row');
  assert.equal(db.all('SELECT key FROM ai_cache').length, 1, 'recent cache should remain');
});

// audit_log is never pruned (it holds the security trail; finding 5).
test('pruneDbTables: does NOT remove audit_log entries', () => {
  const db = freshDb();
  insertOldAuditLog(db, 'old.action', 100);
  insertOldAuditLog(db, 'recent.action', 5);
  const beforeCount = db.all('SELECT id FROM audit_log').length;

  pruneDbTables(db, { olderThanDays: 90 });

  // db.pruned row is added; the two manually inserted rows must survive.
  const after = db.all("SELECT action FROM audit_log WHERE action != 'db.pruned'");
  assert.equal(after.length, beforeCount, 'audit_log rows must NOT be deleted by pruneDbTables');
});

test('pruneDbTables: returns zero counts when nothing to prune', () => {
  const db = freshDb();
  insertOldJobEvent(db, 'job1', 5);
  insertOldAiCache(db, 'k1', 5);
  insertOldAuditLog(db, 'act1', 5);

  const result = pruneDbTables(db, { olderThanDays: 90 });

  assert.equal(result.jobEvents, 0);
  assert.equal(result.aiCache, 0);
  assert.equal(result.healthAlerts, 0);
});

test('pruneDbTables: never touches cost_ledger or other non-log tables', () => {
  const db = freshDb();
  // cost_ledger has an `at` column too — must not be touched by the db prune
  const at = new Date(Date.now() - 200 * 86_400_000).toISOString();
  db.run(
    `INSERT INTO cost_ledger (at, day, month, provider, operation, estimated_usd) VALUES (?, '2020-01-01', '2020-01', 'test', 'test', 0)`,
    at,
  );

  pruneDbTables(db, { olderThanDays: 90 });

  const rows = db.all('SELECT id FROM cost_ledger');
  assert.equal(rows.length, 1, 'cost_ledger must never be pruned by pruneDbTables');
});
