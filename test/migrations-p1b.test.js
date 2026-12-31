// P1B B1: migrations 34 (ai_picks) and 35 (line_looks), both additive.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/migrations-p1b.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { migrations } from '../src/db/migrations.js';
import { migrate } from '../src/db/database.js';

const cols = (db, table) => db.all(`PRAGMA table_info(${table})`).map((c) => c.name);
const indexes = (db, table) => db.all(`PRAGMA index_list(${table})`).map((i) => i.name);
const now = () => new Date().toISOString();

test('migrations 34 and 35 exist, in order, right after 33', () => {
  const versions = migrations.map((m) => m.version);
  assert.deepEqual(versions.slice(-10, -7), [33, 34, 35], '36 (W0.4 catch_up_offers), 37 (W0.3 voice_words), 38 (W1.1 indexes), 39 (W1.2 indexes), 40 (word_fixes), 41 (the new screens) and 42 (AI failure reasons) follow');
  assert.equal(new Set(versions).size, versions.length, 'no version twice');
  assert.match(migrations.find((m) => m.version === 34).name, /ai_picks/);
  assert.match(migrations.find((m) => m.version === 35).name, /line_looks/);
});

test('a fresh database has ai_picks with its columns and both indexes', () => {
  const db = freshDb('p1b-mig');
  assert.deepEqual(cols(db, 'ai_picks'), ['id', 'content_id', 'version_id', 'kind', 'target', 'before_json', 'after_json', 'reason', 'actor', 'created_at', 'undone_at', 'undone_by']);
  assert.ok(indexes(db, 'ai_picks').includes('idx_ai_picks_content'));
  assert.ok(indexes(db, 'ai_picks').includes('idx_ai_picks_open'));
  const open = db.get("SELECT sql FROM sqlite_master WHERE name = 'idx_ai_picks_open'").sql;
  assert.match(open, /WHERE undone_at IS NULL/);
});

test('a fresh database has line_looks with its columns and index', () => {
  const db = freshDb('p1b-mig');
  assert.deepEqual(cols(db, 'line_looks'), ['content_id', 'line_id', 'version_id', 'look', 'source', 'reason', 'text_hash', 'words', 'rev', 'updated_at']);
  assert.ok(indexes(db, 'line_looks').includes('idx_line_looks_version'));
  const pk = db.all("PRAGMA table_info(line_looks)").filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
  assert.deepEqual(pk, ['content_id', 'line_id']);
});

test('ai_picks: actor defaults to ai, undo columns start empty', () => {
  const db = freshDb('p1b-mig');
  db.run("INSERT INTO ai_picks (id, content_id, kind, target, after_json, reason, created_at) VALUES ('pk1', 'c1', 'look', 'looks', '[]', 'why', ?)", now());
  const row = db.get("SELECT * FROM ai_picks WHERE id = 'pk1'");
  assert.equal(row.actor, 'ai');
  assert.equal(row.before_json, null);
  assert.equal(row.undone_at, null);
  assert.equal(row.undone_by, null);
});

test('line_looks: defaults, source CHECK refuses bot, the key refuses a duplicate line', () => {
  const db = freshDb('p1b-mig');
  const put = (line, source = 'ai') => db.run("INSERT INTO line_looks (content_id, line_id, version_id, look, source, text_hash, updated_at) VALUES ('c1', ?, 'v1', 'face', ?, 'abc', ?)", line, source, now());
  put('s1');
  put('s2', 'owner');
  const row = db.get("SELECT * FROM line_looks WHERE line_id = 's1'");
  assert.equal(row.rev, 0);
  assert.equal(row.reason, '');
  assert.equal(row.words, '');
  assert.throws(() => put('s3', 'bot'), /CHECK|constraint/i);
  assert.throws(() => put('s1'), /UNIQUE|PRIMARY|constraint/i);
  // the same line id under another video is a different row
  db.run("INSERT INTO line_looks (content_id, line_id, version_id, look, source, text_hash, updated_at) VALUES ('c2', 's1', 'v1', 'face', 'ai', 'abc', ?)", now());
});

test('a copy at version 33 gets 34 and 35, keeps its rows, and a second run changes nothing', () => {
  const file = path.join(paths.data, `p1b-mig33-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  const raw = new DatabaseSync(file);
  try {
    migrate(raw, migrations.filter((m) => m.version <= 33));
    assert.equal(raw.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v, 33);
    assert.equal(raw.prepare("SELECT name FROM sqlite_master WHERE name IN ('ai_picks','line_looks')").all().length, 0);
    raw.prepare("INSERT INTO tool_calls (kind, provider, started_at, ok) VALUES ('llm', 'x', ?, 1)").run(now());
    migrate(raw);
    assert.equal(raw.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v, 42);
    assert.equal(raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ai_picks','line_looks')").all().length, 2);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM tool_calls').get().n, 1);
    const before = raw.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
    migrate(raw);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, before);
  } finally {
    raw.close();
  }
});
