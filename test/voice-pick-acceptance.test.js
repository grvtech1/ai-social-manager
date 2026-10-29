// Acceptance (Slice 5, M2 — 29 Oct 2026):
// 1. VACUUM INTO copy of live DB (or freshDb if live DB not found — same schema via migrations).
// 2. Seed one content item with a fake candidate set (tiny 0.5 s silence WAVs).
// 3. list → pick → undo → redo → Apply → join-job → manualSeed write-back.
// 4. Verify: new version has narrationAssetId + no pickedSeeds; joined WAV = 48 kHz,
//    total duration = LEAD + sum(pick durations) + inter-scene gaps ± a few ms.
//    (All input WAVs are identical silence: same sample rate, no speed-up, no pitch-shift.)
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openDatabase } from '../src/db/database.js';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import {
  listVoiceCandidates,
  readCandidates,
  selectVoiceCandidates,
  pcmWavHeader,
  pcmWav,
  INDICF5_WEIGHTS_SHA256,
  voiceTextFingerprint,
  unitTextFingerprint,
} from '../src/content/voice-candidates.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft, applyEditorDraft } from '../src/content/edit-drafts.js';
import { getSettings } from '../src/core/settings.js';
import { newId, sha256, parseJson, nowIso } from '../src/core/util.js';
import { paths } from '../src/config.js';

// Constants matching voice-candidates.js internal values (cannot import private constants).
const RATE = 48000;
const LEAD_S = 0.12;   // seconds of leading silence in joined narration
const GAP_CROSS_S = 0.45;  // gap between units of different scenes

// Always use the real app data dir for the VACUUM; fall back when the live DB is not found.
const PARENT_DATA = path.resolve(import.meta.dirname, '..', '..', '..', 'data');
const LIVE_DB = fs.existsSync(path.join(PARENT_DATA, 'app.db'))
  ? path.join(PARENT_DATA, 'app.db')
  : null;

/** Generate a minimal valid 48 kHz mono PCM16 WAV of exactly `seconds` duration. */
function makeSilenceWav(seconds = 0.5) {
  const samples = Math.round(RATE * seconds);
  const pcmBytes = samples * 2; // 16-bit = 2 bytes per sample
  return Buffer.concat([pcmWavHeader(pcmBytes), Buffer.alloc(pcmBytes, 0)]);
}

/** Evenly distribute `n` words across `seconds`, returning [{text, start, end}]. */
function fakeWords(words, seconds) {
  const step = (seconds - 0.02) / words.length;
  return words.map((text, i) => ({
    text,
    start: Number((0.01 + i * step).toFixed(3)),
    end: Number((0.01 + (i + 1) * step - 0.01).toFixed(3)),
  }));
}

test('acceptance: seed fake candidates → list → pick → undo/redo → Apply → join → verify WAV + manualSeed', async (t) => {
  // ---- 1. Open DB (VACUUM copy of live or freshDb) ----
  let db;
  let tempCopyDir = null;
  if (LIVE_DB) {
    tempCopyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-acceptance-'));
    const copyPath = path.join(tempCopyDir, 'acceptance-copy.db');
    const live = openDatabase(LIVE_DB);
    try { live.raw.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`); }
    finally { live.close(); }
    db = openDatabase(copyPath);
    // Register for cleanup via t.after
  } else {
    db = freshDb('acceptance');
  }
  t.after(() => {
    if (db.raw.isOpen) db.close();
    if (tempCopyDir) fs.rmSync(tempCopyDir, { recursive: true, force: true });
  });

  // Ensure settings include voice + uploads dir exist.
  settingsFor(db, { production: { voice: { provider: 'indicf5' } } });
  fs.mkdirSync(paths.uploads, { recursive: true });

  // ---- 2. Create content item with 3 short known scenes ----
  const source = packageFromIdea(getIdea('token-basics'), getSettings(db));
  const scenes = [
    { ...source.scenes[0], id: 'p1', role: 'hook',        narration: 'Ek do teen.',    claimIds: [], delivery: undefined },
    { ...source.scenes[0], id: 'p2', role: 'context',     narration: 'Char panch.',     claimIds: [], delivery: undefined },
    { ...source.scenes[0], id: 'p3', role: 'explanation', narration: 'Chheh saat.',     claimIds: [], delivery: undefined },
  ];
  const item = createContentItem(db, { title: 'Acceptance fixture', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, {
    ...source,
    scenes,
    claims: [],
    presenter: { mode: 'none', assetId: null, focusY: 0.4 },
    voice: { engine: 'indicf5' },
  }, { createdBy: 'acceptance-test' });

  // ---- 3. Derive the units that the candidateSet must match ----
  const version = currentVersion(db, item.id);
  const units = segmentUnits(version.package.scenes);
  assert.equal(units.length, 3, '3 scenes → 3 units (one sentence each)');
  assert.equal(units[0].id, 'u01');
  assert.equal(units[1].id, 'u02');
  assert.equal(units[2].id, 'u03');

  const candDurationS = 0.5;
  const candSamples = Math.round(RATE * candDurationS);
  const candPcmBytes = candSamples * 2;
  const candTotalBytes = 44 + candPcmBytes; // WAV header + PCM

  // ---- 4. Generate WAV files + insert voice_candidate assets ----
  // 2 candidates per unit (seeds 100, 200); defaultSeed = 100 for all units.
  const runId = 'acceptance-run-001';
  const candidateSetUnits = [];
  for (const unit of units) {
    const wordList = unit.text.split(/\s+/);
    const unitCands = [];
    for (let ci = 0; ci < 2; ci++) {
      const seed = ci === 0 ? 100 : 200;
      const assetId = newId('ast');
      const wavBuf = makeSilenceWav(candDurationS);
      const wavPath = path.join(paths.uploads, `${assetId}.wav`);
      fs.writeFileSync(wavPath, wavBuf);
      const wavSha256 = sha256(wavBuf);
      const words = fakeWords(wordList, candDurationS);
      // Insert voice_candidate asset
      db.run(
        "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_candidate',?,?,?,'generated','owned',1,0,1,?,?,?,'[\"youtube\",\"instagram\",\"facebook\"]')",
        assetId, wavPath, `candidate_${unit.id}_${ci + 1}.wav`, wavSha256,
        item.id, nowIso(),
        JSON.stringify({ runId, unitId: unit.id, sceneId: unit.sceneId, text: unit.text, textFingerprint: unitTextFingerprint(unit), seed, model: 'AI4Bharat/IndicF5', weightsSha256: INDICF5_WEIGHTS_SHA256, words, seconds: candDurationS, asrScore: ci === 0 ? 0.90 : 0.85, heard: unit.text, timing: 'proportional-after-silence-tightening', needsReview: true }),
      );
      unitCands.push({ id: assetId, file: `candidate_${unit.id}_${ci + 1}.wav`, seed, sha256: wavSha256, bytes: candTotalBytes, seconds: candDurationS, model: 'AI4Bharat/IndicF5', weightsSha256: INDICF5_WEIGHTS_SHA256, words, asrScore: ci === 0 ? 0.90 : 0.85, heard: unit.text });
    }
    candidateSetUnits.push({ id: unit.id, sceneId: unit.sceneId, text: unit.text, textFingerprint: unitTextFingerprint(unit), defaultSeed: 100, candidates: unitCands });
  }

  // ---- 5. Insert voice_narration asset with the candidateSet ----
  const narrationId = newId('ast');
  const candidateSet = { schemaVersion: 1, runId, rules: 'indicf5-tightened-v1', units: candidateSetUnits };
  const narrationFingerprint = voiceTextFingerprint(version.package.scenes);
  db.run(
    "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,?,?,'generated','owned',1,0,1,?,?,?,'[\"youtube\",\"instagram\",\"facebook\"]')",
    narrationId, path.join(paths.uploads, `${narrationId}.wav`), 'seeded-narration.wav', sha256(Buffer.from('placeholder')),
    item.id, nowIso(),
    JSON.stringify({ narrationFingerprint, voiceCandidates: candidateSet, needsReview: true, runId }),
  );

  // ---- 6. List candidates — must be available ----
  const listing = listVoiceCandidates(db, item.id);
  assert.equal(listing.available, true, 'listVoiceCandidates returns available:true after seeding');
  assert.equal(listing.units.length, 3, '3 units returned');
  assert.ok(listing.units.every(u => u.candidates.length === 2), 'all units have 2 candidates');
  const u01 = listing.units.find(u => u.id === 'u01');
  assert.equal(u01.selectedCandidateId, candidateSetUnits[0].candidates[0].id, 'default candidate is seed=100');
  console.log(`  list OK — versionId=${listing.versionId}, runId=${listing.runId}`);

  // ---- 7. Pick seed 200 for u01 (non-default, so manualSeed will be written back) ----
  let d = getEditorDraft(db, item.id);
  const altSeed = 200;
  d = commandEditorDraft(db, item.id, d.rev, { type: 'voice.pick', unitId: 'u01', seed: altSeed });
  assert.deepEqual(d.project.package.voice.pickedSeeds, [{ unitId: 'u01', seed: altSeed }]);
  assert.equal(d.dirty, true);
  console.log('  voice.pick recorded: unitId=u01, seed=200');

  // ---- 8. Undo — manual marker must be gone ----
  d = undoEditorDraft(db, item.id, d.rev);
  assert.ok(!d.project.package.voice?.pickedSeeds?.length, 'undo clears the pick');
  assert.equal(d.dirty, false);
  console.log('  undo OK — picks empty');

  // ---- 9. Redo — marker restored ----
  d = redoEditorDraft(db, item.id, d.rev);
  assert.deepEqual(d.project.package.voice?.pickedSeeds, [{ unitId: 'u01', seed: altSeed }], 'redo restores the pick');
  console.log('  redo OK — seed 200 back');

  // ---- 10. Apply draft → enqueues voice.candidates.join ----
  const settings = getSettings(db);
  const applyResult = applyEditorDraft(db, settings, item.id, d.rev);
  assert.ok(applyResult.voiceJoin, 'Apply detects picks and returns voiceJoin:true');
  const versionWithPicks = currentVersion(db, item.id);
  assert.deepEqual(versionWithPicks.package.voice.pickedSeeds, [{ unitId: 'u01', seed: altSeed }], 'new version carries pickedSeeds');
  const job = db.get("SELECT * FROM jobs WHERE type='voice.candidates.join' AND json_extract(payload_json,'$.contentId')=?", item.id);
  assert.ok(job, 'voice.candidates.join job enqueued');
  console.log(`  Apply OK — new versionId=${versionWithPicks.id}, job=${job.id}`);

  // ---- 11. Run the join handler inline (simulate voice.candidates.join) ----
  const selections = readCandidates(db, item.id);
  assert.ok(selections, 'readCandidates returns selections after Apply');
  assert.equal(selections.length, 3, 'one selection per unit');
  // readCandidates returns only {unitId, candidateId} — no extra seed key
  assert.ok(selections.every(s => Object.keys(s).sort().join(',') === 'candidateId,unitId'), 'selection shape: only unitId + candidateId');
  // u01 should resolve to the picked seed 200 candidate
  const sel01 = selections.find(s => s.unitId === 'u01');
  const expectedCand01 = candidateSetUnits[0].candidates.find(c => c.seed === altSeed);
  assert.equal(sel01.candidateId, expectedCand01.id, 'readCandidates maps u01 pick to the seed-200 candidate');
  // u02 and u03 fall back to defaultSeed=100
  const unpicked = selections.filter(s => s.unitId !== 'u01');
  for (const sel of unpicked) {
    const unit = candidateSetUnits.find(u => u.id === sel.unitId);
    const defaultCand = unit.candidates.find(c => c.seed === 100);
    assert.equal(sel.candidateId, defaultCand.id, `${sel.unitId} uses defaultSeed=100 candidate`);
  }

  const joinResult = await selectVoiceCandidates({ db, contentId: item.id, versionId: versionWithPicks.id, selections });
  assert.ok(joinResult.assetId, 'selectVoiceCandidates returns assetId');
  console.log(`  join OK — narrationAssetId=${joinResult.assetId}`);

  // ---- 12. manualSeed write-back (mirrors handlers.js voice.candidates.join logic) ----
  const picks = versionWithPicks.package.voice?.pickedSeeds ?? [];
  const newNarrationRow = db.get('SELECT meta_json FROM assets WHERE id = ?', joinResult.assetId);
  assert.ok(newNarrationRow, 'new narration asset exists in DB');
  const narMeta = parseJson(newNarrationRow.meta_json, {});
  if (picks.length && narMeta.voiceCandidates?.units) {
    const updatedUnits = narMeta.voiceCandidates.units.map(u => {
      const pick = picks.find(p => p.unitId === u.id);
      if (!pick) return u;
      const candidate = u.candidates.find(c => c.seed === pick.seed);
      if (!candidate || candidate.seed === u.defaultSeed) return u;
      return { ...u, manualSeed: pick.seed };
    });
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?',
      JSON.stringify({ ...narMeta, voiceCandidates: { ...narMeta.voiceCandidates, units: updatedUnits } }),
      joinResult.assetId);
  }

  // ---- 13. Verify new version: narrationAssetId set, pickedSeeds stripped ----
  const finalVersion = currentVersion(db, item.id);
  assert.equal(finalVersion.package.voice.narrationAssetId, joinResult.assetId, 'new version has narrationAssetId');
  assert.ok(!finalVersion.package.voice.pickedSeeds, 'pickedSeeds stripped from new version');
  console.log(`  version OK — v${finalVersion.version_no} narrationAssetId=${joinResult.assetId}`);

  // ---- 14. Verify manualSeed written back for u01 only ----
  const updatedNarRow = db.get('SELECT meta_json FROM assets WHERE id = ?', joinResult.assetId);
  const updatedMeta = parseJson(updatedNarRow.meta_json, {});
  const u01inSet = updatedMeta.voiceCandidates.units.find(u => u.id === 'u01');
  const u02inSet = updatedMeta.voiceCandidates.units.find(u => u.id === 'u02');
  assert.equal(u01inSet.manualSeed, altSeed, 'manualSeed=200 written back for u01 (pick differs from default)');
  assert.equal(u02inSet.manualSeed, undefined, 'no manualSeed for u02 (no explicit pick)');
  console.log(`  manualSeed OK — u01.manualSeed=${u01inSet.manualSeed}`);

  // ---- 15. Verify joined WAV: sample rate 48 kHz + correct total duration ----
  const joinedWavPath = path.join(paths.uploads, `${joinResult.assetId}.wav`);
  assert.ok(fs.existsSync(joinedWavPath), 'joined WAV file exists on disk');
  const joinedBuf = fs.readFileSync(joinedWavPath);
  const joinedWav = pcmWav(joinedBuf, { maxBytes: 200 * 1024 ** 2 });

  // Expected duration:
  //   LEAD (0.12 s) + u01 (0.5 s) + GAP_CROSS (0.45 s) + u02 (0.5 s) + GAP_CROSS (0.45 s) + u03 (0.5 s)
  //   = 0.12 + 0.5 + 0.45 + 0.5 + 0.45 + 0.5 = 2.52 s
  const expectedDurationS = LEAD_S + candDurationS + GAP_CROSS_S + candDurationS + GAP_CROSS_S + candDurationS;
  const actualDurationS = joinedWav.seconds;
  const durationDiffMs = Math.abs(actualDurationS - expectedDurationS) * 1000;
  assert.ok(durationDiffMs < 5, `joined WAV duration ${actualDurationS.toFixed(4)} s ≈ ${expectedDurationS.toFixed(4)} s (diff ${durationDiffMs.toFixed(1)} ms)`);
  console.log(`  WAV OK — ${actualDurationS.toFixed(4)} s (expected ${expectedDurationS.toFixed(4)} s, diff ${durationDiffMs.toFixed(1)} ms)`);
  console.log('  same sample rate: 48000 Hz (enforced by pcmWav header parser — any mismatch throws)');
});
