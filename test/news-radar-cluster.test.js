// TDD: populateClusterSignals writes demand_json.cluster.publishers from evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { populateClusterSignals } from '../src/research/radar.js';
import { nowIso, parseJson } from '../src/core/util.js';

function insertEvRow(db, { id, topicId, publisher }) {
  db.run(
    `INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, trust_tier, is_vendor)
     VALUES (?, NULL, ?, ?, ?, '', datetime('now'), datetime('now'), 'reputable', 0)`,
    id, `https://example.com/${id}`, publisher, `Title for ${id}`
  );
  // Also update the topic's evidence_ids_json
  const t = db.get('SELECT evidence_ids_json FROM topics WHERE id = ?', topicId);
  const ids = parseJson(t?.evidence_ids_json, []);
  db.run('UPDATE topics SET evidence_ids_json = ? WHERE id = ?', JSON.stringify([...ids, id]), topicId);
}

function insertTopic(db, { id, title }) {
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, expires_at, created_at, updated_at)
     VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.5, '[]', 'research', datetime('now', '+7 days'), datetime('now'), datetime('now'))`,
    id, title
  );
}

test('populateClusterSignals: writes unique publishers into demand_json.cluster.publishers', () => {
  const db = freshDb();
  settingsFor(db);

  insertTopic(db, { id: 'top1', title: 'PHP2Shell critical vulnerability' });
  insertEvRow(db, { id: 'ev1', topicId: 'top1', publisher: 'Krebs on Security' });
  insertEvRow(db, { id: 'ev2', topicId: 'top1', publisher: 'The Hacker News' });
  insertEvRow(db, { id: 'ev3', topicId: 'top1', publisher: 'Krebs on Security' }); // duplicate → deduped

  populateClusterSignals(db);

  const t = db.get('SELECT demand_json FROM topics WHERE id = ?', 'top1');
  const cluster = parseJson(t.demand_json, {}).cluster ?? {};
  assert.ok(Array.isArray(cluster.publishers), 'publishers should be an array');
  assert.equal(cluster.publishers.length, 2, 'duplicate publisher deduped: 2 unique');
  assert.ok(cluster.publishers.includes('Krebs on Security'), 'Krebs present');
  assert.ok(cluster.publishers.includes('The Hacker News'), 'THN present');
});

test('populateClusterSignals: preserves existing cluster.hnPoints', () => {
  const db = freshDb();
  settingsFor(db);

  insertTopic(db, { id: 'top2', title: 'Big story with HN points' });
  insertEvRow(db, { id: 'ev4', topicId: 'top2', publisher: 'Reuters' });
  // Pre-set hnPoints in demand_json
  db.run("UPDATE topics SET demand_json = ? WHERE id = 'top2'", JSON.stringify({ cluster: { hnPoints: 750 } }));

  populateClusterSignals(db);

  const t = db.get("SELECT demand_json FROM topics WHERE id = 'top2'");
  const cluster = parseJson(t.demand_json, {}).cluster ?? {};
  assert.equal(cluster.hnPoints, 750, 'hnPoints preserved after populateClusterSignals');
  assert.deepEqual(cluster.publishers, ['Reuters'], 'publishers written');
});

test('populateClusterSignals: skips topics with no evidence', () => {
  const db = freshDb();
  settingsFor(db);

  insertTopic(db, { id: 'top3', title: 'Empty topic' });
  // No evidence inserted

  populateClusterSignals(db);

  const t = db.get("SELECT demand_json FROM topics WHERE id = 'top3'");
  const demand = parseJson(t.demand_json, {});
  assert.ok(!demand.cluster?.publishers, 'no publishers written for empty topic');
});

test('populateClusterSignals: only updates candidate time_sensitive topics', () => {
  const db = freshDb();
  settingsFor(db);

  // A dismissed topic — should not be updated
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, expires_at, created_at, updated_at)
     VALUES ('top4', 'Dismissed story', 'news', 'time_sensitive', 'dismissed', 0.3, '[]', 'research', datetime('now', '+7 days'), datetime('now'), datetime('now'))`
  );
  insertEvRow(db, { id: 'ev5', topicId: 'top4', publisher: 'TechCrunch' });

  populateClusterSignals(db);

  const t = db.get("SELECT demand_json FROM topics WHERE id = 'top4'");
  const cluster = parseJson(t.demand_json, {}).cluster ?? {};
  assert.ok(!cluster.publishers, 'dismissed topic not updated by populateClusterSignals');
});
