// D-B: "Galat hai" dismiss with reason chips — storage, penalty, caps.
// RED: confirm failures before implementation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { dismissTopic, DISMISS_REASONS } from '../src/research/collector.js';
import { scoreTopic } from '../src/research/score.js';
import { nowIso } from '../src/core/util.js';
import { parseJson } from '../src/core/util.js';

const NOW = new Date('2026-10-24T10:00:00Z');

// Insert a minimal topic row — only the columns the tests touch.
function insertTopic(db, id, title = 'Test topic') {
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, score_breakdown_json, demand_json, label, evidence_ids_json, origin, created_at, updated_at)
     VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.5, '{}', '{}', 'editorial_recommendation', '[]', 'research', ?, ?)`,
    id, title, nowIso(), nowIso()
  );
}

test('DISMISS_REASONS exports exactly the 5 categorical chips', () => {
  const expected = ['Off-topic', 'Old news', 'Just PR', 'Wrong facts', 'Not for India'];
  assert.deepEqual([...DISMISS_REASONS].sort(), [...expected].sort(),
    'exactly 5 reason chips must be exported');
});

test('dismissTopic: stores reason in demand_json and sets status = dismissed', () => {
  const db = freshDb('dismiss-reason');
  settingsFor(db);
  insertTopic(db, 'top_001', 'OpenAI raises $30B ahead of IPO');

  dismissTopic(db, 'top_001', 'Just PR');

  const row = db.get('SELECT status, demand_json FROM topics WHERE id = ?', 'top_001');
  assert.equal(row.status, 'dismissed', 'status must be dismissed');
  const demand = parseJson(row.demand_json, {});
  assert.equal(demand.dismissReason, 'Just PR', 'reason stored in demand_json.dismissReason');
  db.close();
});

test('dismissTopic: dismiss without reason still sets status = dismissed', () => {
  const db = freshDb('dismiss-no-reason');
  settingsFor(db);
  insertTopic(db, 'top_002', 'Some topic');

  dismissTopic(db, 'top_002', null);

  const row = db.get('SELECT status, demand_json FROM topics WHERE id = ?', 'top_002');
  assert.equal(row.status, 'dismissed');
  const demand = parseJson(row.demand_json, {});
  assert.equal(demand.dismissReason, null, 'null reason stored as null');
  db.close();
});

test('dismissTopic: rejects a reason not in DISMISS_REASONS', () => {
  const db = freshDb('dismiss-invalid');
  settingsFor(db);
  insertTopic(db, 'top_003', 'Some topic');

  assert.throws(
    () => dismissTopic(db, 'top_003', 'this is free text the user typed'),
    (err) => err.code === 'validation_failed' && err.status === 422,
    'free text must be rejected as a bad request, not a server error'
  );
  // Topic must remain candidate (not dismissed)
  const row = db.get('SELECT status FROM topics WHERE id = ?', 'top_003');
  assert.equal(row.status, 'candidate', 'topic is not dismissed after invalid reason');
  db.close();
});

test('score: dismiss-count penalty is proportional (0.1 per dismissal, floor at 0.5 of score)', () => {
  const evidence = [{
    trust_tier: 'reputable',
    is_vendor: false,
    publisher: 'TechCrunch',
    status: 'active',
    published_at: NOW.toISOString(),
    claims: [],
  }];
  const topic = { title: 'OpenAI publishes research on new reasoning model', kind: 'time_sensitive' };
  const base = { now: NOW, history: [], excludeTopics: [] };

  const { score: baseline } = scoreTopic(topic, evidence, base);

  // 1 dismissal → factor 0.9 → score * 0.9
  const { score: one } = scoreTopic(topic, evidence, {
    ...base, dismissCounts: { 'TechCrunch:ai_tech_news': 1 },
  });
  assert.ok(one < baseline, '1 dismissal must reduce score');
  assert.ok(one > baseline / 2, '1 dismissal must not halve score');
  // Allow ±0.002 for Math.round(…*1000)/1000 rounding inside scoreTopic
  assert.ok(Math.abs(one - baseline * 0.9) <= 0.002, `1 dismissal → ~10% penalty (got ${one.toFixed(3)}, expected ~${(baseline * 0.9).toFixed(3)})`);

  // 5 dismissals → factor 0.5 (floor) → score * 0.5
  const { score: five } = scoreTopic(topic, evidence, {
    ...base, dismissCounts: { 'TechCrunch:ai_tech_news': 5 },
  });
  assert.ok(Math.abs(five - baseline * 0.5) <= 0.002, `5 dismissals → score ~halved (got ${five.toFixed(3)}, expected ~${(baseline * 0.5).toFixed(3)})`);
});

test('score: dismiss penalty uses publisher AND category key; other keys do not affect score', () => {
  const evidence = [{
    trust_tier: 'reputable', is_vendor: false, publisher: 'TechCrunch',
    status: 'active', published_at: NOW.toISOString(), claims: [],
  }];
  const topic = { title: 'OpenAI publishes research on new reasoning model', kind: 'time_sensitive' };
  const base = { now: NOW, history: [], excludeTopics: [] };

  const { score: baseline } = scoreTopic(topic, evidence, base);

  // Different publisher: no penalty
  const { score: wrongPub } = scoreTopic(topic, evidence, {
    ...base, dismissCounts: { 'The Verge:ai_tech_news': 5 },
  });
  assert.ok(Math.abs(wrongPub - baseline) < 1e-9,
    'Different-publisher dismiss count must not penalise this topic');

  // Same publisher, different category: no penalty
  const { score: wrongCat } = scoreTopic(topic, evidence, {
    ...base, dismissCounts: { 'TechCrunch:workaround': 5 },
  });
  assert.ok(Math.abs(wrongCat - baseline) < 1e-9,
    'Different-category dismiss count must not penalise this topic');
});
