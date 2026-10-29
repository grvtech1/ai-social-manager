// Acceptance: use the live DB (VACUUM INTO a throw-away copy) to:
//   1. List candidates per unit for a real voice run
//   2. Pick a candidate (voice.pick draft command)
//   3. Undo and confirm the stored manual marker is gone
//   4. Redo and confirm the marker is back
// Skipped automatically when the live DB has no voice_candidate assets (CI / fresh installs).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openDatabase } from '../src/db/database.js';
import { listVoiceCandidates, readCandidates } from '../src/content/voice-candidates.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft, applyEditorDraft } from '../src/content/edit-drafts.js';
import { getSettings } from '../src/core/settings.js';

// Always use the real app data dir, not the test temp dir that env.mjs installs.
// Worktrees share the parent repo's data folder; fall back to the temp dir when running
// outside the usual layout (CI / machines where the live app hasn't been started yet).
const PARENT_DATA = path.resolve(import.meta.dirname, '..', '..', '..', 'data');
const LIVE_DB = fs.existsSync(path.join(PARENT_DATA, 'app.db'))
  ? path.join(PARENT_DATA, 'app.db')
  : path.join(path.resolve(import.meta.dirname, '..', 'data'), 'app.db');

test('acceptance: live DB voice run — list, pick, undo, confirm manual marker', async (t) => {
  if (!fs.existsSync(LIVE_DB)) {
    t.skip('live DB not found');
    return;
  }

  // VACUUM INTO a throw-away copy so we never touch live data.
  const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-acceptance-'));
  const copyPath = path.join(copyDir, 'acceptance-copy.db');
  {
    const live = openDatabase(LIVE_DB);
    try { live.raw.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`); }
    finally { live.close(); }
  }

  const db = openDatabase(copyPath);
  try {
    // Find a content item that has voice_candidate assets.
    const candidateAsset = db.get("SELECT content_id FROM assets WHERE kind='voice_candidate' LIMIT 1");
    if (!candidateAsset) {
      t.skip('no voice_candidate assets in live DB — skipping acceptance');
      return;
    }
    const contentId = candidateAsset.content_id;

    // 1. List candidates per unit.
    const listing = listVoiceCandidates(db, contentId);
    if (!listing.available) {
      t.skip(`voice candidates not available for ${contentId}: ${listing.reason}`);
      return;
    }
    assert.ok(listing.units.length > 0, 'at least one unit');
    assert.ok(listing.units.every(u => u.candidates.length >= 1 && u.candidates.length <= 3), 'candidates per unit in range');

    // Pick a unit whose default can be changed (at least 2 candidates).
    const unit = listing.units.find(u => u.candidates.length >= 2);
    if (!unit) {
      t.skip('no unit with multiple candidates — cannot demonstrate a different pick');
      return;
    }
    const defaultCandidate = unit.candidates.find(c => c.id === unit.selectedCandidateId);
    const altCandidate = unit.candidates.find(c => c.id !== unit.selectedCandidateId);
    assert.ok(altCandidate, 'an alternative candidate exists');

    // 2. Voice.pick draft command.
    let d = getEditorDraft(db, contentId);
    d = commandEditorDraft(db, contentId, d.rev, { type: 'voice.pick', unitId: unit.id, seed: altCandidate.seed });
    const picks = d.project.package.voice?.pickedSeeds ?? [];
    assert.deepEqual(picks, [{ unitId: unit.id, seed: altCandidate.seed }], 'manual pick stored in draft');
    assert.equal(d.dirty, true);

    // 3. Undo — marker must be gone.
    d = undoEditorDraft(db, contentId, d.rev);
    assert.ok(!d.project.package.voice?.pickedSeeds?.length, 'manual marker removed after undo');
    assert.equal(d.dirty, false);

    // 4. Redo — marker restored.
    d = redoEditorDraft(db, contentId, d.rev);
    const picksAfterRedo = d.project.package.voice?.pickedSeeds ?? [];
    assert.deepEqual(picksAfterRedo, [{ unitId: unit.id, seed: altCandidate.seed }], 'manual marker restored after redo');

    // readCandidates should resolve the pick to the alternative candidateId.
    const selections = readCandidates(db, contentId);
    if (selections) {
      const sel = selections.find(s => s.unitId === unit.id);
      assert.ok(sel, 'readCandidates covers the picked unit');
      assert.equal(sel.seed, altCandidate.seed, 'readCandidates honours the picked seed');
      assert.equal(sel.candidateId, altCandidate.id, 'readCandidates maps seed → candidateId');
    }

    // Apply enqueues voice.candidates.join.
    const settings = getSettings(db);
    applyEditorDraft(db, settings, contentId, d.rev);
    const job = db.get("SELECT * FROM jobs WHERE type='voice.candidates.join' AND json_extract(payload_json,'$.contentId')=?", contentId);
    assert.ok(job, 'voice.candidates.join enqueued after Apply');

  } finally {
    db.close();
    fs.rmSync(copyDir, { recursive: true, force: true });
  }
});
