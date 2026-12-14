// W0.4 L6: the nightly prune also drops catch-up offer rows older than 30 days (an offer lasts 12 h, so an old row only takes space).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { pruneDbTables, CATCH_UP_KEEP_DAYS } from '../src/ops/prune.js';

const DAY = 86_400_000;
const NOW = new Date('2026-12-01T03:00:00.000Z');
const iso = (daysAgo) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();

function insertOffer(db, key, daysAgo, used = false) {
  const missed = iso(daysAgo);
  db.run(
    'INSERT INTO catch_up_offers (offer_key, post_id, platform, slot_at, missed_at, expires_at, reason_code, created_at, used_at, used_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    key, `post_${key}`, 'youtube', missed, missed, new Date(Date.parse(missed) + 12 * 3_600_000).toISOString(), 'asleep', missed, used ? missed : null, used ? 'owner' : null,
  );
}
const keys = (db) => db.all('SELECT offer_key FROM catch_up_offers ORDER BY offer_key').map((r) => r.offer_key);

test('the keep time is 30 days', () => assert.equal(CATCH_UP_KEEP_DAYS, 30));

test('offers older than 30 days go, newer ones stay, used or not', () => {
  const db = freshDb();
  insertOffer(db, 'old_open', 31);
  insertOffer(db, 'old_used', 45, true);
  insertOffer(db, 'edge_in', 29);
  insertOffer(db, 'today', 0);
  const out = pruneDbTables(db, { olderThanDays: 14, now: NOW });
  assert.equal(out.catchUpOffers, 2);
  assert.deepEqual(keys(db), ['edge_in', 'today']);
});

test('the keep time does not follow the shorter keep time of the log tables', () => {
  const db = freshDb();
  insertOffer(db, 'ten_days', 10);
  pruneDbTables(db, { olderThanDays: 7, now: NOW });
  assert.deepEqual(keys(db), ['ten_days']);
});

test('nothing to prune is a zero, and the prune is recorded in the audit log with the count', () => {
  const db = freshDb();
  const out = pruneDbTables(db, { olderThanDays: 14, now: NOW });
  assert.equal(out.catchUpOffers, 0);
  const row = db.get("SELECT details_json FROM audit_log WHERE action = 'db.pruned' ORDER BY id DESC LIMIT 1");
  assert.equal(JSON.parse(row.details_json).catchUpOffers, 0);
});
