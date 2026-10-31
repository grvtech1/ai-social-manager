// 183: VoxCPM2 security fixes — TDD tests written before implementation.
// Covers all items from the security review of feat/voxcpm2-engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { newId, nowIso, sha256 } from '../src/core/util.js';
import { paths } from '../src/config.js';
import {
  validateCandidateManifest,
  importVoiceCandidates,
  unitTextFingerprint,
  voiceTextFingerprint,
  pcmWavHeader, pcmWav,
  INDICF5_WEIGHTS_SHA256,
  VOXCPM2_WEIGHTS_SHA256,
} from '../src/content/voice-candidates.js';
import { startFullAi, fullAiStatus } from '../src/content/full-ai.js';
import { queueVoiceRun } from '../src/cloud/voice-runs.js';
import { engineChipLabel } from '../public/js/voice-strings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ─── shared helpers ───────────────────────────────────────────────────────────

function wav(value = 1000, seconds = 0.2) {
  const pcm = Buffer.alloc(Math.round(seconds * 48000) * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE((i / 2) % 120 < 60 ? value : -value, i);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}

const fakeInspect = async (file) => ({
  streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }],
  format: { duration: String(pcmWav(fs.readFileSync(file)).seconds) },
});

/** Minimal 1-unit run object with correct units for validateCandidateManifest. */
function minimalRun({ id = 'vr_test01', engine = 'indicf5' } = {}) {
  return {
    id,
    engine,
    units: [{ id: 'u01', sceneId: 's1', text: 'test', tokens: [{ dev: 'test', rom: 'test' }] }],
  };
}

function baseManifest({ runId = 'vr_test01', engine = 'indicf5', rules, weightsSha256, candidateEngine, candidateWeightsSha256, candidateModel } = {}) {
  // Default rules and hashes are engine-specific so helpers don't accidentally trip wrong checks.
  const defaultRules = engine === 'voxcpm2' ? 'voxcpm2-tightened-v1' : 'indicf5-tightened-v1';
  const resolvedRules = rules ?? defaultRules;
  const defaultManifestHash = engine === 'voxcpm2' ? VOXCPM2_WEIGHTS_SHA256 : INDICF5_WEIGHTS_SHA256;
  const resolvedManifestHash = weightsSha256 ?? defaultManifestHash;
  const unit = { id: 'u01', sceneId: 's1', text: 'test', tokens: [{ dev: 'test', rom: 'test' }] };
  const cEngine = candidateEngine !== undefined ? candidateEngine : (engine === 'voxcpm2' ? 'voxcpm2' : undefined);
  const cWeights = candidateWeightsSha256 !== undefined ? candidateWeightsSha256 : (engine === 'voxcpm2' ? VOXCPM2_WEIGHTS_SHA256 : INDICF5_WEIGHTS_SHA256);
  const cModel = candidateModel !== undefined ? candidateModel : (engine === 'voxcpm2' ? 'openbmb/VoxCPM2' : 'AI4Bharat/IndicF5');
  const candidate = {
    file: 'candidate_u01_1.wav',
    seed: 7, sha256: 'a'.repeat(64), bytes: 100, seconds: 0.5,
    words: [{ text: 'test', start: 0.0, end: 0.5 }],
    model: cModel, weightsSha256: cWeights,
    ...(cEngine !== undefined ? { engine: cEngine } : {}),
  };
  const manifestBase = {
    schemaVersion: 1, runId, engine, rules: resolvedRules,
    ...(engine === 'voxcpm2' ? { model: 'openbmb/VoxCPM2', weightsSha256: resolvedManifestHash } : {}),
    units: [{
      id: 'u01', sceneId: 's1', text: 'test',
      textFingerprint: unitTextFingerprint(unit),
      defaultSeed: 7,
      candidates: [candidate],
    }],
  };
  return manifestBase;
}

/** Secrets with a Kaggle token. */
const kaggleSecrets = {
  has: (n) => n === 'kaggle_api_token',
  get: async (n) => ({ kaggle_api_token: 'kgat_test' })[n] ?? null,
};

/** Create a scripted content item with a voice_runs record for the given engine. */
function scriptedItemWithRun(db, engine = 'indicf5') {
  const settings = settingsFor(db, {
    'production.voice': { provider: engine === 'voxcpm2' ? 'voxcpm2' : 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
    'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
  });
  const item = createContentItem(db, { title: 'Security test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  pkg.presenter = { mode: 'none' };
  pkg.voice = { engine };
  pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });

  const runId = newId('vcr');
  const now = nowIso();
  db.run(
    "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'queued', NULL, '[]', ?, ?, ?)",
    runId, item.id, version.id, engine, now, now,
  );
  return { settings, contentId: item.id, versionId: version.id, runId };
}

// ─── Issue 1a: unknown manifest engine is refused ─────────────────────────────

test('validateCandidateManifest: unknown engine "whisper" in manifest is refused', () => {
  const run = minimalRun({ engine: 'indicf5' });
  const manifest = baseManifest({ engine: 'whisper', rules: 'indicf5-tightened-v1' });
  // Change rules to match indicf5 to isolate the engine check
  manifest.rules = 'indicf5-tightened-v1';
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    (err) => { assert.ok(/unknown|engine|invalid|refused|manifest/i.test(err.message), `expected engine-refused error; got: ${err.message}`); return true; },
    'unknown manifest engine must be refused',
  );
});

// ─── Issue 1b: candidate engine must be absent or equal to manifest engine ────

test('validateCandidateManifest: candidate engine "voxcpm2" in an indicf5 manifest is refused', () => {
  const run = minimalRun({ engine: 'indicf5' });
  // IndicF5 manifest, but one candidate claims to be voxcpm2
  const manifest = baseManifest({ engine: 'indicf5', candidateEngine: 'voxcpm2', candidateModel: 'openbmb/VoxCPM2', candidateWeightsSha256: VOXCPM2_WEIGHTS_SHA256 });
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    (err) => { assert.ok(/engine|provenance|mismatch/i.test(err.message), `expected engine-mismatch error; got: ${err.message}`); return true; },
    'candidate claiming voxcpm2 inside an indicf5 manifest must be refused',
  );
});

test('validateCandidateManifest: candidate engine "indicf5" in a voxcpm2 manifest is refused', () => {
  const run = minimalRun({ engine: 'voxcpm2' });
  const manifest = baseManifest({ engine: 'voxcpm2', rules: 'voxcpm2-tightened-v1', candidateEngine: 'indicf5', candidateModel: 'AI4Bharat/IndicF5', candidateWeightsSha256: INDICF5_WEIGHTS_SHA256 });
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    (err) => { assert.ok(/engine|provenance|mismatch/i.test(err.message), `expected engine-mismatch error; got: ${err.message}`); return true; },
    'candidate claiming indicf5 inside a voxcpm2 manifest must be refused',
  );
});

// ─── Issue 1c: VoxCPM2 candidate weightsSha256 must equal VOXCPM2_WEIGHTS_SHA256 ──

test('validateCandidateManifest: VoxCPM2 candidate with any-64-hex weightsSha256 (not pinned) is refused', () => {
  const WRONG_BUT_VALID_HEX = 'b'.repeat(64); // valid 64-hex, but not the pinned hash
  const run = minimalRun({ engine: 'voxcpm2' });
  const manifest = baseManifest({
    engine: 'voxcpm2', rules: 'voxcpm2-tightened-v1',
    // Candidate-level wrong hash — but not the pinned VOXCPM2_WEIGHTS_SHA256
    candidateWeightsSha256: WRONG_BUT_VALID_HEX,
    candidateEngine: 'voxcpm2', candidateModel: 'openbmb/VoxCPM2',
  });
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    (err) => { assert.ok(/provenance|weights|model file|hash/i.test(err.message), `expected weights-pin error; got: ${err.message}`); return true; },
    'VoxCPM2 candidate with any valid hex (but wrong) weightsSha256 must be refused',
  );
});

test('validateCandidateManifest: VoxCPM2 candidate with pinned VOXCPM2_WEIGHTS_SHA256 is accepted', () => {
  const run = minimalRun({ engine: 'voxcpm2' });
  const manifest = baseManifest({ engine: 'voxcpm2', rules: 'voxcpm2-tightened-v1' });
  assert.doesNotThrow(
    () => validateCandidateManifest(manifest, run),
    'VoxCPM2 candidate with pinned weightsSha256 must be accepted',
  );
});

// ─── Issue 1d: manifest engine must match run engine ─────────────────────────

test('validateCandidateManifest: voxcpm2 manifest on an indicf5 run is refused', () => {
  // run.engine = 'indicf5', but manifest.engine = 'voxcpm2'
  const run = minimalRun({ engine: 'indicf5' });
  const manifest = baseManifest({ engine: 'voxcpm2', rules: 'voxcpm2-tightened-v1' });
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    (err) => { assert.ok(/engine|mismatch|refused|run/i.test(err.message), `expected run-engine mismatch error; got: ${err.message}`); return true; },
    'voxcpm2 manifest on an indicf5 run must be refused',
  );
});

test('validateCandidateManifest: indicf5 manifest on a voxcpm2 run is refused', () => {
  // run.engine = 'voxcpm2', but manifest.engine = 'indicf5'
  const run = minimalRun({ engine: 'voxcpm2' });
  const manifest = baseManifest({ engine: 'indicf5', rules: 'indicf5-tightened-v1' });
  assert.throws(
    () => validateCandidateManifest(manifest, run),
    (err) => { assert.ok(/engine|mismatch|refused|run/i.test(err.message), `expected run-engine mismatch error; got: ${err.message}`); return true; },
    'indicf5 manifest on a voxcpm2 run must be refused',
  );
});

test('validateCandidateManifest: missing run engine (legacy stored set) defaults indicf5 and accepts indicf5 manifest', () => {
  // candidateSource passes {id, units} without engine for stored sets — must still work
  const run = { id: 'vr_legacy01', units: [{ id: 'u01', sceneId: 's1', text: 'test', tokens: [{ dev: 'test', rom: 'test' }] }] };
  const manifest = baseManifest({ runId: 'vr_legacy01', engine: 'indicf5', rules: 'indicf5-tightened-v1' });
  assert.doesNotThrow(() => validateCandidateManifest(manifest, run), 'legacy stored set without run.engine must still validate');
});

// ─── Issue 1e: VoxCPM2 importRun without voice_candidates.json is a failure ──

test('importRun/importVoiceCandidates: VoxCPM2 run with no voice_candidates.json in outputs is rejected', async () => {
  // A VoxCPM2 run that produced vo.wav and vo_timeline.json but no voice_candidates.json
  // must fail (not silently import the unchecked audio), because without the manifest we
  // cannot verify which model weights produced the audio.
  const db = freshDb('vx-sec-no-manifest');
  try {
    const { contentId, versionId, runId } = scriptedItemWithRun(db, 'voxcpm2');
    // importVoiceCandidates is called with no voice_candidates.json file
    const run = { id: runId, content_id: contentId, version_id: versionId, engine: 'voxcpm2', units: [] };
    const files = []; // empty — no voice_candidates.json
    const dir = path.join(paths.tmp, `${runId}-no-manifest`);
    fs.mkdirSync(dir, { recursive: true });
    const kaggle = { download: async () => { throw new Error('should not download'); } };
    // importVoiceCandidates with no manifest file returns null for indicf5 (no candidates)
    // but for voxcpm2 it MUST throw — unchecked audio is a security issue
    await assert.rejects(
      () => importVoiceCandidates({ db, run, files, kaggle, dir, inspect: fakeInspect }),
      (err) => {
        assert.ok(/manifest|model|voxcpm2|candidates/i.test(err.message), `expected manifest-required error for voxcpm2; got: ${err.message}`);
        return true;
      },
      'VoxCPM2 importVoiceCandidates with no voice_candidates.json must throw',
    );
  } finally {
    db.close();
  }
});

// ─── Issue 1f: stored candidateSet rebuilds engine/model/weightsSha256 from constants ──

test('importVoiceCandidates: stored candidateSet candidate model and weightsSha256 come from constants, not manifest', async () => {
  const db = freshDb('vx-sec-constants');
  try {
    settingsFor(db, { review: { humanOnly: false } });
    const item = createContentItem(db, { title: 'Constants test', series: 'ai-in-30', pillar: 'tutorial' });
    const settings = settingsFor(db);
    const pkg = packageFromIdea(getIdea('agents-explained'), settings);
    pkg.presenter = { mode: 'none' };
    pkg.voice = { engine: 'voxcpm2' };
    pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
    const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
    const runId = newId('vcr');
    const now = nowIso();
    const units = segmentUnits(pkg.scenes);
    db.run(
      "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'done', NULL, '[]', 'voxcpm2', ?, ?)",
      runId, item.id, version.id, now, now,
    );
    const run = { id: runId, content_id: item.id, version_id: version.id, engine: 'voxcpm2', units };

    const outputs = {};
    const manifestUnits = units.map((u) => ({
      ...u, textFingerprint: unitTextFingerprint(u), defaultSeed: 7,
      candidates: [7, 21].map((seed, index) => {
        const file = `candidate_${u.id}_${index + 1}.wav`;
        const audio = wav(index ? 2000 : 1000);
        outputs[file] = audio;
        const words = u.text.split(/\s+/);
        return {
          file, seed, sha256: sha256(audio), bytes: audio.length, seconds: 0.2,
          words: words.map((text, i) => ({ text, start: i * 0.2 / words.length, end: (i + 1) * 0.2 / words.length })),
          // A manipulated manifest could claim the pinned hash but with a different model string.
          // The stored candidateSet must rebuild these from constants, not trust the manifest.
          model: 'openbmb/VoxCPM2',
          weightsSha256: VOXCPM2_WEIGHTS_SHA256,
          engine: 'voxcpm2',
        };
      }),
    }));
    const manifest = {
      schemaVersion: 1, runId, engine: 'voxcpm2', rules: 'voxcpm2-tightened-v1',
      model: 'openbmb/VoxCPM2', weightsSha256: VOXCPM2_WEIGHTS_SHA256, units: manifestUnits,
    };
    outputs['voice_candidates.json'] = Buffer.from(JSON.stringify(manifest));
    const dir = path.join(paths.tmp, `${runId}-const`);
    fs.mkdirSync(dir, { recursive: true });
    const files = Object.keys(outputs).map((name) => ({ name, url: `https://storage.test/${name}` }));
    const kaggle = { download: async (url, dest) => { const name = url.split('/').at(-1); fs.writeFileSync(dest, outputs[name]); } };

    const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect: fakeInspect });

    // Every candidate in the stored set must have model and weightsSha256 from constants.
    for (const unit of candidateSet.units) {
      for (const candidate of unit.candidates) {
        assert.equal(candidate.model, 'openbmb/VoxCPM2', 'stored candidate model must be the VoxCPM2 constant');
        assert.equal(candidate.weightsSha256, VOXCPM2_WEIGHTS_SHA256, 'stored candidate weightsSha256 must be the pinned constant');
        assert.equal(candidate.engine, 'voxcpm2', 'stored candidate must have engine field from constants');
      }
    }
    // Also check the manifest-level fields in the stored candidateSet
    assert.equal(candidateSet.engine, 'voxcpm2');
    assert.equal(candidateSet.weightsSha256, VOXCPM2_WEIGHTS_SHA256);
  } finally {
    db.close();
  }
});

// ─── Issue 2: full-ai.js tracks voxcpm2 voice run status ─────────────────────

test('fullAiStatus: voxcpm2 voice run "running" state shows in voice step', async () => {
  const db = freshDb('full-ai-vx-running');
  try {
    const { settings, contentId, versionId } = scriptedItemWithRun(db, 'voxcpm2');

    // Set the full-ai package to voxcpm2
    const pkg = packageFromIdea(getIdea('agents-explained'), settings);
    pkg.presenter = { mode: 'none' };
    pkg.voice = { engine: 'voxcpm2' };
    pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
    pkg.fullAi = { voiceEngine: 'voxcpm2', aiClipsEngine: null, startedAt: nowIso() };
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), versionId);

    // Insert a running voice_runs record for voxcpm2
    const runId = newId('vcr');
    const now = nowIso();
    db.run(
      "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'running', NULL, '[]', 'voxcpm2', ?, ?)",
      runId, contentId, versionId, now, now,
    );

    const status = fullAiStatus(db, settings, contentId);
    const voiceStep = status.steps.find((s) => s.id === 'voice');
    assert.ok(voiceStep, 'voice step must exist');
    assert.ok(
      ['running', 'queued'].includes(voiceStep.status),
      `voice step must be running or queued for a running voxcpm2 run; got: ${voiceStep.status}`,
    );
  } finally {
    db.close();
  }
});

test('fullAiStatus: voxcpm2 voice run "failed" state shows in voice step with error', async () => {
  const db = freshDb('full-ai-vx-failed');
  try {
    const { settings, contentId, versionId } = scriptedItemWithRun(db, 'voxcpm2');

    const pkg = packageFromIdea(getIdea('agents-explained'), settings);
    pkg.presenter = { mode: 'none' };
    pkg.voice = { engine: 'voxcpm2' };
    pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
    pkg.fullAi = { voiceEngine: 'voxcpm2', aiClipsEngine: null, startedAt: nowIso() };
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), versionId);

    // Insert a failed voxcpm2 voice run (unexpected model file error)
    const runId = newId('vcr');
    const now = nowIso();
    const errorMsg = 'These VoxCPM2 voice takes were made with an unexpected model file, so they were not used. Run the voice again.';
    db.run(
      "INSERT INTO voice_runs (id, content_id, version_id, status, error, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'failed', ?, NULL, '[]', 'voxcpm2', ?, ?)",
      runId, contentId, versionId, errorMsg, now, now,
    );
    // Also set item state_reason so fullAiStatus can surface the error
    db.run("UPDATE content_items SET state_reason = ? WHERE id = ?", errorMsg, contentId);

    const status = fullAiStatus(db, settings, contentId);
    const voiceStep = status.steps.find((s) => s.id === 'voice');
    assert.ok(voiceStep, 'voice step must exist');
    assert.equal(voiceStep.status, 'failed', `voice step must be "failed" for a failed voxcpm2 run; got: ${voiceStep.status}`);
    assert.ok(voiceStep.error, 'voice step must carry an error message for a failed voxcpm2 run');
  } finally {
    db.close();
  }
});

// ─── Issue 3: engineChipLabel returns 'Unknown' for unknown engine ids ─────────

test('engineChipLabel: unknown engine id returns "Unknown" not the raw id', () => {
  assert.equal(engineChipLabel('some-new-engine-2026'), 'Unknown', 'unknown engine must show "Unknown"');
  assert.equal(engineChipLabel(''), 'Unknown', 'empty string engine must show "Unknown"');
  assert.equal(engineChipLabel(undefined), 'Unknown', 'undefined engine must show "Unknown"');
});

test('engineChipLabel: known engines still return correct labels', () => {
  assert.equal(engineChipLabel('voxcpm2'), 'VoxCPM2');
  assert.equal(engineChipLabel('indicf5'), 'IndicF5');
  assert.equal(engineChipLabel('kokoro'), 'Kokoro');
});
