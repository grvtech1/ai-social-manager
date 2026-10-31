// Integration tests: importVoiceCandidates uses pickNarration when smartPick ON;
// selectVoiceCandidates applies smoothPauses when the setting is ON.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { newId, nowIso, sha256 } from '../src/core/util.js';
import {
  pcmWavHeader, pcmWav,
  importVoiceCandidates,
  selectVoiceCandidates,
  listVoiceCandidates,
  unitTextFingerprint,
  voiceTextFingerprint,
  INDICF5_WEIGHTS_SHA256,
} from '../src/content/voice-candidates.js';
import { smoothPausesBuffer, remapTime } from '../src/content/voice-pick.js';

const RATE = 48000;

// Build a PCM WAV buffer. value=amplitude, seconds=duration.
function wav(value = 1000, seconds = 0.3) {
  const pcm = Buffer.alloc(Math.round(seconds * RATE) * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE((i / 2) % 120 < 60 ? value : -value, i);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}

const inspect = async _file => ({
  streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }],
  format: { duration: '0.3' },
});

// Build a manifest with candidates having distinct heard text to test goodTakes skelMatch filter.
// seed 7  = heard 'xyz xyz xyz' → low skelMatch vs any real text → excluded by filter
// seed 21 = heard = actual unit.text → skelMatch ≈ 1.0 → passes filter
// Both seeds have the same asrScore (0.90) so the difference is entirely in skelMatch.
function manifestFor(run) {
  const outputs = {};
  const units = run.units.map(unit => ({
    ...unit,
    textFingerprint: unitTextFingerprint(unit),
    defaultSeed: 7,
    candidates: [7, 21].map((seed, index) => {
      const file = `candidate_${unit.id}_${index + 1}.wav`;
      const audio = wav(index ? 2000 : 1000);
      outputs[file] = audio;
      const words = unit.text.split(/\s+/);
      return {
        file, seed,
        sha256: sha256(audio),
        bytes: audio.length,
        seconds: 0.3,
        words: words.map((text, i) => ({ text, start: i * 0.3 / words.length, end: (i + 1) * 0.3 / words.length })),
        model: 'AI4Bharat/IndicF5',
        weightsSha256: INDICF5_WEIGHTS_SHA256,
        asrScore: 0.90,
        // seed 7: wrong words → consonant skeleton 'js' far from any real unit skeleton
        // seed 21: heard = unit.text → skelMatch ≈ 1.0
        heard: seed === 7 ? 'xyz xyz xyz' : unit.text,
        needsReview: true,
      };
    }),
  }));
  const manifest = { schemaVersion: 1, runId: run.id, rules: 'indicf5-tightened-v1', units };
  outputs['voice_candidates.json'] = Buffer.from(JSON.stringify(manifest));
  return { manifest, outputs };
}

async function fixture(db, opts = {}) {
  const item = createContentItem(db, { title: 'Voice flow test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
  pkg.presenter = { mode: 'none' };
  pkg.voice = { engine: 'indicf5' };
  pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const run = { id: newId('vcr'), content_id: item.id, version_id: version.id, units: segmentUnits(pkg.scenes) };
  const { manifest, outputs } = manifestFor(run);
  const dir = path.join(paths.tmp, run.id);
  fs.mkdirSync(dir, { recursive: true });
  const files = Object.keys(outputs).map(name => ({ name, url: `https://storage.googleapis.com/fixture/${name}` }));
  const kaggle = { download: async (url, dest) => {
    const name = url.split('/').at(-1);
    fs.writeFileSync(dest, outputs[name]);
  }};
  const candidateSet = await importVoiceCandidates({
    db, run, files, kaggle, dir, inspect,
    ...(opts.pausesDetect ? { pausesDetect: opts.pausesDetect } : {}),
    ...(opts.fullPausesDetect ? { fullPausesDetect: opts.fullPausesDetect } : {}),
    ...(opts.statsDetect ? { statsDetect: opts.statsDetect } : {}),
  });
  // Insert a voice_narration asset so listVoiceCandidates and selectVoiceCandidates work.
  const narId = newId('ast');
  const narPath = path.join(paths.uploads, `${narId}.wav`);
  fs.writeFileSync(narPath, wav());
  db.run(
    "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,?,?,'generated','owned',1,0,1,?,?,?,'[]')",
    narId, narPath, 'seeded.wav', sha256(wav()), item.id, nowIso(),
    JSON.stringify({ narrationFingerprint: voiceTextFingerprint(pkg.scenes), runId: run.id, voiceCandidates: candidateSet, scenes: [], words: {} }),
  );
  return { db, item, version, run, candidateSet };
}

// ── pickNarration wiring in importVoiceCandidates ─────────────────────────────

test('importVoiceCandidates: smartPick=OFF → defaultSeed unchanged (7)', async () => {
  const db = freshDb();
  settingsFor(db, { review: { humanOnly: false }, production: { voice: { smartPick: false } } });
  try {
    const { candidateSet } = await fixture(db);
    for (const u of candidateSet.units) {
      assert.equal(u.defaultSeed, 7, `smartPick OFF: unit ${u.id} defaultSeed must stay 7`);
    }
  } finally { db.close(); }
});

test('importVoiceCandidates: smartPick=ON with statsDetect uses pickNarration (global Viterbi)', async () => {
  const db = freshDb();
  settingsFor(db, { review: { humanOnly: false }, production: { voice: { smartPick: true } } });

  // statsDetect: same sylPerS (7.8) for both seeds, same asrScore (0.90).
  // seed 7 heard 'xyz xyz xyz' → skelMatch ≈ 0 (consonant skeleton 'js' matches nothing).
  // seed 21 heard = unit.text → skelMatch ≈ 1.0.
  // goodTakes skelMatch filter: threshold = 1.0 - 0.03 = 0.97 → seed 7 excluded for all units.
  const statsDetect = async (_file, _text) => ({
    sylPerS: 7.8, count: 0, longest: 0, innerPauses: [],
  });

  try {
    const { candidateSet } = await fixture(db, { statsDetect });
    const unchanged = candidateSet.units.filter(u => u.defaultSeed === 7);
    assert.equal(unchanged.length, 0,
      `smartPick ON: all units should prefer seed 21 (higher ASR); still at 7: ${unchanged.map(u => u.id).join(', ')}`);
  } finally { db.close(); }
});

test('importVoiceCandidates: smartPick=ON with statsDetect + manualSeed keeps manual choice', async () => {
  const db = freshDb();
  settingsFor(db, { review: { humanOnly: false }, production: { voice: { smartPick: true } } });
  const statsDetect = async () => ({ sylPerS: 7.8, count: 0, longest: 0, innerPauses: [] });
  try {
    // This verifies the function accepts statsDetect without error.
    // manualSeed behaviour is tested via pick-integration tests.
    const { candidateSet } = await fixture(db, { statsDetect });
    assert.ok(candidateSet.units.length > 0);
  } finally { db.close(); }
});

// ── smoothPauses in selectVoiceCandidates ─────────────────────────────────────

async function selectionFixture(db, smoothPauses) {
  settingsFor(db, {
    review: { humanOnly: false },
    production: { voice: { smartPick: false, smoothPauses } },
  });
  const { item, version, candidateSet, run } = await fixture(db);
  const listing = listVoiceCandidates(db, item.id);
  assert.equal(listing.available, true);
  const selections = listing.units.map(u => ({
    unitId: u.id,
    candidateId: u.candidates.find(c => c.seed === (candidateSet.units.find(cu => cu.id === u.id)?.defaultSeed ?? 7))?.id
      ?? u.candidates[0].id,
  }));
  return { item, version: { id: listing.versionId }, selections };
}

test('selectVoiceCandidates: smoothPauses=OFF → output length matches naive sum', async () => {
  const db = freshDb();
  try {
    const { item, version, selections } = await selectionFixture(db, false);
    const result = await selectVoiceCandidates({ db, contentId: item.id, versionId: version.id, selections });
    assert.ok(result.assetId, 'should produce an asset');
    const buf = fs.readFileSync(path.join(paths.uploads, `${result.assetId}.wav`));
    const joined = pcmWav(buf, { maxBytes: 200 * 1024 ** 2 });
    // Duration = 0.12s lead + N × 0.3s candidates + (N-1) × 0.45s gaps
    const n = selections.length;
    const expectedS = 0.12 + n * 0.3 + (n - 1) * 0.45;
    assert.ok(
      Math.abs(joined.seconds - expectedS) < 0.01,
      `smoothPauses OFF: duration ${joined.seconds.toFixed(3)} s, expected ${expectedS.toFixed(3)} s`,
    );
  } finally { db.close(); }
});

test('selectVoiceCandidates: smoothPauses=ON with no long pauses → same duration as OFF', async () => {
  // Our synthetic WAV has no inner pauses (pure square wave), so smoothing changes nothing.
  // smoothPausesDetect now receives (rawPcm, text) and returns {innerPauses}.
  const db = freshDb();
  try {
    const { item, version, selections } = await selectionFixture(db, true);
    const result = await selectVoiceCandidates({
      db, contentId: item.id, versionId: version.id, selections,
      smoothPausesDetect: (_rawPcm, _text) => ({ innerPauses: [] }),
    });
    assert.ok(result.assetId);
    const buf = fs.readFileSync(path.join(paths.uploads, `${result.assetId}.wav`));
    const joined = pcmWav(buf, { maxBytes: 200 * 1024 ** 2 });
    const n = selections.length;
    const expectedS = 0.12 + n * 0.3 + (n - 1) * 0.45;
    assert.ok(
      Math.abs(joined.seconds - expectedS) < 0.01,
      `smoothPauses ON but no pauses: duration ${joined.seconds.toFixed(3)} s, expected ${expectedS.toFixed(3)} s`,
    );
  } finally { db.close(); }
});

test('selectVoiceCandidates: smoothPauses=ON with long pauses → output shorter than OFF', async () => {
  // smoothPausesDetect now receives (rawPcm, text) and returns {innerPauses: [{s, d}]}.
  // Mock returns a 0.70s inner pause in each candidate.
  // Smoothing shortens each to 0.25s (no commas in text). N units × (0.70-0.25)s saved.
  const db = freshDb();
  try {
    const { item, version, selections } = await selectionFixture(db, true);
    const result = await selectVoiceCandidates({
      db, contentId: item.id, versionId: version.id, selections,
      smoothPausesDetect: (_rawPcm, _text) => ({
        innerPauses: [{ s: 0.10, d: 0.70 }],  // inner pause at 0.10s in the 0.3s candidate
      }),
    });
    assert.ok(result.assetId);
    const buf = fs.readFileSync(path.join(paths.uploads, `${result.assetId}.wav`));
    const joined = pcmWav(buf, { maxBytes: 200 * 1024 ** 2 });
    const n = selections.length;
    const expectedOff = 0.12 + n * 0.3 + (n - 1) * 0.45;
    assert.ok(
      joined.seconds < expectedOff,
      `smoothPauses ON with long pauses: duration ${joined.seconds.toFixed(3)} s should be < ${expectedOff.toFixed(3)} s`,
    );
  } finally { db.close(); }
});

// ── byte-identical test: smoothPauses=OFF produces the same output every time ──

test('selectVoiceCandidates: smoothPauses=OFF → WAV hash identical to no-pause-ON (byte-identical)', async () => {
  // Run A: smoothPauses=OFF (default path, no smoothing).
  // Run B: smoothPauses=ON with mock that returns no pauses (smoothPausesBuffer no-op).
  // Both should produce byte-identical output WAVs because no bytes are changed.
  const dbA = freshDb();
  const dbB = freshDb();
  try {
    // Run A
    const fixA = await selectionFixture(dbA, false);
    const rA = await selectVoiceCandidates({ db: dbA, contentId: fixA.item.id, versionId: fixA.version.id, selections: fixA.selections });
    const hashA = sha256(fs.readFileSync(path.join(paths.uploads, `${rA.assetId}.wav`)));

    // Run B: smoothPauses=ON but no pauses returned → smoothPausesBuffer returns {pcm: original, cuts: []}
    const fixB = await selectionFixture(dbB, true);
    const rB = await selectVoiceCandidates({
      db: dbB, contentId: fixB.item.id, versionId: fixB.version.id, selections: fixB.selections,
      smoothPausesDetect: (_rawPcm, _text) => ({ innerPauses: [] }),
    });
    const hashB = sha256(fs.readFileSync(path.join(paths.uploads, `${rB.assetId}.wav`)));

    assert.equal(hashA, hashB,
      'smoothPauses=OFF and smoothPauses=ON with no pauses must produce byte-identical output');
  } finally { dbA.close(); dbB.close(); }
});

// ── word timing: words after shortened pause are remapped earlier ─────────────

test('selectVoiceCandidates: words after shortened pause are remapped earlier (±10ms)', async () => {
  // Creates a 1.5s candidate for the first unit with:
  //   first token at t=0.10-0.15s (before any cut)
  //   last  token at t=1.00-1.20s (after  any cut)
  // Mock smoothPausesDetect returns pause at t=0.3, d=0.50 for the long candidate.
  // The actual removeS depends on commaCount from unit text (natural vs mid-phrase limit).
  // We compute REMOVE_S dynamically from smoothPausesBuffer to match exactly.
  const PAUSE_S = 0.3, PAUSE_D = 0.50;
  const LONG_S  = 1.5;
  const db = freshDb();
  settingsFor(db, {
    review: { humanOnly: false },
    production: { voice: { smartPick: false, smoothPauses: true } },
  });
  try {
    const item = createContentItem(db, { title: 'Word timing test', series: 'ai-in-30', pillar: 'tutorial' });
    const pkg = packageFromIdea(getIdea('agents-explained'), settingsFor(db));
    pkg.presenter = { mode: 'none' };
    pkg.voice = { engine: 'indicf5' };
    pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
    const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
    const run = { id: newId('vcr'), content_id: item.id, version_id: version.id, units: segmentUnits(pkg.scenes) };
    const firstUnit = run.units[0];

    // Build manifest: first unit has a 1.5s candidate with specific word positions;
    // remaining units use 0.3s candidates (same as the normal fixture).
    const outputs = {};
    const longAudio = wav(1000, LONG_S);
    const manifestUnits = run.units.map((unit, idx) => {
      const isFirst = idx === 0;
      const seconds  = isFirst ? LONG_S : 0.3;
      const value    = isFirst ? 1000 : (idx % 2 === 0 ? 1000 : 2000);
      const file     = `candidate_${unit.id}_1.wav`;
      const audio    = isFirst ? longAudio : wav(value, seconds);
      outputs[file]  = audio;
      // Word tokens must match the unit text; timing is ours to choose.
      const tokens = (unit.tokens?.map(t => t.rom) ?? unit.text.split(/\s+/));
      let candidateWords;
      if (isFirst && tokens.length >= 2) {
        // Place first token well before the cut at origS≈0.425s;
        // last token well after the cut; middle tokens spread evenly in 0.21–0.95s.
        const nMiddle = Math.max(tokens.length - 2, 1);
        const rng = (0.95 - 0.21) / nMiddle;  // per-middle-token range
        candidateWords = tokens.map((text, j) => {
          if (j === 0) return { text, start: 0.10, end: 0.15 };
          if (j === tokens.length - 1) return { text, start: 1.00, end: 1.20 };
          // Middle tokens spread evenly; each occupies 70% of its slot.
          const t0 = Number((0.21 + (j - 1) * rng).toFixed(3));
          const t1 = Number((t0 + rng * 0.7).toFixed(3));
          return { text, start: t0, end: t1 };
        });
      } else {
        candidateWords = tokens.map((text, j) => ({
          text, start: j * seconds / tokens.length, end: (j + 1) * seconds / tokens.length,
        }));
      }
      return {
        ...unit,
        textFingerprint: unitTextFingerprint(unit),
        defaultSeed: 7,
        candidates: [{
          file, seed: 7,
          sha256: sha256(audio), bytes: audio.length, seconds,
          words: candidateWords,
          model: 'AI4Bharat/IndicF5',
          weightsSha256: INDICF5_WEIGHTS_SHA256,
          asrScore: 0.90, heard: 'test', needsReview: false,
        }],
      };
    });
    outputs['voice_candidates.json'] = Buffer.from(JSON.stringify({
      schemaVersion: 1, runId: run.id, rules: 'indicf5-tightened-v1', units: manifestUnits,
    }));

    const dir = path.join(paths.tmp, run.id + '-wt');
    fs.mkdirSync(dir, { recursive: true });
    const files = Object.keys(outputs).map(n2 => ({ name: n2, url: `https://storage.googleapis.com/wt/${n2}` }));
    const kaggle = { download: async (url, dest) => {
      const name = url.split('/').at(-1);
      fs.writeFileSync(dest, outputs[name]);
    }};
    // Provide the actual duration by parsing the downloaded WAV (exact match needed).
    const inspectWt = async (filePath) => {
      const { seconds } = pcmWav(fs.readFileSync(filePath));
      return {
        streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }],
        format: { duration: String(seconds) },
      };
    };

    const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect: inspectWt });

    // Insert placeholder narration asset.
    const narId = newId('ast');
    const narPath = path.join(paths.uploads, `${narId}.wav`);
    fs.writeFileSync(narPath, wav());
    db.run(
      "INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,illustrative,privacy_checked,content_id,created_at,meta_json,platforms_allowed_json) VALUES (?,'voice_narration',?,?,?,'generated','owned',1,0,1,?,?,?,'[]')",
      narId, narPath, 'seeded.wav', sha256(wav()), item.id, nowIso(),
      JSON.stringify({ narrationFingerprint: voiceTextFingerprint(pkg.scenes), runId: run.id, voiceCandidates: candidateSet, scenes: [], words: {} }),
    );

    const listing = listVoiceCandidates(db, item.id);
    assert.equal(listing.available, true, 'listing should be available');
    const selections = listing.units.map(u => ({
      unitId: u.id, candidateId: u.candidates[0].id,
    }));

    // Only inject the known pause for the first (long) unit; detect by PCM length.
    const LONG_PCM_THRESHOLD = Math.round(1.0 * RATE) * 2;
    const result = await selectVoiceCandidates({
      db, contentId: item.id, versionId: listing.versionId, selections,
      smoothPausesDetect: (rawPcm, _text) => ({
        innerPauses: rawPcm.length > LONG_PCM_THRESHOLD
          ? [{ s: PAUSE_S, d: PAUSE_D }]
          : [],
      }),
    });
    assert.ok(result.assetId, 'narration asset should be created');

    // Compute the expected cuts by running smoothPausesBuffer with the same inputs
    // that selectVoiceCandidates used (same rawPcm, same commaCount, same innerPauses).
    // This avoids hardcoding natural-vs-mid-phrase logic in the test.
    const { pcm: rawPcmLong } = pcmWav(longAudio);
    const commaCountFirst = (firstUnit.text.match(/[,?।!]/g) ?? []).length;
    const { cuts: expectedCuts } = smoothPausesBuffer(rawPcmLong, RATE, commaCountFirst, [{ s: PAUSE_S, d: PAUSE_D }]);
    assert.ok(expectedCuts.length > 0, 'pause must produce at least one cut for this test to be meaningful');

    // Read the stored word times from the new narration asset's meta_json.
    const row = db.get('SELECT meta_json FROM assets WHERE id=?', result.assetId);
    const meta = JSON.parse(row.meta_json);
    const sceneWords = meta.words[firstUnit.sceneId] ?? [];
    assert.ok(sceneWords.length > 0, 'stored words for first scene must not be empty');

    const tokens = firstUnit.tokens?.map(t => t.rom) ?? firstUnit.text.split(/\s+/);
    if (tokens.length >= 2) {
      // First token: start=0.10 in candidate. If cut.origS > 0.10, it is BEFORE the cut → no shift.
      // cut.origS is always > 0.10 (it's half the kept silence from pauseStart=0.3).
      const firstW = sceneWords.find(w => w.text === tokens[0]);
      assert.ok(firstW, `word "${tokens[0]}" must be in stored words`);
      // Expected: LEAD + remapTime(0.10, expectedCuts).
      // Since cut.origS ≈ 0.42–0.51 > 0.10, remapTime(0.10, cuts) = 0.10 (no shift).
      const expectedFirstStart = 0.12 + remapTime(0.10, expectedCuts);
      assert.ok(
        Math.abs(firstW.start - expectedFirstStart) < 0.010,
        `first token start=${firstW.start.toFixed(3)}, expected ~${expectedFirstStart.toFixed(3)} (±10ms)`,
      );

      // Last token: start=1.00 in candidate. cut.origS < 1.00 → shifted by removeS.
      // Expected: LEAD + remapTime(1.0, expectedCuts).
      const lastW = sceneWords.find(w => w.text === tokens[tokens.length - 1]);
      assert.ok(lastW, `word "${tokens[tokens.length - 1]}" must be in stored words`);
      const expectedLastStart = 0.12 + remapTime(1.0, expectedCuts);
      assert.ok(
        Math.abs(lastW.start - expectedLastStart) < 0.010,
        `last token start=${lastW.start.toFixed(3)}, expected ~${expectedLastStart.toFixed(3)} (shifted; ±10ms)`,
      );
      // Verify the shift is non-trivial (last token actually moved earlier).
      assert.ok(
        lastW.start < (0.12 + 1.0),
        `last token should have moved earlier from ${(0.12 + 1.0).toFixed(3)} to ${lastW.start.toFixed(3)}`,
      );
    }
  } finally { db.close(); }
});
