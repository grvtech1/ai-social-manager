// The news fixes as a research run applies them (src/research/collector.js rescoreTopic): a topic keeps its India
// signal for its badge, and his "Galat hai" chips lower the next topic from the same publisher and category.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { rescoreTopic } from '../src/research/collector.js';

function evidence(db, { publisher, title, pricing = null, regions = null }) {
  const id = newId('ev');
  db.run("INSERT INTO evidence (id, url, publisher, title, retrieved_at, published_at, status, trust_tier, is_vendor, pricing, regions) VALUES (?, ?, ?, ?, ?, ?, 'active', 'reputable', 0, ?, ?)",
    id, `https://example.com/${id}`, publisher, title, nowIso(), nowIso(), pricing, regions);
  return id;
}

function topic(db, title, evIds, { status = 'candidate', demand = {} } = {}) {
  const id = newId('top');
  db.run("INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, demand_json, origin, created_at, updated_at) VALUES (?, ?, 'news', 'time_sensitive', ?, 0, ?, ?, 'research', ?, ?)",
    id, title, status, JSON.stringify(evIds), JSON.stringify(demand), nowIso(), nowIso());
  return id;
}

test('a demand lookup (YouTube/HN rescore) keeps the topic\'s insight, so the daily insight call is not repeated', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const ev = evidence(db, { publisher: 'TechCrunch', title: 'Gemini gets a new trick for long chats' });
  const insight = { text: 'Long chats stay on topic.', at: '2026-11-29T03:00:00.000Z', day: '2026-11-29', provider: 'free' };
  const id = topic(db, 'Gemini gets a new trick for long chats', [ev], { demand: { insight } });
  rescoreTopic(db, id, settings, { demand: { youtube: { views: 1200, results: 8 } } });
  const demand = parseJson(db.get('SELECT demand_json FROM topics WHERE id = ?', id).demand_json, {});
  assert.deepEqual(demand.insight, insight);
});

test('a topic the owner made keeps its series and pillar on rescore (only research topics get them from the fit lane)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const id = newId('top');
  db.run("INSERT INTO topics (id, title, pillar, series, kind, status, score, evidence_ids_json, demand_json, origin, created_at, updated_at) VALUES (?, ?, 'tutorial', 'my-own-series', 'evergreen', 'candidate', 0, '[]', '{}', 'manual', ?, ?)",
    id, 'How to use ChatGPT for Excel formulas', nowIso(), nowIso());
  rescoreTopic(db, id, settings);
  const row = db.get('SELECT pillar, series FROM topics WHERE id = ?', id);
  assert.equal(row.series, 'my-own-series');
  assert.equal(row.pillar, 'tutorial');
});

test('a rescored topic keeps its India signal (with the ₹ price) for its badge', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const ev = evidence(db, { publisher: 'Gadgets 360', title: 'Galaxy phone launched in India', pricing: '₹24,999', regions: 'India' });
  const id = topic(db, 'Galaxy phone launched in India at ₹24,999', [ev]);
  rescoreTopic(db, id, settings);
  const demand = parseJson(db.get('SELECT demand_json FROM topics WHERE id = ?', id).demand_json, {});
  assert.equal(demand.india, 'available');
  assert.equal(demand.indiaPrice, '₹24,999');
});

test('his "Galat hai" chips on a publisher\'s topics lower its next similar topic (never below half)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const title = 'New AI model update for Android phones';
  const fresh = topic(db, title, [evidence(db, { publisher: 'Example Tech', title })]);
  const before = rescoreTopic(db, fresh, settings);
  for (let k = 0; k < 3; k += 1) {
    topic(db, `${title} ${k}`, [evidence(db, { publisher: 'Example Tech', title: `${title} ${k}` })], { status: 'dismissed', demand: { dismissReason: 'pr' } });
  }
  const after = rescoreTopic(db, fresh, settings);
  assert.ok(after < before, `lower after his chips: ${before} → ${after}`);
  assert.ok(after >= before * 0.5, 'never below half');
});
