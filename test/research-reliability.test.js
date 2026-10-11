// WP-A: research reliability tests.
// RED first — these tests fail until the implementation in collector.js and server.js is in place.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { runResearch, markStaleResearchRuns } from '../src/research/collector.js';

// ---------------------------------------------------------------------------
// Test 1: any throw inside runResearch must leave the run as 'failed', not
// 'running', and the error must still propagate to the caller.
// ---------------------------------------------------------------------------
test('a throw inside runResearch marks the run failed (not running) and still rethrows', async () => {
  const db = freshDb();

  // Passing settings = null forces a synchronous TypeError on the second line of
  // the function body (settings.research.newsMaxAgeDays) — AFTER the INSERT has
  // already written a 'running' row.  Without a try/catch the row stays 'running'.
  await assert.rejects(
    () => runResearch({ db, settings: null }),
    (err) => err instanceof TypeError
  );

  const runs = db.all('SELECT id, status, error, finished_at FROM research_runs');
  assert.equal(runs.length, 1, 'exactly one research_runs row was created');
  assert.equal(runs[0].status, 'failed', 'status must be failed, not running');
  assert.ok(runs[0].error && runs[0].error.length > 0, 'error text is stored in the row');
  assert.ok(runs[0].finished_at, 'finished_at is set so the row is closed');
});

// ---------------------------------------------------------------------------
// Test 2: startup cleanup (markStaleResearchRuns) must flip old 'running' rows
// to 'failed' and leave a recently-started one alone.
// ---------------------------------------------------------------------------
test('markStaleResearchRuns flips old running rows to failed; leaves a fresh running row alone', () => {
  const db = freshDb();
  const now = new Date('2026-10-11T12:00:00Z');

  // Old run: started 3 h before now, still running (should be marked failed).
  db.run(
    "INSERT INTO research_runs (id, started_at, status) VALUES (?, ?, 'running')",
    'run_old',
    new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString()
  );
  // Fresh run: started 1 h before now, still running (inside the 2-h window — leave it).
  db.run(
    "INSERT INTO research_runs (id, started_at, status) VALUES (?, ?, 'running')",
    'run_fresh',
    new Date(now.getTime() - 1 * 60 * 60 * 1000).toISOString()
  );
  // Already-succeeded run: must never be touched.
  db.run(
    "INSERT INTO research_runs (id, started_at, finished_at, status) VALUES (?, ?, ?, 'succeeded')",
    'run_done',
    new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString(),
    now.toISOString()
  );

  const changed = markStaleResearchRuns(db, { now });
  assert.equal(changed, 1, 'only the one old running row is changed');

  assert.equal(
    db.get("SELECT status FROM research_runs WHERE id = 'run_old'").status,
    'failed',
    'the old running row is now failed'
  );
  assert.equal(
    db.get("SELECT status FROM research_runs WHERE id = 'run_fresh'").status,
    'running',
    'a run started less than 2 h ago is left alone'
  );
  assert.equal(
    db.get("SELECT status FROM research_runs WHERE id = 'run_done'").status,
    'succeeded',
    'a succeeded run is never touched'
  );
});

// ---------------------------------------------------------------------------
// Test 3: idempotency — calling markStaleResearchRuns twice changes nothing
// on the second call.
// ---------------------------------------------------------------------------
test('markStaleResearchRuns is idempotent', () => {
  const db = freshDb();
  const now = new Date('2026-10-11T12:00:00Z');

  db.run(
    "INSERT INTO research_runs (id, started_at, status) VALUES (?, ?, 'running')",
    'run_stale',
    new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString()
  );

  const first = markStaleResearchRuns(db, { now });
  assert.equal(first, 1);

  const second = markStaleResearchRuns(db, { now });
  assert.equal(second, 0, 'second call changes nothing');
});
