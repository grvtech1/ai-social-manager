// W1.1 part 1: the freeze log. It only measures (slow statements, slow requests, event-loop stalls) for 7 days after the
// first start with this code; it never changes locking or the worker. Temp databases only, never data/app.db.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { freshDb } from './helpers.js';
import { openDatabase } from '../src/db/database.js';
import { createRouter } from '../src/web/http.js';
import { getSettings, getOps } from '../src/core/settings.js';
import { createFreezeLog, freezeSwitch, FREEZE_WINDOW_MS } from '../src/ops/freeze-log.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-14T08:00:00.000Z');
const sink = () => {
  const lines = [];
  return { lines, write: (line) => lines.push(line) };
};
const tempDb = (probe) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-log-'));
  return openDatabase(path.join(dir, 'f.db'), probe);
};

test('switch: on at day 0 and at day 6.9, off at day 7; the start is stored once', () => {
  const db = freshDb();
  assert.equal(freezeSwitch(db, T0).on, true);
  assert.equal(freezeSwitch(db, T0 + 6.9 * DAY).on, true, 'a later start does not move the first start date');
  assert.equal(freezeSwitch(db, T0 + 7 * DAY).on, false);
  assert.equal(freezeSwitch(db, T0 + 30 * DAY).on, false);
  assert.equal(freezeSwitch(db, T0).until, T0 + FREEZE_WINDOW_MS);
});

test('switch: an explicit off in settings wins inside the 7 days', () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('freeze_log', ?, ?)", JSON.stringify({ enabled: false }), '2026-12-14T00:00:00Z');
  assert.equal(freezeSwitch(db, T0).on, false);
  assert.equal(freezeSwitch(db, T0 + DAY).on, false);
});

test('switch: an unreadable stored start counts as a first start', () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('freeze_log', ?, ?)", JSON.stringify({ since: 'not a date' }), '2026-12-14T00:00:00Z');
  assert.equal(freezeSwitch(db, T0).on, true);
  assert.equal(freezeSwitch(db, T0 + 6 * DAY).on, true);
});

test('undo: deleting the freeze_log row is a first start again (on for 7 days from then)', () => {
  const db = freshDb();
  assert.equal(freezeSwitch(db, T0).on, true);
  assert.equal(freezeSwitch(db, T0 + 8 * DAY).on, false, 'the first window is over');
  db.run("DELETE FROM settings WHERE key = 'freeze_log'");
  const freeze = createFreezeLog({ write: () => {} });
  const decision = freeze.start(db, T0 + 10 * DAY);
  assert.equal(decision.error, undefined, 'the app starts normally');
  assert.equal(decision.on, true);
  assert.equal(decision.since, T0 + 10 * DAY);
  assert.equal(freezeSwitch(db, T0 + 16.9 * DAY).on, true);
  assert.equal(freezeSwitch(db, T0 + 17 * DAY).on, false);
  freeze.stop();
});

test('an app without this code ignores the row: the settings readers only ask for their own keys', () => {
  const db = freshDb();
  const before = { app: getSettings(db), ops: getOps(db) };
  freezeSwitch(db, T0);
  assert.ok(db.get("SELECT 1 AS found FROM settings WHERE key = 'freeze_log'"), 'the row exists');
  assert.deepEqual({ app: getSettings(db), ops: getOps(db) }, before);
});

test('start: turns the probe on inside the window and leaves it off outside', () => {
  const db = freshDb();
  const a = createFreezeLog({ write: () => {} });
  a.start(db, T0);
  assert.equal(a.probe.on, true);
  a.stop();
  const b = createFreezeLog({ write: () => {} });
  b.start(db, T0 + 8 * DAY);
  assert.equal(b.probe.on, false);
  b.stop();
});

test('start: a stored row that cannot be read leaves the log off and does not throw', () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('freeze_log', '{broken', 'x')");
  const freeze = createFreezeLog({ write: () => {} });
  const decision = freeze.start(db, T0);
  assert.equal(decision.on, false);
  assert.match(decision.error, /JSON/);
  assert.equal(freeze.probe.on, false);
});

test('slow SQL: text only (whitespace collapsed, capped), never the parameters, with the transaction flag', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  freeze.probe.on = true;
  const db = tempDb(freeze.probe);
  db.exec('CREATE TABLE t (a TEXT, b TEXT)');
  lines.length = 0;
  db.tx(() => db.run('INSERT INTO t\n   (a, b)   VALUES (?, ?)', 'param-value-one', 'param-value-two'));
  const sql = lines.filter((l) => l.kind === 'sql');
  assert.deepEqual(sql.map((l) => [l.sql, l.inTx]), [['BEGIN IMMEDIATE', false], ['INSERT INTO t (a, b) VALUES (?, ?)', true], ['COMMIT', true]]);
  assert.ok(sql.every((l) => typeof l.ms === 'number'));
  assert.ok(!JSON.stringify(lines).includes('param-value'));
  lines.length = 0;
  db.get(`SELECT ${'1, '.repeat(250)}1`);
  assert.equal(lines[0].sql.length, 300);
});

test('slow SQL: a failed statement is timed too (a busy wait that gives up)', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  freeze.probe.on = true;
  const db = tempDb(freeze.probe);
  assert.throws(() => db.run('INSERT INTO missing_table VALUES (1)'));
  assert.equal(lines.length, 1);
  assert.match(lines[0].sql, /INSERT INTO missing_table/);
});

// A fake clock (every performance.now() call moves it by `step` ms), so a statement "takes" exactly `step` ms and no test waits on a real one.
const withClock = (step, fn) => {
  const real = performance.now;
  let now = 0;
  performance.now = () => { now += step; return now; };
  try {
    return fn();
  } finally {
    performance.now = real;
  }
};

test('slow SQL: only statements over the limit are logged', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write });
  const db = tempDb(freeze.probe);
  freeze.probe.on = true;
  withClock(1, () => db.get('SELECT 1 AS n'));
  assert.equal(lines.length, 0, 'a statement of 1 ms is not logged');
  withClock(150, () => db.get('SELECT 2 AS n'));
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].sql, lines[0].ms], ['SELECT 2 AS n', 150]);
});

test('off: no statement is timed, so performance.now is not called at all', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  const db = tempDb(freeze.probe);
  const real = performance.now;
  let calls = 0;
  performance.now = () => { calls += 1; return real.call(performance); };
  try {
    for (let i = 0; i < 100; i += 1) db.get('SELECT 1 AS n');
    assert.equal(calls, 0);
    freeze.probe.on = true;
    for (let i = 0; i < 100; i += 1) db.get('SELECT 1 AS n');
    assert.equal(calls, 200, 'one pair per statement when on');
  } finally {
    performance.now = real;
  }
  assert.equal(lines.filter((l) => l.kind === 'sql').length, 100);
});

test('router: a match carries its pattern (the template, not the real path)', () => {
  const router = createRouter();
  router.get('/api/content/:id', () => {});
  assert.equal(router.match('GET', '/api/content/cnt_123').pattern, '/api/content/:id');
  assert.equal(router.match('GET', '/nope'), null);
});

const request = (port, urlPath) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: urlPath }, (res) => { res.resume(); res.on('end', resolve); }).on('error', reject);
});
const closed = (ms) => new Promise((r) => setTimeout(r, ms));

test('slow requests: the route template, method, status and time; no ids, query or headers', async () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowRequestMs: 150 });
  freeze.probe.on = true;
  const router = createRouter();
  router.get('/api/content/:id', async (req, res) => { await closed(300); res.writeHead(201); res.end('{}'); });
  router.get('/api/fast', (req, res) => { res.end('{}'); });
  const closes = [];
  const server = http.createServer(async (req, res) => {
    const matched = freeze.watch(req, res);
    closes.push(new Promise((r) => res.once('close', r))); // the freeze log's own 'close' listener is already on res: ours runs after it
    const url = new URL(req.url, 'http://x');
    const route = router.match(req.method, url.pathname);
    if (route) { matched(route.pattern); return route.handler(req, res); }
    await closed(300);
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    await request(port, '/api/content/cnt_secret99?token=abc');
    await request(port, '/api/fast');
    await request(port, '/some/unknown/cnt_secret99');
    await Promise.all(closes);
  } finally {
    server.close();
  }
  const reqLines = lines.filter((l) => l.kind === 'request');
  assert.deepEqual(reqLines.map((l) => [l.method, l.route, l.status]), [['GET', '/api/content/:id', 201], ['GET', 'unmatched', 404]]);
  assert.ok(reqLines.every((l) => l.ms >= 150));
  assert.ok(!JSON.stringify(lines).includes('secret99') && !JSON.stringify(lines).includes('token'));
});

test('slow requests: with the switch off nothing is watched', () => {
  const freeze = createFreezeLog({ write: () => assert.fail('nothing may be logged') });
  const res = new EventEmitter();
  const matched = freeze.watch({ method: 'GET' }, res);
  matched('/x');
  assert.equal(res.listenerCount('close'), 0);
});

test('event loop: one line only when p99 is over 100 ms or the longest stall over 500 ms', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write });
  let resets = 0;
  const hist = (p99Ms, maxMs) => ({ percentile: () => p99Ms * 1e6, max: maxMs * 1e6, reset: () => { resets += 1; } });
  freeze.checkLoop(hist(30, 200));
  freeze.checkLoop(hist(100, 500));
  assert.equal(lines.length, 0, 'a quiet minute writes nothing');
  freeze.checkLoop(hist(150, 200));
  freeze.checkLoop(hist(30, 900));
  assert.deepEqual(lines.map((l) => [l.kind, l.p99Ms, l.maxMs]), [['loop', 150, 200], ['loop', 30, 900]]);
  assert.equal(resets, 4, 'every minute starts a fresh window');
});

test('slow SQL: quoted literals are masked whole (a path, doubled quotes); numbers and unquoted SQL stay', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  const logged = (sql) => {
    lines.length = 0;
    freeze.probe.statement(sql, 5, false);
    return lines[0].sql;
  };
  assert.equal(logged("VACUUM INTO 'C:\\some\\dir\\x.db'"), "VACUUM INTO '?'");
  assert.equal(logged("SELECT 'it''s a secret', 42 FROM t WHERE a = 'x'"), "SELECT '?', 42 FROM t WHERE a = '?'");
  assert.equal(logged("SELECT ''''"), "SELECT '?'");
  assert.equal(logged('SELECT a, 7 FROM t WHERE b = ? LIMIT 5'), 'SELECT a, 7 FROM t WHERE b = ? LIMIT 5');
});

test('log file: one line of JSON per event in a daily freeze file, with no secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-dir-'));
  const freeze = createFreezeLog({ dir, slowSqlMs: 0 });
  freeze.probe.statement("SELECT 'sk-ant-abcdefghijklmnopqrstuvwxyz0123'", 12.34, false);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^freeze-\d{4}-\d{2}-\d{2}\.jsonl$/);
  const entry = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8').trim());
  assert.equal(entry.kind, 'sql');
  assert.ok(entry.ts && !entry.sql.includes('sk-ant-abcdefgh'));
});

test('logging never throws into the caller', () => {
  const freeze = createFreezeLog({ write: () => { throw new Error('disk full'); }, slowSqlMs: 0 });
  assert.doesNotThrow(() => freeze.probe.statement('SELECT 1', 5, false));
  assert.doesNotThrow(() => freeze.checkLoop({ percentile: () => 9e9, max: 9e9, reset() {} }));
  const blocker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-blk-')), 'a-file');
  fs.writeFileSync(blocker, 'x');
  const dir = path.join(blocker, 'logs'); // a folder that can never be made
  const noDir = createFreezeLog({ dir, slowSqlMs: 0 });
  assert.doesNotThrow(() => noDir.probe.statement('SELECT 1', 5, false));
});

// Items from the review (cap, shutdown, probe safety, masking, settings row, log folder).
const freezeMod = await import('../src/ops/freeze-log.js');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-w-'));
const entryAt = (day, n = 0) => ({ ts: `${day}T10:00:00.000Z`, kind: 'sql', ms: 120, inTx: false, sql: `SELECT ${n}` });

test('daily cap: writes stop at the cap, exactly one capped line, the next day starts fresh', () => {
  const dir = scratch();
  const writer = freezeMod.createFileWriter(dir, { capBytes: 400 });
  for (let i = 0; i < 20; i += 1) writer(entryAt('2026-12-14', i));
  const lines = fs.readFileSync(path.join(dir, 'freeze-2026-12-14.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.filter((l) => l.kind === 'capped').length, 1);
  assert.equal(lines.at(-1).kind, 'capped', 'the capped line is the last one');
  assert.ok(lines.length < 20 && lines.length > 1);
  assert.ok(fs.statSync(path.join(dir, 'freeze-2026-12-14.jsonl')).size < 400 + 200);
  writer(entryAt('2026-12-15', 1));
  const next = fs.readFileSync(path.join(dir, 'freeze-2026-12-15.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(next.map((l) => l.kind), ['sql']);
});

test('daily cap: a restart seeds the counter from the file, so a capped day stays capped without a second line', () => {
  const dir = scratch();
  const first = freezeMod.createFileWriter(dir, { capBytes: 400 });
  for (let i = 0; i < 20; i += 1) first(entryAt('2026-12-14', i));
  const size = fs.statSync(path.join(dir, 'freeze-2026-12-14.jsonl')).size;
  const second = freezeMod.createFileWriter(dir, { capBytes: 400 });
  for (let i = 0; i < 5; i += 1) second(entryAt('2026-12-14', i));
  assert.equal(fs.statSync(path.join(dir, 'freeze-2026-12-14.jsonl')).size, size);
});
test('log folder: a missing folder is created before the first write', () => {
  const dir = path.join(scratch(), 'logs', 'deeper');
  freezeMod.createFileWriter(dir)(entryAt('2026-12-14'));
  assert.equal(fs.readdirSync(dir).length, 1);
});

test('stop: the probe is off, both timers are cleared, the histogram is disabled', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const freeze = createFreezeLog({ write: () => {} });
  assert.equal(freeze.start(freshDb(), T0).on, true);
  assert.equal(freeze.probe.on, true);
  freeze.stop();
  assert.equal(freeze.probe.on, false);
  freeze.probe.on = true; // a timer that survived stop() would switch it off again or run a loop check
  t.mock.timers.tick(8 * DAY);
  assert.equal(freeze.probe.on, true);
  freeze.probe.on = false;
});

test('start twice is safe: the second start stops the first (no leaked timer)', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const db = freshDb();
  const freeze = createFreezeLog({ write: () => {} });
  freeze.start(db, T0);
  freeze.start(db, T0);
  assert.equal(freeze.probe.on, true);
  freeze.stop();
  freeze.probe.on = true;
  t.mock.timers.tick(8 * DAY);
  assert.equal(freeze.probe.on, true, 'no timer of the first start is left');
  freeze.probe.on = false;
});

test('expiry: the probe really switches itself off when the 7 days are over', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const freeze = createFreezeLog({ write: () => {} });
  freeze.start(freshDb(), T0);
  t.mock.timers.tick(FREEZE_WINDOW_MS - 1);
  assert.equal(freeze.probe.on, true);
  t.mock.timers.tick(1);
  assert.equal(freeze.probe.on, false);
});

test('shutdown: server.js stops the freeze log before it closes the database', () => {
  const src = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const shutdown = src.slice(src.indexOf('shutdown: async'));
  assert.ok(shutdown.indexOf('freeze.stop()') > 0, 'shutdown stops the freeze log');
  assert.ok(shutdown.indexOf('freeze.stop()') < shutdown.indexOf('db.close()'));
});

test('probe safety: statement() never throws, even when the SQL text cannot be read', () => {
  const freeze = createFreezeLog({ write: () => {}, slowSqlMs: 0 });
  const hostile = { toString() { throw new Error('no text'); } };
  assert.doesNotThrow(() => freeze.probe.statement(hostile, 5, false));
});

test('probe safety: a probe that throws never changes a result or an error of the database', () => {
  const thrower = { on: true, statement() { throw new Error('probe broke'); } };
  const db = tempDb(thrower);
  db.exec('CREATE TABLE t (a TEXT)');
  assert.equal(db.run('INSERT INTO t VALUES (?)', 'one').changes, 1);
  assert.equal(db.get('SELECT a FROM t').a, 'one');
  assert.deepEqual(db.all('SELECT a FROM t').map((r) => r.a), ['one']);
  assert.throws(() => db.run('INSERT INTO missing_table VALUES (1)'), /missing_table/, 'the statement\'s own error, not the probe\'s');
  assert.equal(db.tx((d) => { d.run('INSERT INTO t VALUES (?)', 'two'); return 'done'; }), 'done');
  const boom = new Error('inside the transaction');
  assert.throws(() => db.tx((d) => { d.run('INSERT INTO t VALUES (?)', 'three'); throw boom; }), (err) => err === boom);
  assert.deepEqual(db.all('SELECT a FROM t ORDER BY a').map((r) => r.a), ['one', 'two'], 'the failed transaction rolled back');
  assert.doesNotThrow(() => db.tx(() => {}), 'the connection is not left inside a transaction');
});

test('probe on: a transaction that throws rolls back and re-throws the same error', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  const db = tempDb(freeze.probe);
  db.exec('CREATE TABLE t (a TEXT)');
  freeze.probe.on = true;
  const boom = new Error('inside the transaction');
  assert.throws(() => db.tx((d) => { d.run('INSERT INTO t VALUES (?)', 'x'); throw boom; }), (err) => err === boom);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM t').n, 0, 'rolled back');
  assert.deepEqual(lines.filter((l) => /^(BEGIN|COMMIT|ROLLBACK)/.test(l.sql)).map((l) => l.sql), ['BEGIN IMMEDIATE', 'ROLLBACK']);
});

test('probe on: a nested transaction joins the outer one (one BEGIN, one COMMIT) and keeps the in-transaction flag', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  const db = tempDb(freeze.probe);
  db.exec('CREATE TABLE t (a TEXT)');
  freeze.probe.on = true;
  lines.length = 0;
  const out = db.tx((outer) => outer.tx((inner) => { inner.run('INSERT INTO t VALUES (?)', 'x'); return 7; }));
  assert.equal(out, 7);
  assert.deepEqual(lines.map((l) => [l.sql, l.inTx]), [['BEGIN IMMEDIATE', false], ['INSERT INTO t VALUES (?)', true], ['COMMIT', true]]);
  lines.length = 0;
  db.get('SELECT 1 AS n');
  assert.equal(lines[0].inTx, false, 'the depth counter is back to zero');
});

test('server wiring: the request is watched at its start and the matched route template is named where it is routed', () => {
  const src = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(src, /const matched = freeze\.watch\(req, res\);/);
  assert.match(src, /const route = router\.match\([^)]*\);\s*if \(route\) \{\s*matched\(route\.pattern\);\s*return await route\.handler/);
  assert.match(src, /openDatabase\(paths\.db, freeze\.probe\)/);
});

test('slow SQL masking: comments are stripped first and double-quoted literals are masked', () => {
  const { lines, write } = sink();
  const freeze = createFreezeLog({ write, slowSqlMs: 0 });
  const logged = (sql) => {
    lines.length = 0;
    freeze.probe.statement(sql, 5, false);
    return lines[0].sql;
  };
  const line = logged("SELECT 1 -- don't\nWHERE x = 'secret value'");
  assert.equal(line, "SELECT 1 WHERE x = '?'");
  assert.ok(!line.includes('secret value'));
  assert.equal(logged("SELECT /* it's here */ 2 WHERE y = 'other secret'"), "SELECT 2 WHERE y = '?'");
  assert.equal(logged('SELECT "my private col" FROM t'), 'SELECT "?" FROM t');
  assert.equal(logged("SELECT 'a -- b', 'second secret' FROM t"), "SELECT '?', '?' FROM t", 'a comment marker inside a literal does not eat the next one');
  assert.ok(!logged("SELECT 'cut off here").includes('cut off'), 'an unfinished literal is masked too');
  assert.ok(!logged('SELECT 1 /* never closed secret').includes('secret'), 'an unfinished comment is dropped');
});

const putRow = (db, json) => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('freeze_log', ?, 'x') ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", json);
const rowSince = (db) => JSON.parse(db.get("SELECT value_json FROM settings WHERE key = 'freeze_log'").value_json).since;

test('settings row: a start date in the future is invalid, so it is a first start', () => {
  const db = freshDb();
  putRow(db, JSON.stringify({ since: new Date(T0 + 400 * DAY).toISOString() }));
  const decision = freezeSwitch(db, T0);
  assert.equal(decision.on, true);
  assert.equal(decision.since, T0, 'the start moves to now, it does not push the window a year out');
  assert.equal(Date.parse(rowSince(db)), T0);
});

test('settings row: a start that is not a date string (a number, null, an object) is a first start', () => {
  for (const since of [5, null, {}, true, 1e15]) {
    const db = freshDb();
    putRow(db, JSON.stringify({ since }));
    assert.equal(freezeSwitch(db, T0).since, T0, `since ${JSON.stringify(since)}`);
  }
});

test('settings row: only the boolean false turns it off; any other enabled is ignored', () => {
  for (const enabled of ['false', 0, null, 'no', [], {}]) {
    const db = freshDb();
    putRow(db, JSON.stringify({ enabled }));
    assert.equal(freezeSwitch(db, T0).on, true, `enabled ${JSON.stringify(enabled)}`);
  }
  const db = freshDb();
  putRow(db, JSON.stringify({ enabled: false }));
  assert.equal(freezeSwitch(db, T0).on, false);
});

test('settings row: a row that is not an object leaves the log off and the app starts', () => {
  for (const json of ['[]', '5', 'null', '"text"', 'true']) {
    const db = freshDb();
    putRow(db, json);
    assert.throws(() => freezeSwitch(db, T0), /not an object/, json);
    const freeze = createFreezeLog({ write: () => {} });
    const decision = freeze.start(db, T0);
    assert.equal(decision.on, false, json);
    assert.match(decision.error, /not an object/);
    assert.equal(freeze.probe.on, false);
  }
});

test('expiry timer: the delay never passes the largest setTimeout delay', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const delays = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return real(fn, ms, ...rest); };
  try {
    const freeze = createFreezeLog({ write: () => {} });
    freeze.start(freshDb(), T0);
    freeze.stop();
  } finally {
    globalThis.setTimeout = real;
  }
  assert.equal(delays.length, 1);
  assert.ok(delays[0] > 0 && delays[0] <= 2 ** 31 - 1);
});
