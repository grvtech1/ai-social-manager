// The Results summary time budget (his decision, 21 Dec 2026): dashboardSummary for 500 published posts x 3 readings ages stays
// under 50 ms (median of 9 runs after 2 warm-ups). E3's outcomes block made it ~45 ms on the laptop (23.9 ms before E3).
// A timing test, opt-in: it runs only with ASM_TIMING=1, on a quiet laptop on mains power (the same code measured 24 vs 40 ms
// on this laptop as its CPU clock changed, 21 Dec). The lead runs it at the deploy gate. Not in test/ci-fast.txt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { dashboardSummary } from '../src/analytics/learning.js';
import { newId } from '../src/core/util.js';

const POSTS = 500;
const BUDGET_MS = 50;

function fill(db) {
  const stamp = '2026-12-01T10:00:00.000Z';
  const platforms = ['instagram', 'youtube', 'facebook'];
  const topics = [['tutorial', 'Tokens explained'], ['tutorial', 'How to stop spam calls'], ['news', 'AI news today']];
  db.tx(() => {
    for (let i = 0; i < POSTS; i += 1) {
      const platform = platforms[i % 3];
      const [pillar, title] = topics[i % 3];
      const content = newId('cnt'); const version = newId('ver'); const post = newId('pst');
      db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, 'ai-in-30', ?, 'published', ?, ?)", content, `${title} ${i}`, pillar, stamp, stamp);
      const choice = i % 2 ? { offerId: 'hk_000000000001', chosenBy: 'owner', text: 'Hook', answerRef: null, contentRevision: 1, format: 'video', angle: 'result' } : null;
      db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)', version, content, JSON.stringify({ hooks: [], ...(choice ? { hookChoice: choice } : {}) }), `h${i}`, 'test', stamp);
      db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, options_json, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'apr_fake', 'published', 'api', NULL, ?, ?, ?)", post, content, platform, version, stamp, stamp, stamp);
      for (const age of [24, 72, 168]) {
        const values = platform === 'instagram' ? { views: 100 + i, reach: 1000, saved: 5, shares: 2, follows: 1 } : { views: 100 + i, shares: 2 };
        for (const [metric, value] of Object.entries(values)) {
          db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', post, platform, metric, value, stamp, age, `${age}h`, 'api');
        }
      }
    }
  });
}

test(`the Results summary for ${POSTS} posts takes under ${BUDGET_MS} ms (median of 9)`, { skip: process.env.ASM_TIMING === '1' ? false : 'timing test: set ASM_TIMING=1 on a quiet laptop' }, () => {
  const db = freshDb();
  fill(db);
  const settings = settingsFor(db);
  const ms = [];
  for (let i = 0; i < 11; i += 1) {
    const t0 = performance.now();
    const out = dashboardSummary(db, settings);
    if (i >= 2) ms.push(performance.now() - t0);
    if (i === 0) assert.ok(out.outcomes?.groups?.length > 0, 'the outcomes block is built');
  }
  ms.sort((a, b) => a - b);
  assert.ok(ms[4] < BUDGET_MS, `median ${ms[4].toFixed(1)} ms is over the ${BUDGET_MS} ms budget`);
});
