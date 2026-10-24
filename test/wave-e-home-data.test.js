// Wave E – Feature 1: "Ready to Record" data in /api/overview.
// Videos in 'scripted' state whose state_reason starts "Waiting for" are shown on the Home
// screen so the owner knows to record them. Up to 5 titles with a link to their Studio recorder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { readyToRecord } from '../src/web/api-core.js';

function seedScriptedVideos(db) {
  const insert = (title, state, state_reason = null) => {
    const id = `cnt_${title.replace(/\s+/g, '_').slice(0, 8)}`;
    db.run(
      "INSERT INTO content_items (id, title, series, pillar, state, state_reason, created_at, updated_at) VALUES (?, ?, 'test', 'tutorial', ?, ?, ?, ?)",
      id, title, state, state_reason, nowIso(), nowIso(),
    );
    db.run(
      "INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'hash0', 'test', ?)",
      `ver_${id}`, id, nowIso(),
    );
    db.run("UPDATE content_items SET current_version_id = ? WHERE id = ?", `ver_${id}`, id);
    return id;
  };
  const w1 = insert('Camera Ready', 'scripted', 'Waiting for your camera recording');
  const w2 = insert('Voice Ready', 'scripted', 'Waiting for your voice recording');
  const w3 = insert('Avatar Wait', 'scripted', 'Waiting for your avatar clip');
  const other = insert('Idea Only', 'idea'); // not scripted
  const noWait = insert('No Reason', 'scripted'); // scripted but no wait reason
  const rendered = insert('Already Rendered', 'rendered', 'Waiting for recording'); // state not scripted
  return { w1, w2, w3, other, noWait, rendered };
}

test('readyToRecord: returns only scripted videos with "Waiting for" state_reason', () => {
  const db = freshDb();
  settingsFor(db);
  const { w1, w2, w3, other, noWait, rendered } = seedScriptedVideos(db);
  const result = readyToRecord(db);
  const ids = result.items.map((i) => i.id);
  assert.ok(ids.includes(w1), 'camera waiting must be included');
  assert.ok(ids.includes(w2), 'voice waiting must be included');
  assert.ok(ids.includes(w3), 'avatar waiting must be included');
  assert.ok(!ids.includes(other), 'idea-state video must not be included');
  assert.ok(!ids.includes(noWait), 'scripted with no wait reason must not be included');
  assert.ok(!ids.includes(rendered), 'rendered state must not be included even if reason says waiting');
});

test('readyToRecord: items include id, title, and state_reason', () => {
  const db = freshDb();
  settingsFor(db);
  seedScriptedVideos(db);
  const result = readyToRecord(db);
  assert.ok(result.items.length > 0);
  for (const item of result.items) {
    assert.ok(item.id, 'must have id');
    assert.ok(item.title, 'must have title');
    assert.ok(item.state_reason, 'must have state_reason');
  }
});

test('readyToRecord: at most 5 items returned', () => {
  const db = freshDb();
  settingsFor(db);
  // Insert 7 waiting videos
  for (let i = 0; i < 7; i += 1) {
    const id = `cnt_wait${i}`;
    db.run(
      "INSERT INTO content_items (id, title, series, pillar, state, state_reason, created_at, updated_at) VALUES (?, ?, 'test', 'tutorial', 'scripted', 'Waiting for your recording', ?, ?)",
      id, `Video ${i}`, nowIso(), nowIso(),
    );
    db.run(
      "INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'hash0', 'test', ?)",
      `ver_${id}`, id, nowIso(),
    );
    db.run("UPDATE content_items SET current_version_id = ? WHERE id = ?", `ver_${id}`, id);
  }
  const result = readyToRecord(db);
  assert.ok(result.items.length <= 5, `must return at most 5 items; got ${result.items.length}`);
});

test('readyToRecord: count includes all waiting videos, not just the 5 shown', () => {
  const db = freshDb();
  settingsFor(db);
  for (let i = 0; i < 8; i += 1) {
    const id = `cnt_cnt${i}`;
    db.run(
      "INSERT INTO content_items (id, title, series, pillar, state, state_reason, created_at, updated_at) VALUES (?, ?, 'test', 'tutorial', 'scripted', 'Waiting for your recording', ?, ?)",
      id, `Count Video ${i}`, nowIso(), nowIso(),
    );
    db.run(
      "INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'hash0', 'test', ?)",
      `ver_${id}`, id, nowIso(),
    );
    db.run("UPDATE content_items SET current_version_id = ? WHERE id = ?", `ver_${id}`, id);
  }
  const result = readyToRecord(db);
  assert.ok(result.count >= 8, `count must be total, not capped; got ${result.count}`);
  assert.ok(result.items.length <= 5, 'items list is capped at 5');
});

test('readyToRecord: empty result when nothing is waiting', () => {
  const db = freshDb();
  settingsFor(db);
  const result = readyToRecord(db);
  assert.deepEqual(result, { count: 0, items: [] });
});
