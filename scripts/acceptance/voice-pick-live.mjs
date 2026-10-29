// Live-DB acceptance check for M2 Slice 5 (voice audition picker).
// Run by hand only — never from the automated test suite:
//   node scripts/acceptance/voice-pick-live.mjs
//
// Reads the live data/app.db via VACUUM INTO a throw-away copy.
// Never opens, modifies, or locks the live DB after the VACUUM.
// All WAV files and DB writes go into a temp dir that is deleted in finally.
//
// Exits 0 on pass, 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIVE_DB = path.join(root, 'data', 'app.db');

if (!fs.existsSync(LIVE_DB)) {
  console.error(`Live DB not found at ${LIVE_DB}`);
  console.error('Start the app at least once so data/app.db is created, then re-run.');
  process.exit(1);
}

// Temp dir for the VACUUM copy + uploads — deleted in finally regardless of outcome.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-live-accept-'));
// Must be set before any app module is imported so paths.data/uploads resolve here.
process.env.ASM_DATA_DIR = tempDir;

// Dynamic imports so the env var is visible when module-level code runs.
const mod = (p) => import(pathToFileURL(path.join(root, p)).href);
const { openDatabase }          = await mod('src/db/database.js');
const { paths, ensureDataDirs } = await mod('src/config.js');
const { createContentItem, addVersion, currentVersion } = await mod('src/content/store.js');
const { packageFromIdea }       = await mod('src/scripting/template.js');
const { getIdea }               = await mod('src/research/ideas.js');
const {
  listVoiceCandidates, readCandidates, selectVoiceCandidates,
  pcmWavHeader, pcmWav,
  INDICF5_WEIGHTS_SHA256, voiceTextFingerprint, unitTextFingerprint,
} = await mod('src/content/voice-candidates.js');
const { segmentUnits }          = await mod('src/voice/segment-units.js');
const {
  commandEditorDraft, getEditorDraft, undoEditorDraft, redoEditorDraft, applyEditorDraft,
} = await mod('src/content/edit-drafts.js');
const { getSettings, updateSettings } = await mod('src/core/settings.js');
const { newId, sha256, parseJson, nowIso } = await mod('src/core/util.js');

// Internal constants mirroring voice-candidates.js.
const RATE       = 48000;
const LEAD_S     = 0.12;
const GAP_CROSS_S = 0.45;

function makeSineWav(seconds = 0.5, hz = 440) {
  const samples  = Math.round(RATE * seconds);
  const pcmBytes = samples * 2;
  const pcm      = Buffer.allocUnsafe(pcmBytes);
  for (let i = 0; i < samples; i++) {
    pcm.writeInt16LE(Math.round(32767 * Math.sin(2 * Math.PI * hz * i / RATE)), i * 2);
  }
  return Buffer.concat([pcmWavHeader(pcmBytes), pcm]);
}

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

function fakeWords(words, seconds) {
  const step = (seconds - 0.02) / words.length;
  return words.map((text, i) => ({
    text,
    start: Number((0.01 + i * step).toFixed(3)),
    end:   Number((0.01 + (i + 1) * step - 0.01).toFixed(3)),
  }));
}

function check(cond, label) {
  if (!cond) throw new Error(`FAIL: ${label}`);
  console.log(`  ✓ ${label}`);
}

let db = null;
try {
  // ---- VACUUM copy (read-only on source after this point) ----
  const copyPath = path.join(tempDir, 'live-copy.db');
  {
    const live = openDatabase(LIVE_DB);
    try { live.raw.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`); }
    finally { live.close(); }
  }
  console.log(`Opened VACUUM copy of ${LIVE_DB}`);

  db = openDatabase(copyPath);
  ensureDataDirs(); // creates paths.uploads inside tempDir

  // Ensure the copy has voice settings (UPSERT is safe).
  updateSettings(db, { production: { voice: { provider: 'indicf5' } } }, 'live-acceptance');

  // Find a real content item from the live data — any one with a current version.
  let contentId = null;
  const candidates = db.all("SELECT id FROM content_items WHERE state NOT IN ('cancelled') ORDER BY created_at DESC LIMIT 20");
  for (const row of candidates) {
    const v = currentVersion(db, row.id);
    if (v) { contentId = row.id; break; }
  }
  if (!contentId) {
    // No usable item; insert a minimal synthetic one so the acceptance still runs.
    console.log('No suitable content item found in live DB — inserting synthetic item.');
    const source = packageFromIdea(getIdea('token-basics'), getSettings(db));
    const scenes = [
      { ...source.scenes[0], id: 'p1', role: 'hook',        narration: 'Ek do teen.',   claimIds: [], delivery: undefined },
      { ...source.scenes[0], id: 'p2', role: 'context',     narration: 'Char panch.',    claimIds: [], delivery: undefined },
      { ...source.scenes[0], id: 'p3', role: 'explanation', narration: 'Chheh saat.',    claimIds: [], delivery: undefined },
    ];
    const item = createContentItem(db, { title: 'Live acceptance fixture', series: 'ai-in-30', pillar: 'tutorial' });
    addVersion(db, item.id, { ...source, scenes, claims: [], presenter: { mode: 'none', assetId: null, focusY: 0.4 }, voice: { engine: 'indicf5' } }, { createdBy: 'live-acceptance' });
    contentId = item.id;
  } else {
    console.log(`Using real content item ${contentId}`);
    // Ensure the version has a voice engine set (may not be set on old items).
    const ver = currentVersion(db, contentId);
    if (!ver.package.voice?.engine) {
      addVersion(db, contentId, { ...ver.package, voice: { engine: 'indicf5' } }, { createdBy: 'live-acceptance' });
    }
  }

  // ---- Derive units from the current version ----
  const version = currentVersion(db, contentId);
  const allUnits = segmentUnits(version.package.scenes);
  // Cap at 3 units for speed; the join logic is the same for any count.
  const units = allUnits.slice(0, 3);
  check(units.length >= 1, `at least 1 unit (got ${units.length})`);
  console.log(`  Using ${units.length} of ${allUnits.length} units from "${version.package.topic?.title ?? contentId}"`);

  // ---- Generate 440 Hz sine WAVs + insert assets ----
  const candDurationS  = 0.5;
  const candSamples    = Math.round(RATE * candDurationS);
  const candPcmBytes   = candSamples * 2;
  const candTotalBytes = 44 + candPcmBytes;
  const runId = 'live-acceptance-run';

  const sineWavBuf  = makeSineWav(candDurationS);
  const sineWavSha  = sha256(sineWavBuf);
  const sinePcm     = pcmWav(sineWavBuf).pcm;
  const inputZCR    = countZeroCrossings(sinePcm);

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
        contentId, nowIso(),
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

  // Insert voice_narration asset holding the candidateSet.
  const narrationId = newId('ast');
  const candidateSet = { schemaVersion: 1, runId, rules: 'indicf5-tightened-v1', units: candidateSetUnits };
  db.run(
    "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,?,?,'generated','owned',1,0,1,?,?,?,'[\"youtube\",\"instagram\",\"facebook\"]')",
    narrationId, path.join(paths.uploads, `${narrationId}.wav`), 'seeded-narration.wav', sha256(Buffer.from('placeholder')),
    contentId, nowIso(),
    JSON.stringify({ narrationFingerprint: voiceTextFingerprint(version.package.scenes), voiceCandidates: candidateSet, needsReview: true, runId }),
  );

  // ---- Acceptance flow ----
  const listing = listVoiceCandidates(db, contentId);
  check(listing.available === true, 'listVoiceCandidates returns available:true');
  console.log(`  versionId=${listing.versionId}, runId=${listing.runId}, units=${listing.units.length}`);

  const altSeed = 200;
  const firstUnitId = units[0].id;
  let d = getEditorDraft(db, contentId);
  d = commandEditorDraft(db, contentId, d.rev, { type: 'voice.pick', unitId: firstUnitId, seed: altSeed });
  check(d.dirty === true, 'draft dirty after pick');

  d = undoEditorDraft(db, contentId, d.rev);
  check(!d.project.package.voice?.pickedSeeds?.length, 'undo clears pick');
  d = redoEditorDraft(db, contentId, d.rev);
  check(d.project.package.voice?.pickedSeeds?.[0]?.seed === altSeed, 'redo restores pick');

  const applyResult = applyEditorDraft(db, getSettings(db), contentId, d.rev);
  check(applyResult.voiceJoin === true, 'Apply → voiceJoin:true');
  const versionWithPicks = currentVersion(db, contentId);
  check(!!db.get("SELECT id FROM jobs WHERE type='voice.candidates.join' AND json_extract(payload_json,'$.contentId')=?", contentId), 'voice.candidates.join enqueued');
  console.log(`  new version=${versionWithPicks.id}`);

  const selections = readCandidates(db, contentId);
  check(!!selections && selections.length === units.length, `readCandidates returns ${units.length} selections`);

  const joinResult = await selectVoiceCandidates({ db, contentId, versionId: versionWithPicks.id, selections });
  check(!!joinResult.assetId, `selectVoiceCandidates → assetId=${joinResult.assetId}`);
  console.log(`  narrationAssetId=${joinResult.assetId}`);

  // manualSeed write-back.
  const picks = versionWithPicks.package.voice?.pickedSeeds ?? [];
  const narRow = db.get('SELECT meta_json FROM assets WHERE id=?', joinResult.assetId);
  const narMeta = parseJson(narRow.meta_json, {});
  if (picks.length && narMeta.voiceCandidates?.units) {
    const updated = narMeta.voiceCandidates.units.map(u => {
      const pick = picks.find(p => p.unitId === u.id);
      if (!pick) return u;
      const cand = u.candidates.find(c => c.seed === pick.seed);
      if (!cand || cand.seed === u.defaultSeed) return u;
      return { ...u, manualSeed: pick.seed };
    });
    db.run('UPDATE assets SET meta_json=? WHERE id=?',
      JSON.stringify({ ...narMeta, voiceCandidates: { ...narMeta.voiceCandidates, units: updated } }),
      joinResult.assetId);
  }

  const finalVersion = currentVersion(db, contentId);
  check(finalVersion.package.voice.narrationAssetId === joinResult.assetId, 'new version has narrationAssetId');
  check(!finalVersion.package.voice.pickedSeeds, 'pickedSeeds stripped');
  console.log(`  final version v${finalVersion.version_no}`);

  const updMeta = parseJson(db.get('SELECT meta_json FROM assets WHERE id=?', joinResult.assetId).meta_json, {});
  const u01updated = updMeta.voiceCandidates.units.find(u => u.id === firstUnitId);
  check(u01updated.manualSeed === altSeed, `manualSeed=${altSeed} on ${firstUnitId}`);

  // WAV integrity.
  const joinedWav = pcmWav(fs.readFileSync(path.join(paths.uploads, `${joinResult.assetId}.wav`)), { maxBytes: 200 * 1024 ** 2 });
  // Duration = LEAD + (n units × candDurationS) + (n-1 cross-scene gaps)
  const expectedS = LEAD_S + units.length * candDurationS + (units.length - 1) * GAP_CROSS_S;
  const diffMs = Math.abs(joinedWav.seconds - expectedS) * 1000;
  check(diffMs < 5, `duration ${joinedWav.seconds.toFixed(4)} s ≈ ${expectedS.toFixed(4)} s (diff ${diffMs.toFixed(1)} ms)`);

  const leadSamples  = Math.round(LEAD_S * RATE);
  const u01Segment   = joinedWav.pcm.subarray(leadSamples * 2, leadSamples * 2 + candPcmBytes);
  const joinedZCR    = countZeroCrossings(u01Segment);
  check(joinedZCR === inputZCR, `zero-crossing count ${joinedZCR} === ${inputZCR} (no resampling/pitch-shift)`);
  console.log(`  ZCR=${joinedZCR} (440 Hz confirmed)`);

  console.log('\nPASS');
  process.exit(0);
} catch (err) {
  console.error('\nFAIL:', err.message ?? err);
  process.exit(1);
} finally {
  if (db?.raw?.isOpen) db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
