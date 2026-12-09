// Step 0 (v3 plan): the 9.8 scorecard's pure functions over DB rows. No database, no files: fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  percentile, handlerKeys, unrecoveredFailures, publishOutcomes, waitP95ByType, scriptStats, renderFailures, importShare,
  jobTypeCounts, revokedApprovals, stalledItems, qcPass, toolCallStats, runFailures, buildScorecard, formatScorecard, LOW_SAMPLE_N,
} from '../src/ops/scorecard.js';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
let n = 0;
const job = (type, status, extra = {}) => ({ id: `j${++n}`, type, status, payload_json: '{}', created_at: iso(DAY), run_after: iso(DAY), started_at: iso(DAY), finished_at: iso(DAY - MIN), last_error: null, ...extra });

test('percentile: nearest rank, null when empty', () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
});

test('handlerKeys: reads the job type keys of createHandlers from the source text', () => {
  const src = "export function createHandlers() {\n  return {\n    'research.run': (p) => x,\n    'content.render': async ({ contentId }, ctx) => {\n      'not.a.key': 1,\n    },\n  };\n}";
  assert.deepEqual(handlerKeys(src), ['research.run', 'content.render']);
});

test('handlerKeys: counts unquoted keys (noop) and skips a spread line and nested keys', () => {
  const src = "export function createHandlers() {\n  const x = {\n    early: 1,\n  };\n  return {\n    ...(rt?.handlers ?? {}),\n    noop: (p) => p,\n    'research.run': (p) => x,\n    sweep: async () => {\n      inner: 1,\n    },\n  };\n}";
  assert.deepEqual(handlerKeys(src), ['noop', 'research.run', 'sweep']);
});

test('unrecoveredFailures: one unreadable created_at does not hide a later success that recovers a failure', () => {
  const jobs = [
    job('content.script', 'failed', { payload_json: '{"contentId":"c1"}', created_at: iso(3 * DAY) }),
    job('content.script', 'succeeded', { payload_json: '{"contentId":"c1"}', created_at: 'not a date' }),
    job('content.script', 'succeeded', { payload_json: '{"contentId":"c1"}', created_at: iso(2 * DAY) }),
  ];
  assert.equal(unrecoveredFailures(jobs).unrecovered, 0);
});

test('unrecoveredFailures: a later success of the same type and target recovers a failure; noise types are left out', () => {
  const jobs = [
    job('content.script', 'failed', { payload_json: '{"contentId":"c1"}', created_at: iso(3 * DAY) }),
    job('content.script', 'succeeded', { payload_json: '{"contentId":"c1","quotaWaits":1}', created_at: iso(2 * DAY) }),
    job('content.script', 'failed', { payload_json: '{"contentId":"c2"}' }),
    job('publish.post', 'succeeded', { payload_json: '{"postId":"p1"}' }),
    job('community.keyword_dm', 'failed'),
    job('noop', 'succeeded'),
    job('publish.post', 'cancelled', { payload_json: '{"postId":"p2"}' }),
  ];
  const r = unrecoveredFailures(jobs);
  assert.equal(r.total, 4, 'finished jobs, noise and cancelled left out');
  assert.equal(r.failed, 2);
  assert.equal(r.unrecovered, 1);
  assert.deepEqual(r.byType.find((t) => t.type === 'content.script'), { type: 'content.script', total: 3, failed: 2, unrecovered: 1 });
});

test('publishOutcomes: within 1 h untouched and first try; not yet due and cancelled posts are left out', () => {
  const post = (extra) => ({ id: `p${++n}`, state: 'published', mode: 'publish', scheduled_at: iso(5 * HOUR), created_at: iso(6 * HOUR), published_at: iso(5 * HOUR - 5 * MIN), attempts: 1, ...extra });
  const late = post({ published_at: iso(3 * HOUR) });
  const retried = post({});
  const posts = [post({}), late, retried, post({ state: 'failed', published_at: null, attempts: 3 }), post({ state: 'cancelled' }), post({ scheduled_at: iso(10 * MIN) }), post({ attempts: 2, published_at: iso(5 * HOUR - 20 * MIN) })];
  const r = publishOutcomes(posts, new Set([retried.id]), NOW);
  assert.equal(r.n, 5);
  assert.equal(r.untouchedWithin1h, 2, 'on time, not retried by him');
  assert.equal(r.firstTry, 2, 'one attempt, not retried');
  const auto = publishOutcomes([post({ mode: 'auto' }), post({ mode: 'manual' })], new Set(), NOW);
  assert.equal(auto.n, 1, 'auto-rule posts count; manual (export) posts do not');
});

test('waitP95ByType: start minus the later of created and run_after, per type, slowest first', () => {
  const jobs = [
    job('publish.post', 'succeeded', { created_at: iso(HOUR), run_after: iso(HOUR), started_at: iso(HOUR - 30_000) }),
    job('content.script', 'succeeded', { created_at: iso(2 * HOUR), run_after: iso(HOUR), started_at: iso(HOUR - 10 * MIN) }),
    job('content.script', 'queued', { started_at: null }),
  ];
  assert.deepEqual(waitP95ByType(jobs), [{ type: 'content.script', n: 1, p95S: 600, p50S: 600 }, { type: 'publish.post', n: 1, p95S: 30, p50S: 30 }]);
});

test('scriptStats and renderFailures: p95 run time, failures split by disk', () => {
  const s = scriptStats([
    job('content.script', 'succeeded', { started_at: iso(HOUR), finished_at: iso(HOUR - 40_000) }),
    job('content.script', 'succeeded', { started_at: iso(HOUR), finished_at: iso(HOUR - 90_000) }),
    job('content.script', 'failed'),
    job('content.render', 'failed'),
  ]);
  assert.deepEqual(s, { n: 3, failed: 1, p95S: 90 });
  const r = renderFailures([
    job('content.render', 'failed', { last_error: 'The disk is nearly full (0.4 GB free)' }),
    job('content.render', 'failed', { last_error: 'Uploaded narration is handled separately' }),
    job('content.render', 'succeeded'),
    job('content.script', 'failed', { last_error: 'ENOSPC' }),
  ]);
  assert.deepEqual(r, { n: 3, failed: 2, disk: 1, other: 1 });
});

test('importShare, jobTypeCounts, revokedApprovals', () => {
  assert.deepEqual(importShare([{ created_by: 'import' }, { created_by: 'owner' }, { created_by: 'import' }]), { n: 3, imports: 2, inApp: 1 });
  assert.deepEqual(jobTypeCounts(['a', 'b', 'c'], ['a', 'z']), { registered: 3, everRun: 1, neverRun: 2 });
  const r = revokedApprovals([{ revoked_at: null }, { revoked_at: iso(DAY), revoked_reason: 'cover changed after approval' }, { revoked_at: iso(DAY), revoked_reason: 'cover changed after approval' }]);
  assert.deepEqual(r, { n: 3, revoked: 2, reasons: { 'cover changed after approval': 2 } });
});

test('stalledItems: items in a waiting state longer than 14 days, by state with the median age', () => {
  const item = (state, daysAgo) => ({ state, updated_at: iso(daysAgo * DAY) });
  const r = stalledItems([item('scripted', 40), item('scripted', 20), item('scripted', 2), item('review_required', 60), item('published', 90)], NOW);
  assert.equal(r.stalled, 3);
  assert.deepEqual(r.byState, [{ state: 'scripted', n: 2, medianDays: 20 }, { state: 'review_required', n: 1, medianDays: 60 }]);
});

test('qcPass, toolCallStats, runFailures', () => {
  const reports = [{ checks_json: JSON.stringify([{ id: 'audio.loudness', status: 'pass' }]) }, { checks_json: JSON.stringify([{ id: 'audio.loudness', status: 'fail' }]) }, { checks_json: 'not json' }];
  assert.deepEqual(qcPass(reports, 'audio.loudness'), { n: 2, pass: 1 });
  assert.deepEqual(toolCallStats([{ ok: 1, duration_ms: 1000 }, { ok: 0, duration_ms: 50_000 }, { ok: 1, duration_ms: 2000, cache_hit: 1 }]), { n: 2, failed: 1, p95Ms: 50_000, cacheHits: 1 });
  assert.deepEqual(runFailures([{ status: 'failed' }, { status: 'done' }, { status: 'running' }]), { n: 2, failed: 1 });
});

function data(over = {}) {
  return {
    jobs: [job('content.script', 'succeeded', { started_at: iso(HOUR), finished_at: iso(HOUR - 30_000) })],
    posts: [], retriedPostIds: new Set(), versions: [{ created_by: 'owner' }], registeredTypes: ['content.script'], everRunTypes: ['content.script'],
    approvals: [], items: [], qcReports: [], toolCalls: null, voiceRuns: [], bigFiles: { scanned: 10, over: 0 }, ...over,
  };
}

test('buildScorecard: 7 rows, each metric has value, target, status and n; low samples are marked', () => {
  const card = buildScorecard(data(), { now: NOW, days: 30 });
  assert.deepEqual(card.rows.map((r) => r.name), ['Architecture', 'Reliability', 'Speed', 'Usability', 'Video quality', 'AI/tools', 'Tests']);
  for (const row of card.rows) {
    for (const m of row.metrics) {
      assert.ok(m.label && m.target !== undefined && ['PASS', 'FAIL', 'NO DATA', 'INFO'].includes(m.status), `${row.name}: ${m.label}`);
    }
    assert.ok(row.metrics.length + row.notMeasured.length > 0, `${row.name} prints something`);
  }
  const script = card.rows.find((r) => r.name === 'Speed').metrics.find((m) => /Script time/.test(m.label));
  assert.equal(script.status, 'PASS');
  assert.equal(script.n, 1);
  assert.equal(script.lowSample, true, `n < ${LOW_SAMPLE_N}`);
  const tests = card.rows.find((r) => r.name === 'Tests');
  assert.equal(tests.metrics.length, 0);
  assert.ok(tests.notMeasured.every((x) => x.what && x.how));
});

test('buildScorecard: no tool_calls table yet = NO DATA, not a failure', () => {
  const ai = buildScorecard(data({ toolCalls: null }), { now: NOW, days: 30 }).rows.find((r) => r.name === 'AI/tools');
  assert.equal(ai.metrics.find((m) => /AI call time/.test(m.label)).status, 'NO DATA');
});

test('formatScorecard: a plain text table with PASS/FAIL, n and LOW SAMPLE, and the not-measured lines', () => {
  const text = formatScorecard(buildScorecard(data(), { now: NOW, days: 30 }));
  assert.match(text, /Scorecard: last 30 days/);
  assert.match(text, /Script time p95.*PASS.*n=1 LOW SAMPLE/);
  assert.match(text, /not measured yet: .+ \(how: .+\)/);
});
