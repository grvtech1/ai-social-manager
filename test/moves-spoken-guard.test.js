// QC guard: renderMoveOverlays must NOT throw when word-anchored moves have no spoken
// timeline — instead it returns { overlays: [], moveQcWarning: <Hinglish string> }.
// A throw would fail the whole video render; a soft-fail lets the render finish.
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
    // deliberately NO start / end
  };
}

test('renderMoveOverlays: soft-fails with Hinglish warning when word-anchored moves but spoken is null', async () => {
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
    const result = await renderMoveOverlays(db, version.id, dir, null, null, {});
    // Must NOT throw — render must not fail because of missing spoken
    assert.ok(result && typeof result === 'object', 'must return an object, not throw');
    assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
    assert.deepEqual(result.overlays, [], 'no overlays when spoken is null');
    assert.match(
      result.moveQcWarning ?? '',
      /Effects lagaye nahi/,
      'moveQcWarning must contain Hinglish "Effects lagaye nahi"',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderMoveOverlays: does NOT warn when moves have explicit start/end (spoken not needed)', async () => {
  const db = freshDb('spoken-guard-ok');
  ensureMoveTimelines(db);
  const { item, version } = makeVersion(db);

  const moveWithTimes = { ...wordAnchoredMove(), start: 0.5, end: 3.0 };
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify([moveWithTimes]), '{}', nowIso(), nowIso(),
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-ok-'));
  try {
    const result = await renderMoveOverlays(db, version.id, dir, null, null, {});
    assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
    assert.equal(result.moveQcWarning, null, 'no warning when explicit start/end');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('renderMoveOverlays: no approved timeline → { overlays: [], moveQcWarning: null }', async () => {
  const db = freshDb('spoken-guard-none');
  ensureMoveTimelines(db);
  const { version } = makeVersion(db);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-none-'));
  try {
    const result = await renderMoveOverlays(db, version.id, dir, null, null, {});
    assert.ok(Array.isArray(result.overlays), 'result.overlays must be an array');
    assert.deepEqual(result.overlays, []);
    assert.equal(result.moveQcWarning, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
