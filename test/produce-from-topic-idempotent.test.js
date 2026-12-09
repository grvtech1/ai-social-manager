// Producing a topic twice (a lost reply, a double click) must not make a second video.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { produceFromTopic } from '../src/content/produce.js';
import { nowIso } from '../src/core/util.js';

function insertTopic(db, id, status = 'candidate') {
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, score_breakdown_json, demand_json, label, evidence_ids_json, origin, created_at, updated_at)
     VALUES (?, 'Idempotent topic', 'news', 'time_sensitive', ?, 0.5, '{}', '{}', 'editorial_recommendation', '[]', 'research', ?, ?)`,
    id, status, nowIso(), nowIso()
  );
}

test('producing a topic that is already selected returns the same item and queues no second script job', () => {
  const db = freshDb('produce-idempotent');
  try {
    const settings = settingsFor(db);
    insertTopic(db, 'top_idem');
    const first = produceFromTopic(db, settings, 'top_idem');
    const again = produceFromTopic(db, settings, 'top_idem');
    assert.equal(again.item.id, first.item.id);
    assert.equal(again.existing, true);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM content_items WHERE topic_id = ?', 'top_idem').n, 1);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.script'").n, 1);
  } finally {
    db.close();
  }
});
