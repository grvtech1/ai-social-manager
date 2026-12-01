// Phase 1: v31 riso migration adds riso_episodes and riso_steps tables.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-migration.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';

test('v31 migration creates riso_episodes with the correct columns', () => {
  const db = freshDb('riso-migration');
  const cols = db.all("PRAGMA table_info(riso_episodes)").map((c) => c.name);
  const required = ['id', 'reel_rel', 'series', 'number', 'title', 'manifest_sha', 'content_id', 'created_at', 'updated_at'];
  for (const col of required) {
    assert.ok(cols.includes(col), `riso_episodes missing column: ${col}`);
  }
  // reel_rel must be UNIQUE
  const sql = db.raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='riso_episodes'").get().sql;
  assert.ok(/UNIQUE/.test(sql) || db.all("PRAGMA index_list(riso_episodes)").some((i) => i.unique), 'reel_rel must be unique');
});

test('v31 migration creates riso_steps with the correct columns and check constraints', () => {
  const db = freshDb('riso-migration');
  const cols = db.all("PRAGMA table_info(riso_steps)").map((c) => c.name);
  const required = ['id', 'episode_id', 'kind', 'status', 'parent_id', 'input_key', 'engine_sha', 'job_id', 'out_rel', 'result_json', 'error', 'decided_at', 'created_at', 'updated_at'];
  for (const col of required) {
    assert.ok(cols.includes(col), `riso_steps missing column: ${col}`);
  }
});

test('v31 riso_steps kind CHECK allows only the seven kinds', () => {
  const db = freshDb('riso-migration');
  const now = new Date().toISOString();
  db.run(
    "INSERT INTO riso_episodes (id, reel_rel, series, number, title, manifest_sha, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
    'ep_test1', 'ai-moe-ep4', 'AI andar se', 4, 'Test', 'abc123', now, now,
  );
  const good = ['voice', 'pick', 'timeline', 'stills', 'render', 'gate', 'file'];
  for (const kind of good) {
    assert.doesNotThrow(() => {
      db.run(
        "INSERT INTO riso_steps (id, episode_id, kind, status, input_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
        `rs_${kind}`, 'ep_test1', kind, 'queued', `key_${kind}`, now, now,
      );
    }, `kind '${kind}' should be valid`);
  }
  assert.throws(() => {
    db.run(
      "INSERT INTO riso_steps (id, episode_id, kind, status, input_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
      'rs_bad', 'ep_test1', 'invalid_kind', 'queued', 'key_bad', now, now,
    );
  }, 'invalid kind should be rejected');
});

test('v31 riso_steps status CHECK allows only valid statuses', () => {
  const db = freshDb('riso-migration');
  const now = new Date().toISOString();
  db.run(
    "INSERT INTO riso_episodes (id, reel_rel, series, number, title, manifest_sha, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
    'ep_test2', 'ai-moe-ep4-b', 'AI andar se', 4, 'Test', 'abc123', now, now,
  );
  const good = ['queued', 'running', 'done', 'accepted', 'failed', 'cancelled', 'superseded'];
  for (const status of good) {
    assert.doesNotThrow(() => {
      db.run(
        "INSERT INTO riso_steps (id, episode_id, kind, status, input_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
        `rs_s_${status}`, 'ep_test2', 'voice', status, `key_${status}`, now, now,
      );
    }, `status '${status}' should be valid`);
  }
  assert.throws(() => {
    db.run(
      "INSERT INTO riso_steps (id, episode_id, kind, status, input_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
      'rs_s_bad', 'ep_test2', 'voice', 'pending', 'key_bad', now, now,
    );
  }, 'invalid status should be rejected');
});

test('v31 migration does not break the existing tables', () => {
  const db = freshDb('riso-migration');
  // If migrations ran without error, the tables that existed before v31 must still exist.
  const tables = db.all("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name);
  for (const t of ['content_items', 'jobs', 'voice_runs', 'move_timelines']) {
    assert.ok(tables.includes(t), `pre-existing table missing after migration: ${t}`);
  }
});
