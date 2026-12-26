// A full disk: the caller gets SQLite's own error (13), never the failed rollback that came after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, migrate } from '../src/db/database.js';
import { freshDb } from './helpers.js';

/** No page may be added from now on: the next big write is a full disk. */
function fillDisk(raw) {
  const { page_count: pages } = raw.prepare('PRAGMA page_count').get();
  raw.exec(`PRAGMA max_page_count = ${pages}`);
}
const big = 'x'.repeat(4_000_000);

test('a transaction that fills the disk throws error 13, and the next one works', () => {
  const db = openDatabase(':memory:');
  fillDisk(db.raw);
  assert.throws(() => db.tx(() => db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', 'big', big, 'now')), { errcode: 13 });
  assert.equal(db.raw.isTransaction, false);
  db.tx(() => db.get('SELECT 1 AS one'));
  db.close();
});

test('a migration that fills the disk says so, not that there is no transaction', () => {
  const db = freshDb();
  fillDisk(db.raw);
  const list = [{ version: 999_999, name: 'too big', sql: `INSERT INTO settings (key, value_json, updated_at) VALUES ('big', '${big}', 'now');` }];
  assert.throws(() => migrate(db.raw, list), /database or disk is full/);
  assert.equal(db.raw.isTransaction, false);
});
