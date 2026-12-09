#!/usr/bin/env node
// Step 0 of the v3 plan: print the 9.8 scorecard from the database, READ-ONLY (never migrates, never writes).
// Usage: node scripts/scorecard.mjs [--days 30] [--json] [--db path\to\app.db]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../src/config.js';
import { buildScorecard, formatScorecard, handlerKeys, NOISE_JOB_TYPES } from '../src/ops/scorecard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_LINES = 800;
const DAY_MS = 86_400_000;

function parseArgs(argv) {
  const at = (flag) => argv.indexOf(flag);
  const value = (flag) => (at(flag) >= 0 ? argv[at(flag) + 1] : undefined);
  const days = value('--days') === undefined ? 30 : Number(value('--days'));
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('--days must be a whole number from 1 to 365');
  return { days, json: argv.includes('--json'), db: value('--db') ?? paths.db };
}

/** Source files over MAX_LINES lines (vendored code apart). */
function bigFiles(dir) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(m?js)$/.test(e.name))
    .map((e) => path.join(e.parentPath ?? e.path, e.name))
    .filter((f) => !/[\\/]vendor[\\/]/.test(f));
  const over = files.filter((f) => fs.readFileSync(f, 'utf8').split('\n').length > MAX_LINES).length;
  return { scanned: files.length, over };
}

function readRows(db, sinceIso) {
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const noise = NOISE_JOB_TYPES.map(() => '?').join(',');
  const hasToolCalls = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tool_calls'").get());
  return {
    jobs: all(`SELECT id, type, status, payload_json, created_at, run_after, started_at, finished_at, last_error FROM jobs WHERE created_at >= ? AND type NOT IN (${noise})`, sinceIso, ...NOISE_JOB_TYPES),
    posts: all('SELECT id, state, mode, scheduled_at, created_at, published_at, attempts FROM posts WHERE COALESCE(scheduled_at, created_at) >= ?', sinceIso),
    retriedPostIds: new Set(all("SELECT target FROM audit_log WHERE action = 'post.retry' AND at >= ?", sinceIso).map((r) => r.target)),
    versions: all('SELECT created_by FROM content_versions WHERE created_at >= ?', sinceIso),
    registeredTypes: handlerKeys(fs.readFileSync(path.join(ROOT, 'src', 'jobs', 'handlers.js'), 'utf8')),
    everRunTypes: all('SELECT DISTINCT type FROM jobs').map((r) => r.type),
    approvals: all('SELECT revoked_at, revoked_reason FROM approvals WHERE created_at >= ? OR revoked_at >= ?', sinceIso, sinceIso),
    items: all('SELECT state, updated_at FROM content_items'),
    qcReports: all('SELECT checks_json FROM qc_reports WHERE created_at >= ?', sinceIso),
    toolCalls: hasToolCalls ? all('SELECT ok, duration_ms, cache_hit FROM tool_calls WHERE started_at >= ?', sinceIso) : null,
    voiceRuns: all('SELECT status FROM voice_runs WHERE created_at >= ?', sinceIso),
    bigFiles: bigFiles(path.join(ROOT, 'src')),
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.db)) throw new Error(`No database at ${args.db} (pass --db path\\to\\app.db)`);
  const db = new DatabaseSync(args.db, { readOnly: true });
  try {
    const now = Date.now();
    const card = buildScorecard(readRows(db, new Date(now - args.days * DAY_MS).toISOString()), { now, days: args.days });
    process.stdout.write(`${args.json ? JSON.stringify(card, null, 2) : formatScorecard(card)}\n`);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (err) {
  process.stderr.write(`scorecard: ${err.message}\n`);
  process.exit(1);
}
