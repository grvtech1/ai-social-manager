// Fix 1: render fingerprint includes the approved timeline hash.
// No timeline → same fingerprint; approving one → changes it; draft → no change.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { nowIso, newId, sha256, canonicalJson } from '../src/core/util.js';
import { approvedTimelineKey } from '../src/moves/index.js';
import { registry } from '../src/moves/registry.js';
import { renderSettings } from '../src/media/render.js';
import { defaultSettings } from './helpers.js';

// ── M-a: render reuse key must include resolved module versions ───────────────

// Minimal mock move factory for registry injection.
function mockMove(id, version) {
  return { id, version, defaults: {}, paramsSchema: {}, validate: () => ({ ok: true }), size: () => ({ w: 100, h: 50 }), frame: () => '<svg/>', spans: () => [] };
}

function insertApproved(db, versionId, movesJson) {
  db.run(
    `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'c-ma', versionId, 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso(),
  );
}

test('M-a: approvedTimelineKey changes when live module version bumps (same moves_json)', () => {
  // Simulate a pre-Phase-A.5 approved timeline: no moveVersion in moves_json (old saves
  // never stamped it). The fingerprint key must use getLatest() — so adding v2 to the
  // registry changes the resolved version and therefore the fingerprint.
  const id = 'mv-bump-test2'; // unique id: not registered by any other test
  registry.register(mockMove(id, 1)); // only v1 in registry at first → getLatest returns v1
  const db = freshDb();
  const movesJson = JSON.stringify([{
    uid: 'u1', move: id, // no moveVersion field (pre-stamp timeline)
    params: {}, place: { zone: 'top' }, status: 'keep',
    anchor: { wordIdx: 0 }, start: 0, end: 2.5,
  }]);
  insertApproved(db, 'vBump1', movesJson);
  const fp1 = approvedTimelineKey(db, 'vBump1'); // getLatest(id) → v1 → moduleVersions=[id@1]

  // Register v2: getLatest now returns v2 (same moves_json, different live module).
  registry.register(mockMove(id, 2));
  const fp2 = approvedTimelineKey(db, 'vBump1'); // getLatest(id) → v2 → moduleVersions=[id@2]

  assert.notEqual(fp1, fp2,
    'fingerprint must change after a module version bump so reuseRender fetches the new video');
});

test('M-a: renders without a move timeline stay byte-identical when module version changes', () => {
  registry.register(mockMove('mv-no-tl-test', 1));
  const db = freshDb(); // no row in move_timelines
  const key1 = approvedTimelineKey(db, 'vNoTl');
  registry.register(mockMove('mv-no-tl-test', 2));
  const key2 = approvedTimelineKey(db, 'vNoTl');
  assert.equal(key1, null, 'no timeline → null (render is byte-identical)');
  assert.equal(key2, null, 'still null after module bump (byte-identical render unaffected)');
});

test('approvedTimelineKey returns null when no timeline row exists', () => {
  const db = freshDb();
  const key = approvedTimelineKey(db, 'v-missing');
  assert.equal(key, null, 'no timeline → null');
});

test('approvedTimelineKey returns null for a draft timeline', () => {
  const db = freshDb();
  db.run(
    `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'c1', 'v1', 'draft', 'baseline', '[]', '{}', nowIso(), nowIso(),
  );
  assert.equal(approvedTimelineKey(db, 'v1'), null, 'draft timeline → null (fingerprint unchanged)');
});

test('approvedTimelineKey returns a non-null string for an approved timeline', () => {
  const db = freshDb();
  const movesJson = JSON.stringify([{ uid: 'u1', move: 'count-up-fixture', moveVersion: 1, params: { from: 0, to: 100 }, start: 0.5, end: 2.0, place: { zone: 'top' } }]);
  db.run(
    `INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('mt'), 'c1', 'v2', 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso(),
  );
  const key = approvedTimelineKey(db, 'v2');
  assert.ok(typeof key === 'string' && key.length > 0, 'approved → non-null string');
});

test('approvedTimelineKey changes when move params change', () => {
  const db = freshDb();
  const movesA = JSON.stringify([{ uid: 'u1', move: 'count-up', moveVersion: 1, params: { from: 0, to: 100 }, start: 0.5, end: 2.0, place: { zone: 'top' } }]);
  const movesB = JSON.stringify([{ uid: 'u1', move: 'count-up', moveVersion: 1, params: { from: 0, to: 200 }, start: 0.5, end: 2.0, place: { zone: 'top' } }]);
  db.run(`INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', 'vA', 'approved', 'baseline', movesA, '{}', nowIso(), nowIso());
  db.run(`INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', 'vB', 'approved', 'baseline', movesB, '{}', nowIso(), nowIso());
  assert.notEqual(approvedTimelineKey(db, 'vA'), approvedTimelineKey(db, 'vB'), 'params change → different key');
});

test('approvedTimelineKey changes when move version changes', () => {
  const db = freshDb();
  const mkMoves = (ver) => JSON.stringify([{ uid: 'u1', move: 'count-up', moveVersion: ver, params: { from: 0, to: 100 }, start: 0.5, end: 2.0, place: { zone: 'top' } }]);
  db.run(`INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', 'v3', 'approved', 'baseline', mkMoves(1), '{}', nowIso(), nowIso());
  db.run(`INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), 'c1', 'v4', 'approved', 'baseline', mkMoves(2), '{}', nowIso(), nowIso());
  assert.notEqual(approvedTimelineKey(db, 'v3'), approvedTimelineKey(db, 'v4'), 'version change → different key');
});

test('renderSettings without moveTimeline equals baseline (null is not included)', () => {
  const s = defaultSettings();
  const a = renderSettings(s, null, null, null, null, null);
  const b = renderSettings(s, null, null, null, null, undefined);
  assert.deepEqual(a, b, 'null and undefined moveTimeline produce identical output');
  assert.equal('moveTimeline' in a, false, 'moveTimeline must NOT appear when absent');
});

test('renderSettings with moveTimeline includes it in the output', () => {
  const s = defaultSettings();
  const withMove = renderSettings(s, null, null, null, null, 'abc123def456');
  assert.equal(withMove.moveTimeline, 'abc123def456', 'moveTimeline must be present when provided');
});

test('renderSettings fingerprint changes when moveTimeline is added', () => {
  const s = defaultSettings();
  const base = sha256(canonicalJson(renderSettings(s, null, null, null, null, null)));
  const withMove = sha256(canonicalJson(renderSettings(s, null, null, null, null, 'some-hash')));
  assert.notEqual(base, withMove, 'fingerprint must differ when a move timeline is added');
});
