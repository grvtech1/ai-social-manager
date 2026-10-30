// Issue 1(c): phrase re-anchoring at render time.
// If the word at anchor.wordIdx no longer matches the phrase's first word (because
// a word was trimmed / removed between render 1 and render 2), the render must:
//   - search for the phrase's first word near the old index and re-anchor to it, OR
//   - skip the move with a Hinglish QC warning if the phrase cannot be found.
//
// It must NEVER silently land the effect on the wrong word.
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

function ensureMTTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS move_timelines (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, version_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', director TEXT,
    moves_json TEXT NOT NULL DEFAULT '[]', checks_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
}

function makeVersion(db) {
  settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Phrase test', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const scenes = ['hook', 'context', 'explanation', 'takeaway', 'cta'].map((role, i) => ({
    ...source.scenes[0], id: `p${i + 1}`, role,
    narration: `Scene ${i + 1} content.`, claimIds: [], delivery: undefined,
  }));
  const version = addVersion(db, item.id,
    { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 } },
    { createdBy: 'test' },
  );
  return { item, version };
}

/** Insert a single approved move with anchor at wordIdx, phrase, start=undefined, end=undefined. */
function insertApprovedMove(db, item, version, { wordIdx, phrase, move = 'step-card' } = {}) {
  const moves = [{
    uid: newId('mv'),
    move,
    moveVersion: 1,
    anchor: { wordIdx, phrase },
    params: { step: 1, total: 3, label: 'Step' },
    place: { zone: 'top', layer: 0 },
    status: 'keep',
    rules: [],
    // no start / end — relies on resolveWordAnchors
  }];
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, version.id, 'approved', 'baseline',
    JSON.stringify(moves), '{}', nowIso(), nowIso(),
  );
  return moves;
}

// ── test 1: phrase matches at wordIdx → normal resolution ──────────────────────

test('resolveWordAnchors: phrase matches at wordIdx → uses that word\'s time', async () => {
  const db = freshDb('reanchor-match');
  ensureMTTable(db);
  const { item, version } = makeVersion(db);

  // Word list: "hazaar" is at idx=1; phrase="hazaar rupaye"
  const spoken = {
    words: [
      { text: 'Pehla', start: 0.1, end: 0.4, idx: 0 },
      { text: 'hazaar', start: 0.5, end: 0.9, idx: 1 },
      { text: 'rupaye', start: 1.0, end: 1.4, idx: 2 },
    ],
  };

  insertApprovedMove(db, item, version, { wordIdx: 1, phrase: 'hazaar rupaye' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reanchor-match-'));
  try {
    const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
    assert.ok(Array.isArray(result.overlays), 'must return overlays array');
    assert.ok(result.overlays.length >= 1, 'must have at least one overlay (phrase found)');
    assert.equal(result.moveQcWarning, null, 'no warning when phrase matches');
    // The overlay start must match "hazaar".start = 0.5
    assert.ok(
      Math.abs(result.overlays[0].start - 0.5) < 0.01,
      `overlay start must be ~0.5 (hazaar), got ${result.overlays[0].start}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── test 2: phrase doesn't match at old idx but found nearby → re-anchor ──────

test('resolveWordAnchors: phrase mismatch at wordIdx but found nearby → re-anchors', async () => {
  const db = freshDb('reanchor-shift');
  ensureMTTable(db);
  const { item, version } = makeVersion(db);

  // Original (render 1): "hazaar" was at idx=2 → anchor.wordIdx=2
  // After trim (render 2): "early" word removed, "hazaar" is now at idx=1
  // But anchor still says wordIdx=2 (which is now "rupaye")
  const spoken = {
    words: [
      { text: 'Pehla', start: 0.1, end: 0.4, idx: 0 },
      { text: 'hazaar', start: 0.5, end: 0.9, idx: 1 },
      { text: 'rupaye', start: 1.0, end: 1.4, idx: 2 },
      { text: 'the', start: 1.5, end: 1.7, idx: 3 },
    ],
  };

  // anchor.wordIdx=2 ("rupaye"), but phrase="hazaar rupaye" starts with "hazaar"
  // → mismatch, search nearby, find "hazaar" at idx=1 → re-anchor to 1
  insertApprovedMove(db, item, version, { wordIdx: 2, phrase: 'hazaar rupaye' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reanchor-shift-'));
  try {
    const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
    assert.ok(Array.isArray(result.overlays), 'must return overlays array');
    assert.ok(result.overlays.length >= 1, 'must have overlay after re-anchoring');
    assert.equal(result.moveQcWarning, null, 'no warning when re-anchor succeeds');
    // Overlay must land on "hazaar" (start=0.5), NOT "rupaye" (start=1.0)
    assert.ok(
      Math.abs(result.overlays[0].start - 0.5) < 0.01,
      `overlay must re-anchor to hazaar (start=0.5), got ${result.overlays[0].start} — wrong word!`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── test 3: phrase not found anywhere → skip with Hinglish warning ─────────────

test('resolveWordAnchors: phrase first word not found → skip move + Hinglish warning', async () => {
  const db = freshDb('reanchor-skip');
  ensureMTTable(db);
  const { item, version } = makeVersion(db);

  // Word list has no "hazaar" at all
  const spoken = {
    words: [
      { text: 'Pehla', start: 0.1, end: 0.4, idx: 0 },
      { text: 'rupaye', start: 0.5, end: 0.9, idx: 1 },
      { text: 'the', start: 1.0, end: 1.2, idx: 2 },
    ],
  };

  insertApprovedMove(db, item, version, { wordIdx: 1, phrase: 'hazaar rupaye' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reanchor-skip-'));
  try {
    const result = await renderMoveOverlays(db, version.id, dir, null, spoken, {});
    assert.ok(Array.isArray(result.overlays), 'must return overlays array');
    assert.deepEqual(result.overlays, [], 'no overlays when phrase not found');
    // Must warn — Hinglish message
    assert.ok(typeof result.moveQcWarning === 'string' && result.moveQcWarning.length > 0,
      'must have a moveQcWarning when phrase is not found');
    assert.match(result.moveQcWarning, /hazaar/,
      'warning should mention the phrase or word that was not found');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── test 4: trim scenario — render 1 builds timeline, render 2 has shifted words ──

test('trim scenario: move lands on correct word after earlier word is trimmed', async () => {
  const db = freshDb('reanchor-trim');
  ensureMTTable(db);
  const { item, version } = makeVersion(db);

  // RENDER 1 word list (director built timeline from this):
  // idx: 0=Pehla 1=ek 2=hazaar 3=users 4=ne
  // Director anchored count-up at idx=2, phrase="hazaar users"
  //
  // RENDER 2 word list (after "ek" (idx=1) was trimmed out):
  // idx: 0=Pehla 1=hazaar 2=users 3=ne
  // anchor.wordIdx=2 now points to "users" (wrong!), but phrase starts with "hazaar"
  // → re-anchor to idx=1 ("hazaar")
  const spokenAfterTrim = {
    words: [
      { text: 'Pehla', start: 0.1, end: 0.4, idx: 0 },
      { text: 'hazaar', start: 0.5, end: 0.9, idx: 1 },
      { text: 'users', start: 1.0, end: 1.3, idx: 2 },
      { text: 'ne', start: 1.4, end: 1.6, idx: 3 },
    ],
  };

  // Director timeline from render 1: anchor.wordIdx=2 (was "hazaar"), phrase="hazaar users"
  insertApprovedMove(db, item, version, { wordIdx: 2, phrase: 'hazaar users', move: 'count-up' });
  // Fix count-up params to be valid
  const mt = db.get("SELECT * FROM move_timelines WHERE version_id = ?", version.id);
  const moves = JSON.parse(mt.moves_json);
  moves[0].params = { from: 0, to: 1000, label: '' };
  db.run("UPDATE move_timelines SET moves_json = ? WHERE id = ?", JSON.stringify(moves), mt.id);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reanchor-trim-'));
  try {
    const result = await renderMoveOverlays(db, version.id, dir, null, spokenAfterTrim, {});
    assert.ok(Array.isArray(result.overlays), 'must return overlays array');

    // Must NOT land on "users" (wrong word) and must not silently land on wrong word
    if (result.overlays.length > 0) {
      const startTime = result.overlays[0].start;
      // "hazaar" is at 0.5, "users" is at 1.0
      assert.ok(
        Math.abs(startTime - 0.5) < 0.1,
        `effect must land on "hazaar" (t≈0.5), not "users" (t≈1.0). Got start=${startTime}`,
      );
    } else {
      // Skipped with warning is also acceptable
      assert.ok(typeof result.moveQcWarning === 'string', 'must warn if skipped');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
