// QC guard: renderMoveOverlays must throw when an approved timeline has word-anchored
// moves (anchor.wordIdx, no top-level start/end) but spoken is null.
// Without the guard the function silently draws nothing — frameCount=NaN, loop never runs.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { renderMoveOverlays } from '../src/moves/index.js';
import { newId, nowIso } from '../src/core/util.js';

function ensureMoveTimelines(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY,
    content_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]',
    checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
}

function makeVersion(db) {
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Guard test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Point ${i + 1} is important.`, claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } },
    { createdBy: 'test' },
  );
  return { item, version };
}

// A word-anchored move: has anchor.wordIdx but NO top-level start/end.
// This is what the director generates; timing comes from resolveWordAnchors + spoken.
function wordAnchoredMove() {
  return {
    uid: newId('mv'),
    move: 'step-card',
    moveVersion: 1,
    anchor: { wordIdx: 0, phrase: 'Point' },
    params: { step: 1, total: 3, label: 'Workflow' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    rules: [],
    // deliberately NO start / end — director leaves timing to resolveWordAnchors
  };
}

test('renderMoveOverlays: throws when approved timeline has word-anchored moves but spoken is null', async () => {
  const db = freshDb('spoken-guard');
  ensureMoveTimelines(db);
  const { item, version } = makeVersion(db);

  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify([wordAnchoredMove()]), '{}', nowIso(), nowIso(),
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-test-'));
  try {
    await assert.rejects(
      () => renderMoveOverlays(db, version.id, dir, null, null, {}),
      /no_spoken_words/,
      'must throw moves:no_spoken_words when word-anchored moves have no spoken timeline',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderMoveOverlays: does NOT throw when moves have explicit start/end (no spoken needed)', async () => {
  const db = freshDb('spoken-guard-ok');
  ensureMoveTimelines(db);
  const { item, version } = makeVersion(db);

  // Move with both anchor.wordIdx AND explicit start/end — spoken not required
  const moveWithTimes = {
    ...wordAnchoredMove(),
    start: 0.5,
    end: 3.0,
  };
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify([moveWithTimes]), '{}', nowIso(), nowIso(),
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-ok-'));
  try {
    // Should not throw — start/end are explicit, no word timing needed
    const overlays = await renderMoveOverlays(db, version.id, dir, null, null, {});
    assert.ok(Array.isArray(overlays), 'should return overlays array without throwing');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderMoveOverlays: no approved timeline → returns [] without throwing', async () => {
  const db = freshDb('spoken-guard-none');
  ensureMoveTimelines(db);
  const { version } = makeVersion(db);
  // no row inserted

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-none-'));
  try {
    const overlays = await renderMoveOverlays(db, version.id, dir, null, null, {});
    assert.deepEqual(overlays, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
