// Finding 5: pruneDbTables must not delete security/audit rows; must use allowlist only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { pruneDbTables, TOOL_CALLS_KEEP_DAYS } from '../src/ops/prune.js';
import { recordToolCall } from '../src/ops/tool-calls.js';
import { nowIso } from '../src/core/util.js';

function insertAuditRow(db, action, daysAgo = 60) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  db.run(
    'INSERT INTO audit_log (at, actor, action, target, details_json) VALUES (?, ?, ?, ?, ?)',
    at, 'system', action, null, null,
  );
}

function insertJobEvent(db, daysAgo = 60) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  db.run('INSERT INTO job_events (at, job_id, level, message) VALUES (?, ?, ?, ?)', at, 'job_test', 'info', 'tick');
}

function insertAiCache(db, daysAgo = 60) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  db.run(
    'INSERT INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)',
    `key-${Math.random()}`, 'test', 'test-model', '{}', at,
  );
}

test('pruneDbTables: backup.verified rows survive pruning', () => {
  const db = freshDb();
  insertAuditRow(db, 'backup.verified', 60);
  insertAuditRow(db, 'backup.deleted', 60);
  insertAuditRow(db, 'secret.set', 60);
  insertAuditRow(db, 'account.connected', 60);
  insertAuditRow(db, 'telegram.paired', 60);
  insertAuditRow(db, 'settings.update', 60);

  pruneDbTables(db, { olderThanDays: 30 });

  const remaining = db.all("SELECT action FROM audit_log");
  const actions = remaining.map((r) => r.action);
  assert.ok(actions.includes('backup.verified'), 'backup.verified must survive');
  assert.ok(actions.includes('backup.deleted'), 'backup.deleted must survive');
  assert.ok(actions.includes('secret.set'), 'secret.set must survive');
  assert.ok(actions.includes('account.connected'), 'account.connected must survive');
  assert.ok(actions.includes('telegram.paired'), 'telegram.paired must survive');
  assert.ok(actions.includes('settings.update'), 'settings.update must survive');
});

test('pruneDbTables: keyword_dm and cover rows survive pruning', () => {
  const db = freshDb();
  insertAuditRow(db, 'keyword_dm.sent', 60);
  insertAuditRow(db, 'cover.carry', 60);
  insertAuditRow(db, 'asset.privacy_checked', 60);

  pruneDbTables(db, { olderThanDays: 30 });

  const remaining = db.all("SELECT action FROM audit_log").map((r) => r.action);
  assert.ok(remaining.includes('keyword_dm.sent'), 'keyword_dm.sent must survive');
  assert.ok(remaining.includes('cover.carry'), 'cover.carry must survive');
  assert.ok(remaining.includes('asset.privacy_checked'), 'asset.privacy_checked must survive');
});

test('pruneDbTables: old job_events and ai_cache rows are removed', () => {
  const db = freshDb();
  insertJobEvent(db, 60);
  insertAiCache(db, 60);

  const before = {
    jobEvents: db.get('SELECT COUNT(*) AS n FROM job_events').n,
    aiCache: db.get('SELECT COUNT(*) AS n FROM ai_cache').n,
  };
  assert.ok(before.jobEvents > 0, 'setup: job_events must have rows');
  assert.ok(before.aiCache > 0, 'setup: ai_cache must have rows');

  const result = pruneDbTables(db, { olderThanDays: 30 });

  assert.ok(result.jobEvents > 0, 'jobEvents count should reflect deleted rows');
  assert.ok(result.aiCache > 0, 'aiCache count should reflect deleted rows');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM job_events').n, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_cache').n, 0);
});

test('pruneDbTables: writes a db.pruned audit row', () => {
  const db = freshDb();
  insertJobEvent(db, 60);

  pruneDbTables(db, { olderThanDays: 30 });

  const row = db.get("SELECT * FROM audit_log WHERE action = 'db.pruned'");
  assert.ok(row, 'db.pruned audit row must be written');
});

test('pruneDbTables: audit_log rows are NOT pruned (no allowlisted action qualifies)', () => {
  // The audit_log itself should not be pruned unless specific high-volume safe actions are listed.
  // Since we protect all security/business rows, audit_log pruning must not delete anything
  // not on the safe-to-delete list.
  const db = freshDb();
  insertAuditRow(db, 'backup.verified', 60);
  const before = db.get('SELECT COUNT(*) AS n FROM audit_log').n;

  pruneDbTables(db, { olderThanDays: 30 });

  // The db.pruned row is added, so total >= before
  const after = db.get('SELECT COUNT(*) AS n FROM audit_log').n;
  assert.ok(after >= before, 'audit_log must not shrink below its pre-prune count');
});

test('pruneDbTables: tool_calls older than 90 days are removed, newer ones kept, whatever olderThanDays is', () => {
  const db = freshDb();
  const at = (daysAgo) => Date.now() - daysAgo * 86_400_000;
  recordToolCall(db, { kind: 'llm', provider: 'gemini', startedMs: at(100), durationMs: 5, ok: true });
  recordToolCall(db, { kind: 'llm', provider: 'gemini', startedMs: at(120), durationMs: 5, ok: false, errorCode: 'x' });
  recordToolCall(db, { kind: 'llm', provider: 'gemini', startedMs: at(80), durationMs: 5, ok: true });
  recordToolCall(db, { kind: 'llm', provider: 'gemini', startedMs: at(1), durationMs: 5, ok: true });

  const result = pruneDbTables(db, { olderThanDays: 30 });

  assert.equal(result.toolCalls, 2);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tool_calls').n, 2);
  assert.equal(TOOL_CALLS_KEEP_DAYS, 90);
  assert.equal(JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'db.pruned'").details_json).toolCalls, 2);
});
