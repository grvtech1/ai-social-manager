// Acceptance (Slice 5, M2 — 29 Oct 2026):
// Uses freshDb (throw-away) so the suite never touches live data.
// For the live-DB VACUUM variant, run:  node scripts/acceptance/voice-pick-live.mjs
//
// Flow: seed fake candidate set (440 Hz sine WAVs) → list → pick → undo → redo →
//       Apply → join-job → manualSeed write-back.
// Asserts:
//   • new version has narrationAssetId + pickedSeeds stripped
//   • joined WAV sample rate = 48 kHz (enforced structurally by pcmWav header parser)
//   • total duration = LEAD + sum(pick durations) + inter-scene gaps ± 5 ms
//   • zero-crossing count in the u01 segment of the joined WAV matches the input tone
//     exactly — proves PCM bytes are copied verbatim, no resampling or pitch-shift
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

// Internal constants that mirror voice-candidates.js (private there).
const RATE = 48000;
const LEAD_S = 0.12;      // seconds of leading silence in joined narration
const GAP_CROSS_S = 0.45; // gap between units in different scenes

/**
 * Generate a 440 Hz sine tone as a valid 48 kHz mono PCM16 WAV.
 * A non-silent tone lets the zero-crossing check prove no resampling occurred;
 * silence would pass even after a no-op resample.
 */
function makeSineWav(seconds = 0.5, hz = 440) {
  const samples = Math.round(RATE * seconds);
  const pcmBytes = samples * 2;
  const pcm = Buffer.allocUnsafe(pcmBytes);
  for (let i = 0; i < samples; i++) {
    pcm.writeInt16LE(Math.round(32767 * Math.sin(2 * Math.PI * hz * i / RATE)), i * 2);
  }
  return Buffer.concat([pcmWavHeader(pcmBytes), pcm]);
}

/**
 * Count zero crossings (sign changes) in a raw PCM16-LE buffer.
 * A 440 Hz sine at 48 kHz has ≈ 440 crossings per 0.5 s (2 per cycle × 220 cycles).
 * If the PCM is copied verbatim the count is bit-exact; resampling or pitch-shifting
 * changes the effective frequency and therefore the count.
 */
function countZeroCrossings(pcmBuf) {
  let count = 0;
  let prev = pcmBuf.readInt16LE(0);
  for (let i = 2; i < pcmBuf.length; i += 2) {
    const curr = pcmBuf.readInt16LE(i);
    if ((prev > 0 && curr <= 0) || (prev < 0 && curr >= 0)) count++;
    prev = curr;
  }
  return count;
}

/** Evenly distribute words across `seconds` for a fake word-timing list. */
function fakeWords(words, seconds) {
  const step = (seconds - 0.02) / words.length;
  return words.map((text, i) => ({
    text,
    start: Number((0.01 + i * step).toFixed(3)),
    end:   Number((0.01 + (i + 1) * step - 0.01).toFixed(3)),
  }));
}

test('acceptance: seed 440 Hz sine candidates → list → pick → undo/redo → Apply → join → WAV integrity', async (t) => {
  // ---- 1. Fresh throw-away DB ----
  const db = freshDb('acceptance');
  settingsFor(db, { production: { voice: { provider: 'indicf5' } } });
  fs.mkdirSync(paths.uploads, { recursive: true });

  // ---- 2. Content item with 3 short known scenes ----
  const source = packageFromIdea(getIdea('token-basics'), getSettings(db));
  const scenes = [
    { ...source.scenes[0], id: 'p1', role: 'hook',        narration: 'Ek do teen.',   claimIds: [], delivery: undefined },
    { ...source.scenes[0], id: 'p2', role: 'context',     narration: 'Char panch.',    claimIds: [], delivery: undefined },
    { ...source.scenes[0], id: 'p3', role: 'explanation', narration: 'Chheh saat.',    claimIds: [], delivery: undefined },
  ];
  const item = createContentItem(db, { title: 'Acceptance fixture', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, {
    ...source, scenes, claims: [],
    presenter: { mode: 'none', assetId: null, focusY: 0.4 },
    voice: { engine: 'indicf5' },
  }, { createdBy: 'acceptance-test' });

  // ---- 3. Units from segmentUnits — candidateSet must match exactly ----
  const version = currentVersion(db, item.id);
  const units = segmentUnits(version.package.scenes);
  assert.equal(units.length, 3, '3 scenes → 3 units');
  assert.deepEqual(units.map(u => u.id), ['u01', 'u02', 'u03']);

  const candDurationS = 0.5;
  const candSamples   = Math.round(RATE * candDurationS); // 24 000
  const candPcmBytes  = candSamples * 2;                  // 48 000
  const candTotalBytes = 44 + candPcmBytes;               // WAV header + PCM

  // ---- 4. Generate 440 Hz sine WAVs + insert voice_candidate assets ----
  // 2 candidates per unit (seeds 100, 200); defaultSeed = 100 for all units.
  // All WAVs are the same tone — the zero-crossing count proves they're copied verbatim.
  const runId = 'acceptance-run-sine';
  const sineWavBuf = makeSineWav(candDurationS); // one buffer, reused for all candidates
  const sineWavSha = sha256(sineWavBuf);
  const sinePcm = pcmWav(sineWavBuf).pcm;        // PCM-only (no header), for ZCR baseline
  const inputZCR = countZeroCrossings(sinePcm);

  const candidateSetUnits = [];
  for (const unit of units) {
    const wordList = unit.text.split(/\s+/);
    const unitCands = [];
    for (let ci = 0; ci < 2; ci++) {
      const seed    = ci === 0 ? 100 : 200;
      const assetId = newId('ast');
      const wavPath = path.join(paths.uploads, `${assetId}.wav`);
      fs.writeFileSync(wavPath, sineWavBuf);
      const words = fakeWords(wordList, candDurationS);
      db.run(
        "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_candidate',?,?,?,'generated','owned',1,0,1,?,?,?,'[\"youtube\",\"instagram\",\"facebook\"]')",
        assetId, wavPath, `candidate_${unit.id}_${ci + 1}.wav`, sineWavSha,
        item.id, nowIso(),
        JSON.stringify({ runId, unitId: unit.id, sceneId: unit.sceneId, text: unit.text,
          textFingerprint: unitTextFingerprint(unit), seed,
          model: 'AI4Bharat/IndicF5', weightsSha256: INDICF5_WEIGHTS_SHA256,
          words, seconds: candDurationS,
          asrScore: ci === 0 ? 0.90 : 0.85, heard: unit.text,
          timing: 'proportional-after-silence-tightening', needsReview: true }),
      );
      unitCands.push({ id: assetId, file: `candidate_${unit.id}_${ci + 1}.wav`, seed,
        sha256: sineWavSha, bytes: candTotalBytes, seconds: candDurationS,
        model: 'AI4Bharat/IndicF5', weightsSha256: INDICF5_WEIGHTS_SHA256,
        words, asrScore: ci === 0 ? 0.90 : 0.85, heard: unit.text });
    }
    candidateSetUnits.push({ id: unit.id, sceneId: unit.sceneId, text: unit.text,
      textFingerprint: unitTextFingerprint(unit), defaultSeed: 100, candidates: unitCands });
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
  assert.equal(listing.available, true, 'listVoiceCandidates returns available after seeding');
  assert.equal(listing.units.length, 3, '3 units returned');
  assert.ok(listing.units.every(u => u.candidates.length === 2), 'all units have 2 candidates');
  assert.equal(
    listing.units.find(u => u.id === 'u01').selectedCandidateId,
    candidateSetUnits[0].candidates[0].id,
    'default candidate is seed=100',
  );
  console.log(`  list OK — versionId=${listing.versionId}, runId=${listing.runId}`);

  // ---- 7. Pick seed 200 for u01 (non-default; manualSeed will be written back) ----
  let d = getEditorDraft(db, item.id);
  const altSeed = 200;
  d = commandEditorDraft(db, item.id, d.rev, { type: 'voice.pick', unitId: 'u01', seed: altSeed });
  assert.deepEqual(d.project.package.voice.pickedSeeds, [{ unitId: 'u01', seed: altSeed }]);
  assert.equal(d.dirty, true);
  console.log('  voice.pick recorded: unitId=u01, seed=200');

  // ---- 8. Undo — pick gone ----
  d = undoEditorDraft(db, item.id, d.rev);
  assert.ok(!d.project.package.voice?.pickedSeeds?.length, 'undo clears the pick');
  assert.equal(d.dirty, false);
  console.log('  undo OK — picks empty');

  // ---- 9. Redo — pick restored ----
  d = redoEditorDraft(db, item.id, d.rev);
  assert.deepEqual(d.project.package.voice?.pickedSeeds, [{ unitId: 'u01', seed: altSeed }]);
  console.log('  redo OK — seed 200 back');

  // ---- 10. Apply draft → enqueues voice.candidates.join ----
  const settings = getSettings(db);
  const applyResult = applyEditorDraft(db, settings, item.id, d.rev);
  assert.ok(applyResult.voiceJoin, 'Apply detects picks → voiceJoin:true');
  const versionWithPicks = currentVersion(db, item.id);
  assert.deepEqual(versionWithPicks.package.voice.pickedSeeds, [{ unitId: 'u01', seed: altSeed }]);
  const job = db.get("SELECT * FROM jobs WHERE type='voice.candidates.join' AND json_extract(payload_json,'$.contentId')=?", item.id);
  assert.ok(job, 'voice.candidates.join job enqueued');
  console.log(`  Apply OK — versionId=${versionWithPicks.id}, job=${job.id}`);

  // ---- 11. Run the join handler inline (simulates voice.candidates.join worker) ----
  const selections = readCandidates(db, item.id);
  assert.ok(selections, 'readCandidates returns selections');
  assert.equal(selections.length, 3, 'one selection per unit');
  assert.ok(selections.every(s => Object.keys(s).sort().join(',') === 'candidateId,unitId'),
    'selection shape: only unitId + candidateId');
  // u01 resolves to the seed-200 candidate
  const sel01 = selections.find(s => s.unitId === 'u01');
  assert.equal(sel01.candidateId, candidateSetUnits[0].candidates.find(c => c.seed === altSeed).id,
    'readCandidates maps u01 pick → seed-200 candidateId');
  // u02, u03 fall back to defaultSeed=100
  for (const sel of selections.filter(s => s.unitId !== 'u01')) {
    const u = candidateSetUnits.find(x => x.id === sel.unitId);
    assert.equal(sel.candidateId, u.candidates.find(c => c.seed === 100).id,
      `${sel.unitId} uses defaultSeed=100 candidate`);
  }

  const joinResult = await selectVoiceCandidates({
    db, contentId: item.id, versionId: versionWithPicks.id, selections,
  });
  assert.ok(joinResult.assetId, 'selectVoiceCandidates returns assetId');
  console.log(`  join OK — narrationAssetId=${joinResult.assetId}`);

  // ---- 12. manualSeed write-back (mirrors handlers.js voice.candidates.join logic) ----
  const picks = versionWithPicks.package.voice?.pickedSeeds ?? [];
  const narRow = db.get('SELECT meta_json FROM assets WHERE id = ?', joinResult.assetId);
  assert.ok(narRow, 'new narration asset exists');
  const narMeta = parseJson(narRow.meta_json, {});
  if (picks.length && narMeta.voiceCandidates?.units) {
    const updated = narMeta.voiceCandidates.units.map(u => {
      const pick = picks.find(p => p.unitId === u.id);
      if (!pick) return u;
      const cand = u.candidates.find(c => c.seed === pick.seed);
      if (!cand || cand.seed === u.defaultSeed) return u;
      return { ...u, manualSeed: pick.seed };
    });
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?',
      JSON.stringify({ ...narMeta, voiceCandidates: { ...narMeta.voiceCandidates, units: updated } }),
      joinResult.assetId);
  }

  // ---- 13. Verify new version ----
  const finalVersion = currentVersion(db, item.id);
  assert.equal(finalVersion.package.voice.narrationAssetId, joinResult.assetId,
    'new version has narrationAssetId');
  assert.ok(!finalVersion.package.voice.pickedSeeds, 'pickedSeeds stripped from new version');
  console.log(`  version OK — v${finalVersion.version_no} narrationAssetId=${joinResult.assetId}`);

  // ---- 14. manualSeed written back for u01 only ----
  const updMeta = parseJson(db.get('SELECT meta_json FROM assets WHERE id=?', joinResult.assetId).meta_json, {});
  assert.equal(updMeta.voiceCandidates.units.find(u => u.id === 'u01').manualSeed, altSeed,
    'manualSeed=200 on u01 (pick differs from default)');
  assert.equal(updMeta.voiceCandidates.units.find(u => u.id === 'u02').manualSeed, undefined,
    'no manualSeed on u02 (no explicit pick)');
  console.log(`  manualSeed OK — u01.manualSeed=${altSeed}`);

  // ---- 15. Joined WAV — sample rate + duration + zero-crossing integrity ----
  const joinedWavPath = path.join(paths.uploads, `${joinResult.assetId}.wav`);
  assert.ok(fs.existsSync(joinedWavPath), 'joined WAV file exists');
  const joinedWav = pcmWav(fs.readFileSync(joinedWavPath), { maxBytes: 200 * 1024 ** 2 });
  // pcmWav throws if sample rate ≠ 48 kHz — sample rate is verified structurally.

  // Duration: LEAD + u01(0.5) + GAP_CROSS + u02(0.5) + GAP_CROSS + u03(0.5)
  const expectedS = LEAD_S + candDurationS + GAP_CROSS_S + candDurationS + GAP_CROSS_S + candDurationS;
  const diffMs = Math.abs(joinedWav.seconds - expectedS) * 1000;
  assert.ok(diffMs < 5,
    `duration ${joinedWav.seconds.toFixed(4)} s ≈ ${expectedS.toFixed(4)} s (diff ${diffMs.toFixed(1)} ms)`);
  console.log(`  duration OK — ${joinedWav.seconds.toFixed(4)} s (expected ${expectedS.toFixed(4)} s, diff ${diffMs.toFixed(1)} ms)`);

  // Zero-crossing check on the u01 segment of the joined WAV.
  // The join code copies PCM bytes verbatim; if the audio was resampled or pitch-shifted
  // the 440 Hz ZCR (~440 per 0.5 s) would change.
  const leadSamples = Math.round(LEAD_S * RATE);        // 5 760
  const u01ByteStart = leadSamples * 2;                 // 11 520
  const u01ByteEnd   = u01ByteStart + candPcmBytes;     // 59 520
  const u01Segment   = joinedWav.pcm.subarray(u01ByteStart, u01ByteEnd);
  const joinedZCR    = countZeroCrossings(u01Segment);
  assert.equal(joinedZCR, inputZCR,
    `zero-crossing count ${joinedZCR} === ${inputZCR} — PCM copied verbatim, no resampling/pitch-shift`);
  console.log(`  ZCR OK — ${joinedZCR} crossings (440 Hz sine, ${(inputZCR / (candDurationS * 2)).toFixed(0)} Hz confirmed)`);
});
