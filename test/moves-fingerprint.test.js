// Fix 1: render fingerprint includes the approved timeline hash.
// No timeline → same fingerprint; approving one → changes it; draft → no change.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { nowIso, newId, sha256, canonicalJson } from '../src/core/util.js';
import { approvedTimelineKey } from '../src/moves/index.js';
import { renderSettings } from '../src/media/render.js';
import { defaultSettings } from './helpers.js';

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
