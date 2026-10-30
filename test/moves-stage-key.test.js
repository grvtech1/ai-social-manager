// Stage key and render fingerprint tests:
// - The move hash (stageKey equivalent) changes when move version increments.
// - renderMoveOverlays returns [] when no approved timeline exists (byte-identical render).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { moveHash } from '../src/moves/cache.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { nowIso, newId } from '../src/core/util.js';

// freshDb() calls openDatabase() which runs all migrations including 28, so move_timelines exists.

test('move hash changes when version increments (stageKey fingerprint changes)', () => {
  const params = { from: 0, to: 100, label: '' };
  const size = { w: 300, h: 120 };
  const h1 = moveHash('count-up', 1, params, size, 30, {});
  const h2 = moveHash('count-up', 2, params, size, 30, {});
  assert.notEqual(h1, h2, 'stageKey must differ when move version changes');
});

test('renderMoveOverlays returns [] when no approved timeline row exists (fingerprint byte-identical)', async () => {
  const db = freshDb();
  // move_timelines table exists (migration 28) but no row → must return []
  const { overlays } = await renderMoveOverlays(db, 'version-id-xyz', '/tmp/fake-dir', null, null);
  assert.deepEqual(overlays, [], 'No timeline → [] → render is byte-identical');
});

test('renderMoveOverlays returns [] when timeline exists but status is not "approved"', async () => {
  const db = freshDb();
  db.run(
    `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'c1', 'v1', 'draft', 'baseline', '[]', '{}', nowIso(), nowIso(),
  );
  const { overlays } = await renderMoveOverlays(db, 'v1', '/tmp/fake-dir', null, null);
  assert.deepEqual(overlays, [], 'draft timeline → [] → render is byte-identical');
});

test('renderMoveOverlays returns [] when timeline is approved but moves_json is empty', async () => {
  const db = freshDb();
  db.run(
    `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'c1', 'v2', 'approved', 'baseline', '[]', '{}', nowIso(), nowIso(),
  );
  const { overlays } = await renderMoveOverlays(db, 'v2', '/tmp/fake-dir', null, null);
  assert.deepEqual(overlays, [], 'approved but empty moves → []');
});
