// W1.1 part 1: the freeze log. It only MEASURES why the app freezes when idle (a slow SQL statement, a slow request, an event-loop
// stall) and writes one JSON line per event to data/logs/freeze-<day>.jsonl (kept 14 days: src/ops/prune.js). It changes no
// locking and no worker. On by default for 7 days from the first start with this code, then off by itself; `enabled: false`
// in the settings row 'freeze_log' turns it off at once (read at start-up, no screen for it).
// Never logged: SQL parameters, request paths with ids, query strings, bodies or headers.
import fs from 'node:fs';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { redactString } from '../core/logger.js';
import { nowIso } from '../core/util.js';

export const FREEZE_WINDOW_MS = 7 * 86_400_000;
const KEY = 'freeze_log';
const SLOW_SQL_MS = 100;
const SLOW_REQUEST_MS = 1000;
const LOOP_P99_MS = 100;
const LOOP_MAX_MS = 500;
const LOOP_CHECK_MS = 60_000;
const SQL_CAP = 300;
const NS_PER_MS = 1e6;
const MAX_TIMER_MS = 2 ** 31 - 1; // the longest delay setTimeout takes
const round = (ms) => Math.round(ms * 10) / 10;

/** Is the log on at `now`? The start date is stored the first time this runs and never moves. */
export function freezeSwitch(db, now = Date.now()) {
  const row = db.get('SELECT value_json FROM settings WHERE key = ?', KEY);
  const stored = row ? JSON.parse(row.value_json) : {};
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) throw new Error('the freeze_log settings row is not an object');
  // A start that is not a date string, or lies in the future, is invalid: it counts as a first start (never a window pushed out).
  let since = typeof stored.since === 'string' ? Date.parse(stored.since) : NaN;
  if (!Number.isFinite(since) || since > now) {
    since = now;
    db.run(
      "INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      KEY,
      JSON.stringify({ ...stored, since: new Date(since).toISOString() }),
      nowIso()
    );
  }
  const until = since + FREEZE_WINDOW_MS;
  return { on: stored.enabled !== false && now < until, since, until };
}

const DAILY_CAP_BYTES = 5 * 1024 * 1024;

/**
 * Appends one JSON line per event to freeze-<day>.jsonl. A day's file stops growing at `capBytes` (5 MB): the line that would pass it is
 * replaced by one {kind:'capped'} line, nothing more is written that day, and the next day starts fresh. The counter is seeded from the
 * file size on the first write of each day, so a restart does not reset it.
 */
export function createFileWriter(dir, { capBytes = DAILY_CAP_BYTES } = {}) {
  let day = null;
  let bytes = 0;
  let capped = false;
  return (entry) => {
    const today = entry.ts.slice(0, 10);
    const file = path.join(dir, `freeze-${today}.jsonl`);
    if (today !== day) {
      fs.mkdirSync(dir, { recursive: true });
      bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
      capped = bytes >= capBytes;
      day = today;
    }
    if (capped) return;
    let line = `${JSON.stringify(entry)}\n`;
    if (bytes + Buffer.byteLength(line) > capBytes) {
      capped = true;
      line = `${JSON.stringify({ ts: entry.ts, kind: 'capped', capBytes })}\n`;
    }
    fs.appendFileSync(file, line);
    bytes += Buffer.byteLength(line);
  };
}

// One JSON line per event; a failing sink never throws into a request or a statement.
function makeEmit(sinkWrite) {
  return (fields) => {
    try {
      sinkWrite({ ts: nowIso(), ...fields });
    } catch {
      // Logging must never throw into a request or a statement.
    }
  };
}

// One left-to-right pass before anything else, so a path or a value never reaches the log: a '...' or "..." literal (doubled quotes
// inside it included, an unfinished one too) becomes '?' / "?", and a -- line comment or /* block */ comment is dropped. Scanning once
// means a quote inside a comment, or a comment marker inside a literal, cannot confuse the next token.
const SQL_TOKENS = /'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
const maskToken = (token) => {
  if (token.startsWith("'")) return "'?'";
  if (token.startsWith('"')) return '"?"';
  return ' ';
};
const collapse = (sql) => redactString(String(sql).replace(SQL_TOKENS, maskToken).replace(/\s+/g, ' ').trim().slice(0, SQL_CAP));

function makeProbe(emit, slowSqlMs) {
  return {
    on: false,
    statement(sql, ms, inTx) {
      try {
        if (ms >= slowSqlMs) emit({ kind: 'sql', ms: round(ms), inTx, sql: collapse(sql) });
      } catch {
        // Never throws into a statement: the text could not be read.
      }
    },
  };
}

/** Called when a request starts; the returned function names the matched route template (else "unmatched"). */
function makeWatch(probe, emit, slowRequestMs) {
  return (req, res) => {
    if (!probe.on) return () => {};
    const t0 = performance.now();
    let route = 'unmatched';
    res.once('close', () => {
      const ms = performance.now() - t0;
      if (ms >= slowRequestMs) emit({ kind: 'request', method: req.method, route, status: res.statusCode, ms: round(ms) });
    });
    return (pattern) => { route = pattern; };
  };
}

function makeCheckLoop(emit) {
  return (h) => {
    const p99Ms = h.percentile(99) / NS_PER_MS;
    const maxMs = h.max / NS_PER_MS;
    h.reset();
    if (p99Ms > LOOP_P99_MS || maxMs > LOOP_MAX_MS) emit({ kind: 'loop', p99Ms: round(p99Ms), maxMs: round(maxMs) });
  };
}

/**
 * `probe` is handed to openDatabase (src/db/database.js): `probe.on` is the one boolean the database checks per statement.
 * It starts off; `start(db)` decides. `write` replaces the file (tests); thresholds are in ms.
 * The wall-clock cost of the timer is measured by hand: scripts/bench/freeze-log-overhead.mjs.
 */
export function createFreezeLog({ dir = null, write = null, slowSqlMs = SLOW_SQL_MS, slowRequestMs = SLOW_REQUEST_MS } = {}) {
  const emit = makeEmit(write ?? (dir ? createFileWriter(dir) : () => {}));
  const probe = makeProbe(emit, slowSqlMs);
  const checkLoop = makeCheckLoop(emit);
  let loopTimer = null;
  let expiryTimer = null;
  let histogram = null;

  function stop() {
    probe.on = false;
    clearInterval(loopTimer);
    clearTimeout(expiryTimer);
    histogram?.disable();
    loopTimer = null;
    expiryTimer = null;
    histogram = null;
  }

  /** Decide from the settings row, then (when on) watch the event loop and switch off by itself at the end of the window. */
  function start(db, now = Date.now()) {
    stop(); // a second start never leaves the first one's timers or histogram running
    let decision;
    try {
      decision = freezeSwitch(db, now);
    } catch (err) {
      return { on: false, error: err.message }; // a row that cannot be read leaves the log off; the app starts as before
    }
    if (!decision.on) return decision;
    probe.on = true;
    histogram = monitorEventLoopDelay({ resolution: 20 });
    histogram.enable();
    loopTimer = setInterval(() => checkLoop(histogram), LOOP_CHECK_MS).unref();
    expiryTimer = setTimeout(stop, Math.min(decision.until - now, MAX_TIMER_MS)).unref();
    return decision;
  }

  return { probe, watch: makeWatch(probe, emit, slowRequestMs), checkLoop, start, stop };
}
