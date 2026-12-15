// W0.3 step 1: migration v37 (voice_words) and its down step. Tests 1 and 2 of the investigation's 4.4.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-words-migration.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { migrations } from '../src/db/migrations.js';
import { DOWN_37 } from '../src/db/migrations-down.js';

const cols = (db) => db.all('PRAGMA table_info(voice_words)').map((c) => c.name);
const now = '2026-12-14T00:00:00.000Z';

test('v37 creates voice_words with its columns and index', () => {
  const db = freshDb('vw-mig');
  assert.deepEqual(cols(db), ['rom_key', 'engine', 'dev', 'source', 'status', 'readings', 'uses', 'note', 'created_at', 'updated_at']);
  assert.ok(db.all('PRAGMA index_list(voice_words)').some((i) => i.name === 'idx_voice_words_source'));
  const pk = db.all('PRAGMA table_info(voice_words)').filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
  assert.deepEqual(pk, ['rom_key', 'engine']);
  const versions = migrations.map((m) => m.version);
  assert.deepEqual(versions.slice(-4, -2), [36, 37]);
  assert.equal(new Set(versions).size, versions.length);
});

test('voice_words: the source and status CHECKs refuse other values; engine defaults to any', () => {
  const db = freshDb('vw-mig');
  const put = (source, status = 'proposed') => db.run(
    'INSERT INTO voice_words (rom_key, dev, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', `k${source}${status}`, 'है', source, status, now, now);
  put('seed', 'confirmed');
  assert.equal(db.get("SELECT engine, readings, uses, note FROM voice_words WHERE rom_key = 'kseedconfirmed'").engine, 'any');
  assert.throws(() => put('bot'), /CHECK|constraint/i);
  assert.throws(() => put('ai', 'maybe'), /CHECK|constraint/i);
});

test('v37 down step drops the table and leaves the rest alone', async () => {
  const db = freshDb('vw-mig');
  db.run('INSERT INTO voice_words (rom_key, dev, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', 'hai', 'है', 'seed', 'confirmed', now, now);
  db.run("INSERT INTO voice_runs (id, content_id, version_id, status, units_json, created_at, updated_at) VALUES ('vr_keep', 'c1', 'v1', 'failed', '[]', ?, ?)", now, now);
  db.raw.exec(DOWN_37);
  assert.ok(!db.get("SELECT name FROM sqlite_master WHERE name IN ('voice_words', 'idx_voice_words_source')"));
  assert.ok(!db.get('SELECT version FROM schema_migrations WHERE version = 37'));
  assert.ok(db.get('SELECT version FROM schema_migrations WHERE version = 36'), 'the version before stays');
  assert.equal(db.get("SELECT id FROM voice_runs WHERE id = 'vr_keep'").id, 'vr_keep');
  const mod = await import('../src/cloud/voice-runs.js');
  assert.equal(typeof mod.transliterateVoice, 'function', 'the voice step still loads');
});
