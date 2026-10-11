// Tests for WP-D: India/US-hw scoring changes and pickWeeklyTopics helper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreTopic } from '../src/research/score.js';
import { pickWeeklyTopics } from '../public/js/picks.js';

// Minimal evidence fixture (one primary vendor source).
const primaryEv = [{ trust_tier: 'primary', is_vendor: true, publisher: 'OpenAI', status: 'active', published_at: new Date().toISOString(), claims: [] }];

// ─── Scoring: US-only hardware penalty ──────────────────────────────────────

test('US-only hardware topics score lower than Indian-audience topics', () => {
  const usHw = scoreTopic({ title: 'NVIDIA RTX Spark Windows PCs', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });
  const india = scoreTopic({ title: 'Gemini ka naya free feature Indian students ke liye', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });

  assert.ok(
    india.score > usHw.score,
    `India topic (${india.score.toFixed(3)}) should outscore US-hw topic (${usHw.score.toFixed(3)})`,
  );

  // audienceRelevance specifically must carry the penalty/bonus.
  assert.ok(
    india.breakdown.audienceRelevance.value > usHw.breakdown.audienceRelevance.value,
    'India topic audienceRelevance should be higher',
  );
});

test('RTX title gets the US-hw penalty in the audienceRelevance reason', () => {
  const r = scoreTopic({ title: 'RTX 5090 review for gamers', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /US-only hardware/i);
});

test('India-relevant topic gets the India bonus in the audienceRelevance reason', () => {
  const r = scoreTopic({ title: 'UPI se payment kaise kare free mein', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /India-relevant/i);
});

test('GeForce GPU title is penalised', () => {
  const r = scoreTopic({ title: 'New GeForce driver update', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.ok(r.breakdown.audienceRelevance.value < 0.4, `Expected < 0.4, got ${r.breakdown.audienceRelevance.value}`);
});

test('macOS-only title is penalised', () => {
  const r = scoreTopic({ title: 'macOS Sequoia update for MacBook', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.ok(r.breakdown.audienceRelevance.value < 0.4, `Expected < 0.4, got ${r.breakdown.audienceRelevance.value}`);
});

test('Hindi/Bharat in title gives India bonus', () => {
  const r = scoreTopic({ title: 'ChatGPT ab Hindi mein baat karega', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /India-relevant/i);
  assert.ok(r.breakdown.audienceRelevance.value >= 0.65);
});

test('rupee sign in text gives India bonus', () => {
  const r = scoreTopic({ title: 'AI tool jo ₹ mein milta hai India mein', kind: 'time_sensitive' }, primaryEv, { history: [] });
  assert.match(r.breakdown.audienceRelevance.reason, /India-relevant/i);
});

test('general AI topic without India or US-hw terms is unaffected', () => {
  const r = scoreTopic({ title: 'New AI writing assistant launched', kind: 'time_sensitive' }, primaryEv, { history: [] });
  // No penalty, no bonus; score should stay at base+learner level.
  assert.ok(!r.breakdown.audienceRelevance.reason.includes('US-only'));
  assert.ok(!r.breakdown.audienceRelevance.reason.includes('India-relevant'));
});

test('existing test: practical how-to still outranks corporate PR', () => {
  const howTo = scoreTopic({ title: 'How to use the new study mode for beginners', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });
  const corp = scoreTopic({ title: 'Company announces graduate fellowships and awards', kind: 'time_sensitive' }, primaryEv, { history: [], excludeTopics: [] });
  assert.ok(howTo.score > corp.score, 'practical how-to outranks corporate PR');
});

// ─── pickWeeklyTopics ────────────────────────────────────────────────────────

const NOW = new Date('2026-10-11T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function makeTopic(overrides) {
  return {
    id: 't1',
    title: 'Test topic',
    status: 'candidate',
    score: 0.5,
    expires_at: null,
    created_at: new Date(NOW.getTime() - DAY).toISOString(),
    updated_at: new Date(NOW.getTime() - DAY).toISOString(),
    ...overrides,
  };
}

test('pickWeeklyTopics returns at most 5 topics', () => {
  const topics = Array.from({ length: 10 }, (_, i) => makeTopic({ id: `t${i}`, score: i * 0.1 }));
  const picks = pickWeeklyTopics(topics, NOW);
  assert.ok(picks.length <= 5, `Expected ≤ 5, got ${picks.length}`);
});

test('pickWeeklyTopics filters out expired topics', () => {
  const expired = makeTopic({ id: 'exp', expires_at: new Date(NOW.getTime() - DAY).toISOString() });
  const active = makeTopic({ id: 'act', expires_at: new Date(NOW.getTime() + DAY).toISOString() });
  const picks = pickWeeklyTopics([expired, active], NOW);
  assert.ok(picks.every((t) => t.id !== 'exp'), 'expired topic must not appear');
  assert.ok(picks.some((t) => t.id === 'act'), 'active topic must appear');
});

test('pickWeeklyTopics filters out dismissed/produced topics', () => {
  const dismissed = makeTopic({ id: 'dis', status: 'dismissed' });
  const candidate = makeTopic({ id: 'cand', status: 'candidate' });
  const picks = pickWeeklyTopics([dismissed, candidate], NOW);
  assert.ok(picks.every((t) => t.id !== 'dis'), 'dismissed topic must not appear');
  assert.equal(picks.length, 1);
});

test('pickWeeklyTopics prefers this-week topics over older ones', () => {
  const old = makeTopic({ id: 'old', score: 0.9, updated_at: new Date(NOW.getTime() - 10 * DAY).toISOString() });
  const fresh = makeTopic({ id: 'fresh', score: 0.3, updated_at: new Date(NOW.getTime() - 2 * DAY).toISOString() });
  const picks = pickWeeklyTopics([old, fresh], NOW);
  // fresh (this week, score 0.3) should appear before old (10 days ago, score 0.9)
  assert.equal(picks[0].id, 'fresh', 'this-week topic should be first even if score is lower');
  assert.equal(picks[1].id, 'old');
});

test('pickWeeklyTopics sorts by score within same recency group', () => {
  const t1 = makeTopic({ id: 't1', score: 0.3, updated_at: new Date(NOW.getTime() - 2 * DAY).toISOString() });
  const t2 = makeTopic({ id: 't2', score: 0.7, updated_at: new Date(NOW.getTime() - 3 * DAY).toISOString() });
  const picks = pickWeeklyTopics([t1, t2], NOW);
  assert.equal(picks[0].id, 't2', 'higher score wins within same week');
});

test('pickWeeklyTopics with no topics returns empty array', () => {
  assert.deepEqual(pickWeeklyTopics([], NOW), []);
});

test('pickWeeklyTopics never mutates input topics', () => {
  const input = [makeTopic({ id: 't1' }), makeTopic({ id: 't2' })];
  const original = JSON.stringify(input);
  pickWeeklyTopics(input, NOW);
  assert.equal(JSON.stringify(input), original, 'input array must not be mutated');
});

test('pickWeeklyTopics accepts a Date object or ISO string as "now"', () => {
  const t = makeTopic({ updated_at: '2026-10-10T00:00:00Z' });
  const r1 = pickWeeklyTopics([t], new Date('2026-10-11T00:00:00Z'));
  const r2 = pickWeeklyTopics([t], '2026-10-11T00:00:00Z');
  assert.equal(r1.length, 1);
  assert.equal(r2.length, 1);
});
