// W1.1 part 2 (the freeze): what the freeze log named. The minute check's statements use an index (v38), an idle worker poll takes
// no write lock, and a database snapshot runs off the main thread.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/freeze-fix.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../src/config.js';
import { withJobContext } from '../src/core/job-context.js';
import { migrate, openDatabase } from '../src/db/database.js';
import { DOWN_38, DOWN_39, DOWN_40, DOWN_41, DOWN_42 } from '../src/db/migrations-down.js';
import { snapshotDatabase } from '../src/db/snapshot.js';
import { claimNext, enqueue } from '../src/jobs/queue.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { createBackup } from '../src/ops/backup.js';
import { settingsFor } from './helpers.js';

const V38 = ['idx_jobs_status_finished', 'idx_jobs_status_updated', 'idx_jobs_type_status', 'idx_qc_result', 'idx_qc_version', 'idx_topics_big_story'];
const v38Indexes = (db) => db.all("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").map((r) => r.name).filter((n) => V38.includes(n));

/** A database in its own file, with every statement's text recorded. */
function fileDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-freeze-fix-'));
  const file = path.join(dir, 'app.db');
  const seen = [];
  const others = []; // more connections a test opens: closed before the folder goes
  const db = openDatabase(file, { on: true, statement: (sql) => seen.push(sql) });
  t.after(() => { for (const d of [...others, db]) d.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { db, file, dir, seen, others };
}

test('v38 adds six indexes and its down step removes only them', (t) => {
  const { db } = fileDb(t);
  assert.deepEqual(v38Indexes(db), V38);
  db.raw.exec(DOWN_42); // the newest step goes first
  db.raw.exec(DOWN_41);
  db.raw.exec(DOWN_40);
  db.raw.exec(DOWN_39);
  db.raw.exec(DOWN_38);
  assert.deepEqual(v38Indexes(db), []);
  assert.equal(db.get('SELECT MAX(version) AS v FROM schema_migrations').v, 37);
  assert.equal(db.get('PRAGMA integrity_check').integrity_check, 'ok');
});

test('an index that is already there never stops the app from starting, and the down step can run twice', (t) => {
  const { db } = fileDb(t);
  db.raw.exec(DOWN_38);
  db.raw.exec(DOWN_38);
  db.raw.exec('CREATE INDEX idx_jobs_status_updated ON jobs(status, updated_at)');
  migrate(db.raw);
  assert.deepEqual(v38Indexes(db), V38);
});

test('the minute check reads jobs, topics and qc_reports through an index, never the whole table', async (t) => {
  const { db, seen } = fileDb(t);
  const bot = { call: async (method) => (method === 'getMe' ? { username: 'test_bot' } : { message_id: 1 }) };
  const log = { info() {}, warn() {}, error() {} };
  const tg = createTelegramService({ db, secrets: { has: () => true, get: async () => 'x' }, getSettings: () => settingsFor(db), log, client: bot });
  const { pairing } = await tg.pair();
  await tg.handleUpdate({ message: { chat: { id: 1, type: 'private' }, text: pairing.code } });
  tg.start({ poll: false });
  t.after(() => tg.stop());
  seen.length = 0;
  await tg.checkAlerts();
  const reads = [...new Set(seen)].filter((sql) => /^\s*SELECT/i.test(sql) && /\b(jobs|topics|qc_reports)\b/.test(sql));
  assert.ok(reads.length >= 7, `the check ran its statements (${reads.length})`);
  for (const sql of reads) {
    const marks = (sql.match(/\?/g) ?? []).map(() => '');
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...marks).map((r) => r.detail);
    assert.ok(!plan.some((d) => /^SCAN (jobs|topics|qc_reports|q)\b/.test(d)), `${sql}\n${plan.join('\n')}`);
  }
  const plans = reads.flatMap((sql) => db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(sql.match(/\?/g) ?? []).map(() => '')).map((r) => r.detail)).join('\n');
  for (const name of V38) assert.match(plans, new RegExp(name), `${name} is used`);
});

test('an idle poll takes no write lock: another program holding it does not stop the app', (t) => {
  const { db, file, others } = fileDb(t);
  const outside = new DatabaseSync(file);
  others.push(outside);
  outside.exec('BEGIN IMMEDIATE');
  const t0 = performance.now();
  assert.equal(claimNext(db, 'w1', 60_000), null);
  assert.ok(performance.now() - t0 < 1000, 'it did not wait for the lock');
  outside.exec('ROLLBACK');
});

test('two pollers get one claim, and a job queued after an empty look is taken on the next poll', (t) => {
  const { db, file, others } = fileDb(t);
  const second = openDatabase(file);
  others.push(second);
  assert.equal(claimNext(db, 'w1', 60_000), null);
  const job = enqueue(second, { type: 'noop' });
  const claims = [claimNext(db, 'w1', 60_000), claimNext(second, 'w2', 60_000)].filter(Boolean);
  assert.deepEqual(claims.map((c) => c.id), [job.id]);
  assert.equal(claims[0].attempts, 1);
  const later = enqueue(second, { type: 'noop' });
  assert.equal(claimNext(db, 'w1', 60_000).id, later.id);
});

test('the look and the claim ask for the same jobs: lanes and later jobs are respected', (t) => {
  const { db } = fileDb(t);
  enqueue(db, { type: 'publish.post' });
  enqueue(db, { type: 'noop', runAfter: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(claimNext(db, 'w1', 60_000, new Date(), { excludeTypes: ['publish.post'] }), null);
  assert.equal(claimNext(db, 'w1', 60_000, new Date(), { types: ['publish.post'] }).type, 'publish.post');
});

test('the job that another poller takes between the look and the claim is not claimed twice', (t) => {
  const { db } = fileDb(t);
  const job = enqueue(db, { type: 'noop' });
  // The other poller wins exactly between the two steps.
  const racing = { ...db, tx: (fn) => { db.run("UPDATE jobs SET status = 'running', lease_owner = 'w2' WHERE id = ?", job.id); return db.tx(fn); } };
  assert.equal(claimNext(racing, 'w1', 60_000), null);
  assert.equal(db.get('SELECT lease_owner FROM jobs WHERE id = ?', job.id).lease_owner, 'w2');
});

test('a snapshot runs off the main thread, holds every row and passes the integrity check', async (t) => {
  const { db, dir, seen } = fileDb(t);
  db.run("INSERT INTO heartbeats (id, last_tick_at) VALUES (1, 'now')");
  for (let i = 0; i < 50; i += 1) enqueue(db, { type: 'noop' });
  seen.length = 0;
  const target = path.join(dir, "it's a copy.db");
  const copying = snapshotDatabase(db, target);
  db.run("UPDATE heartbeats SET last_tick_at = 'now' WHERE id = 1"); // the app goes on reading and writing meanwhile
  await copying;
  assert.ok(!seen.some((sql) => /VACUUM/i.test(sql)), 'no VACUUM on the app connection');
  const copy = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM jobs').get().n, 50);
    assert.equal(copy.prepare('SELECT last_tick_at AS v FROM heartbeats').get().v, 'now');
  } finally { copy.close(); }
  await assert.rejects(snapshotDatabase(db, target), /already exists|not empty/i, 'a failure in the worker reaches the caller');
});

test('a backup whose job is stopped during the copy makes no archive and leaves no staging folder', async (t) => {
  const { db } = fileDb(t);
  const before = fs.existsSync(paths.backups) ? fs.readdirSync(paths.backups) : [];
  const controller = new AbortController();
  const scope = { signal: controller.signal, active: true, ownsLease: () => true };
  let packed = false;
  const backup = withJobContext(scope, () => createBackup(db, { uploads: false, pack: async () => { packed = true; } }));
  controller.abort(new Error('stopped by a person'));
  await assert.rejects(backup, /stopped by a person/);
  assert.equal(packed, false);
  assert.deepEqual(fs.readdirSync(paths.backups), before);
  assert.deepEqual(fs.readdirSync(paths.tmp).filter((n) => n.startsWith('backup-')), []);
});

test('a database with no file (tests) still gets its snapshot', async (t) => {
  const { dir } = fileDb(t);
  const memory = openDatabase(':memory:');
  t.after(() => memory.close());
  enqueue(memory, { type: 'noop' });
  const target = path.join(dir, 'memory.db');
  await snapshotDatabase(memory, target);
  const copy = new DatabaseSync(target, { readOnly: true });
  try { assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM jobs').get().n, 1); } finally { copy.close(); }
});
