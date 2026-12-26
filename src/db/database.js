// SQLite access via Node's built-in node:sqlite (no native build step on Windows).
import { DatabaseSync } from 'node:sqlite';
import { migrations } from './migrations.js';
import { nowIso } from '../core/util.js';
import { assertJobActive } from '../core/job-context.js';

// The freeze log's switch (src/ops/freeze-log.js): while `on` is false a statement costs one boolean check, nothing more.
const NO_PROBE = Object.freeze({ on: false, statement() {} });

export function openDatabase(file, probe = NO_PROBE) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  migrate(db);
  return wrap(db, probe);
}

/**
 * Roll back after a failed statement, keeping the first error. On some errors (a full disk) SQLite has already rolled
 * back: a ROLLBACK then would throw "no transaction is active" and hide why it failed.
 */
function rollback(raw, run = () => raw.exec('ROLLBACK')) {
  try {
    if (raw.isTransaction) run();
  } catch {
    // the first error is the true one
  }
}

/** Apply the migrations not applied yet, each in its own transaction (exported for tests; `list` defaults to the app's). */
export function migrate(db, list = migrations) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of list) {
    if (applied.has(m.version)) continue;
    // A migration that rebuilds a table names the tables whose foreign keys it must leave intact (`foreignKeyCheck`):
    // SQLite's procedure turns foreign keys off around the transaction (the pragma does nothing inside one) and checks
    // those tables before the commit, so a DROP TABLE never trips (or cascades through) the keys pointing at it.
    // Only rows the migration itself broke stop it: one already broken before (written with keys off) never blocks
    // the app from starting.
    const rebuild = Array.isArray(m.foreignKeyCheck);
    const brokenRows = (table) => db.prepare(`PRAGMA foreign_key_check(${table})`).all();
    if (rebuild) db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec('BEGIN IMMEDIATE');
      try {
        const before = rebuild ? m.foreignKeyCheck.map((table) => brokenRows(table).length) : [];
        db.exec(m.sql);
        for (const [i, table] of (rebuild ? m.foreignKeyCheck : []).entries()) {
          const broken = brokenRows(table);
          if (broken.length > before[i]) throw new Error(`${broken.length - before[i]} row(s) of ${table} lost their foreign key (first: ${JSON.stringify(broken[0])})`);
        }
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, nowIso());
        db.exec('COMMIT');
      } catch (err) {
        rollback(db);
        throw new Error(`Migration ${m.version} (${m.name}) failed: ${err.message}`);
      }
    } finally {
      // Back on even when BEGIN itself failed (the database was busy): the connection never keeps them off.
      if (rebuild) db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

// node:sqlite rejects `undefined`; normalise params so callers can pass optional fields.
function norm(params) {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

function wrap(raw, probe) {
  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) {
      s = raw.prepare(sql);
      cache.set(sql, s);
    }
    return s;
  };
  let depth = 0;
  // Time one statement (BEGIN IMMEDIATE included: a busy wait on the lock shows up there). One performance.now() pair, only while on.
  const begin = () => (probe.on ? performance.now() : 0);
  const end = (sql, t0) => {
    if (!t0) return;
    try {
      probe.statement(sql, performance.now() - t0, depth > 0);
    } catch {
      // A probe error must never replace a result or an error of the statement (end() runs in a finally block).
    }
  };

  const execTimed = (sql) => {
    const t0 = begin();
    try { raw.exec(sql); } finally { end(sql, t0); }
  };

  const api = {
    raw,
    get: (sql, ...p) => {
      const t0 = begin();
      try { return stmt(sql).get(...norm(p)) ?? null; } finally { end(sql, t0); }
    },
    all: (sql, ...p) => {
      const t0 = begin();
      try { return stmt(sql).all(...norm(p)); } finally { end(sql, t0); }
    },
    run: (sql, ...p) => {
      assertJobActive();
      const t0 = begin();
      try { return stmt(sql).run(...norm(p)); } finally { end(sql, t0); }
    },
    exec: (sql) => {
      assertJobActive();
      const t0 = begin();
      try { return raw.exec(sql); } finally { end(sql, t0); }
    },
    /** Run fn inside one IMMEDIATE transaction (nested calls join the outer one). */
    tx(fn) {
      assertJobActive();
      if (depth > 0) return fn(api);
      execTimed('BEGIN IMMEDIATE');
      depth += 1;
      try {
        const out = fn(api);
        execTimed('COMMIT');
        return out;
      } catch (err) {
        rollback(raw, () => execTimed('ROLLBACK'));
        throw err;
      } finally {
        depth -= 1;
      }
    },
    audit(actor, action, target, details) {
      api.run('INSERT INTO audit_log (at, actor, action, target, details_json) VALUES (?, ?, ?, ?, ?)', nowIso(), actor, action, target ?? null, details ? JSON.stringify(details) : null);
    },
    close() {
      cache.clear();
      raw.close();
    },
  };
  return api;
}
