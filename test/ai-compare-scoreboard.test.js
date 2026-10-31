// Setup → AI → "AI muqabla" scoreboard: wins, losses, "koi achha nahi", time, failures (compares and daily use) and
// findings per task and AI, with a plain Hinglish recommendation only after 3 compares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createRun, decideRun, saveRunResults, scoreboard } from '../src/ai/compare-store.js';
import { migrations } from '../src/db/migrations.js';
import { nowIso } from '../src/core/util.js';

const entry = (label, provider, over = {}) => ({ label, provider, model: `${provider}-m`, outcome: 'ok', jsonStatus: 'clean', ms: 10_000, findings: 1, factProblems: null, checks: [], output: { preview: {}, payload: {} }, ...over });

function run(db, task, entries, pick) {
  const id = createRun(db, { task, contentId: null, privacyClass: 'public', context: {} });
  saveRunResults(db, id, entries);
  if (pick !== undefined) decideRun(db, id, { label: pick, resultRef: null });
  return id;
}

const row = (board, task, provider) => board.tasks.find((t) => t.task === task).providers.find((p) => p.provider === provider);

test('migration 26 adds the compare tables', () => {
  const m = migrations.find((x) => x.version === 26);
  assert.ok(m, 'migration 26');
  assert.match(m.sql, /ai_compare_runs/);
  assert.match(m.sql, /ai_compare_entries/);
  assert.match(m.sql, /ai_task_calls/);
  // Later feature migrations may follow 26; its compare tables must remain available.
  const db = freshDb();
  assert.ok(db.get("SELECT name FROM sqlite_master WHERE name = 'ai_compare_runs'"));
});

test('fewer than 3 compares: "abhi data kam hai"', () => {
  const db = freshDb();
  run(db, 'script', [entry('A', 'gemini'), entry('B', 'openrouter')], 'B');
  run(db, 'script', [entry('A', 'openrouter'), entry('B', 'gemini')], 'A');
  const t = scoreboard(db).tasks.find((x) => x.task === 'script');
  assert.equal(t.compares, 2);
  assert.match(t.recommendation, /not enough data yet/);
});

test('wins, losses, "koi achha nahi", time, failures and findings per AI; the recommendation after 3 compares', () => {
  const db = freshDb();
  run(db, 'script', [entry('A', 'gemini', { ms: 20_000, findings: 3 }), entry('B', 'openrouter', { ms: 40_000, findings: 1 })], 'B');
  run(db, 'script', [entry('A', 'openrouter', { ms: 30_000, findings: 0 }), entry('B', 'gemini', { ms: 10_000, findings: 2 }), entry('C', 'agentrouter', { outcome: 'failed', jsonStatus: null, findings: null, output: null, error: 'x' })], 'A');
  run(db, 'script', [entry('A', 'gemini', { findings: 1 }), entry('B', 'openrouter', { findings: 1 })], null);
  run(db, 'script', [entry('A', 'gemini'), entry('B', 'openrouter')]); // not decided yet: not counted
  run(db, 'ideas', [entry('A', 'gemini'), entry('B', 'openrouter')], 'A');
  const board = scoreboard(db);
  const or = row(board, 'script', 'openrouter');
  assert.deepEqual({ wins: or.wins, losses: or.losses, none: or.none, compares: or.compares }, { wins: 2, losses: 0, none: 1, compares: 3 });
  assert.equal(or.avgMs, Math.round((40_000 + 30_000 + 10_000) / 3));
  assert.equal(or.avgFindings, Number(((1 + 0 + 1) / 3).toFixed(1)));
  const g = row(board, 'script', 'gemini');
  assert.deepEqual({ wins: g.wins, losses: g.losses, none: g.none }, { wins: 0, losses: 2, none: 1 });
  const ar = row(board, 'script', 'agentrouter');
  assert.equal(ar.failures, 1);
  assert.equal(ar.failRate, 1);
  assert.equal(ar.losses, 0, 'a failed answer is a failure, not a loss');
  const script = board.tasks.find((t) => t.task === 'script');
  assert.equal(script.compares, 3);
  assert.equal(script.recommendation, 'Script: OpenRouter leads 2/3 compares.');
  assert.match(board.tasks.find((t) => t.task === 'ideas').recommendation, /not enough data yet/);
});

test('daily use counts too: a pick that was busy and fell back is a failure of that AI', () => {
  const db = freshDb();
  const at = nowIso();
  for (const outcome of ['ok', 'ok', 'fell_back', 'failed', 'skipped']) {
    db.run('INSERT INTO ai_task_calls (task, picked, answered, outcome, reason, ms, at) VALUES (?, ?, ?, ?, ?, ?, ?)', 'ideas', 'openrouter', outcome === 'ok' ? 'openrouter' : 'gemini', outcome, null, 1000, at);
  }
  const or = row(scoreboard(db), 'ideas', 'openrouter');
  assert.equal(or.dailyCalls, 4, '"key nahi hai" skips are not counted');
  assert.equal(or.dailyFailures, 2);
  assert.equal(or.failRate, 0.5);
});

test('every compare ending "koi achha nahi": the recommendation says no AI won yet', () => {
  const db = freshDb();
  for (let i = 0; i < 3; i += 1) run(db, 'script', [entry('A', 'gemini'), entry('B', 'openrouter')], null);
  assert.match(scoreboard(db).tasks.find((t) => t.task === 'script').recommendation, /no AI has won yet/);
});
