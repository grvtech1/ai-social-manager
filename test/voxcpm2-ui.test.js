// 183: VoxCPM2 voice engine — UI layer tests (Phase 5 UI + 4b chips + weights error)
// TDD: each test is written before its implementation.
// Covers:
//   1. Setup page: voxcpm2 in voice provider options + help text
//   2. voice-strings.js: engineChipLabel, friendlyRunError
//   3. listVoiceCandidates: returns runEngine from voice_runs.engine
//   4. CSP: voice-strings.js has no inline styles or scripts (checked by csp-no-inline-style)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { listVoiceCandidates, selectVoiceCandidates } from '../src/content/voice-candidates.js';
import {
  pcmWavHeader, pcmWav, importVoiceCandidates, validateCandidateManifest,
  unitTextFingerprint, voiceTextFingerprint, INDICF5_WEIGHTS_SHA256,
} from '../src/content/voice-candidates.js';
import { segmentUnits } from '../src/voice/segment-units.js';
import { newId, nowIso, sha256 } from '../src/core/util.js';
import { paths } from '../src/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Minimal 48 kHz mono PCM16 WAV — 0.2 s of a square wave. */
function wav(value = 1000, seconds = 0.2) {
  const pcm = Buffer.alloc(Math.round(seconds * 48000) * 2);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE((i / 2) % 120 < 60 ? value : -value, i);
  return Buffer.concat([pcmWavHeader(pcm.length), pcm]);
}

const fakeInspect = async (file) => ({
  streams: [{ codec_type: 'audio', codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1 }],
  format: { duration: String(pcmWav(fs.readFileSync(file)).seconds) },
});

/** Build a minimal voice candidate manifest + fake output files for a run. */
function manifestFor(run, { engine = 'indicf5', rules = 'indicf5-tightened-v1', weightsSha256 = INDICF5_WEIGHTS_SHA256, model = 'AI4Bharat/IndicF5' } = {}) {
  const outputs = {};
  const units = run.units.map((unit) => ({
    ...unit,
    textFingerprint: unitTextFingerprint(unit),
    defaultSeed: 7,
    candidates: [7, 21].map((seed, index) => {
      const file = `candidate_${unit.id}_${index + 1}.wav`;
      const audio = wav(index ? 2000 : 1000);
      outputs[file] = audio;
      const words = unit.text.split(/\s+/);
      return {
        file, seed, sha256: sha256(audio), bytes: audio.length, seconds: 0.2,
        words: words.map((text, i) => ({ text, start: i * 0.2 / words.length, end: (i + 1) * 0.2 / words.length })),
        model, weightsSha256, asrScore: 0.9, heard: 'diagnostic only', needsReview: true,
      };
    }),
  }));
  const manifest = {
    schemaVersion: 1, runId: run.id, engine, rules,
    // VoxCPM2 manifests carry the pinned weights hash at the top level (checked in validateCandidateManifest).
    ...(engine === 'voxcpm2' ? { model: 'openbmb/VoxCPM2', weightsSha256 } : {}),
    units,
  };
  outputs['voice_candidates.json'] = Buffer.from(JSON.stringify(manifest));
  return { manifest, outputs };
}

/** Full fixture: DB + content item + version + imported voice candidates + voice_runs record. */
async function candidateFixture({ engine = 'indicf5' } = {}) {
  const db = freshDb('voxcpm2-ui');
  settingsFor(db, { review: { humanOnly: false } });
  const item = createContentItem(db, { title: 'VoxCPM2 UI test', series: 'ai-in-30', pillar: 'tutorial' });
  const settings = settingsFor(db);
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  pkg.presenter = { mode: 'none' };
  pkg.voice = { engine: 'indicf5' };
  pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const runId = newId('vcr');
  // engine must be set on the run object so validateCandidateManifest can check engine matches.
  const run = { id: runId, content_id: item.id, version_id: version.id, engine, units: segmentUnits(pkg.scenes) };

  // Insert a real voice_runs record so listVoiceCandidates can look up the engine.
  const now = nowIso();
  db.run(
    "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'done', NULL, '[]', ?, ?, ?)",
    runId, item.id, version.id, engine, now, now,
  );

  const { outputs } = manifestFor(run, {
    engine,
    rules: engine === 'voxcpm2' ? 'voxcpm2-tightened-v1' : 'indicf5-tightened-v1',
    weightsSha256: engine === 'voxcpm2'
      ? 'f7f964cfa9da23653baec6e6f7750719977ad944ed9f95fe52fe3a620506891d'
      : INDICF5_WEIGHTS_SHA256,
    model: engine === 'voxcpm2' ? 'openbmb/VoxCPM2' : 'AI4Bharat/IndicF5',
  });
  const dir = path.join(paths.tmp, runId);
  fs.mkdirSync(dir, { recursive: true });
  const files = Object.keys(outputs).map((name) => ({ name, url: `https://storage.test/${name}` }));
  const kaggle = {
    download: async (url, dest) => {
      const name = url.split('/').at(-1);
      fs.writeFileSync(dest, outputs[name]);
    },
  };
  const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect: fakeInspect });

  // Store the candidateSet as a voice_narration asset (same as voice-candidates.test.js does).
  const sourceId = newId('ast');
  const sourcePath = path.join(paths.uploads, `${sourceId}.wav`);
  fs.writeFileSync(sourcePath, wav());
  db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json, platforms_allowed_json) VALUES (?, 'voice_narration', ?, 'vo.wav', ?, 'generated', 'owned', 1, 0, 1, ?, ?, ?, '[]')",
    sourceId, sourcePath, sha256(wav()), item.id, now,
    JSON.stringify({ narrationFingerprint: voiceTextFingerprint(pkg.scenes), runId, voiceCandidates: candidateSet, scenes: [], words: {} }),
  );

  return { db, item, version, runId, candidateSet };
}

// ─── 1. Setup: voxcpm2 in voice provider options ──────────────────────────────

test('setup.js SECTIONS: voxcpm2 is in the voice provider options list', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/views/setup.js'), 'utf8');
  // Find the production.voice.provider line and extract the options array
  const providerLineMatch = src.match(/'production\.voice\.provider'.*?\[([^\]]+)\]/s);
  assert.ok(providerLineMatch, 'production.voice.provider row not found in setup.js SECTIONS');
  const optionsStr = providerLineMatch[1];
  assert.ok(optionsStr.includes("'voxcpm2'"), `voxcpm2 must be in the voice provider options; found: ${optionsStr}`);
});

// ─── 2. Setup: voxcpm2 help text (one-liner: what it is, Kaggle, ~30 min, IndicF5 backup) ──

test('setup.js SECTIONS: voice provider help text describes voxcpm2 in plain English', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/views/setup.js'), 'utf8');
  // Find the production.voice.provider line — help text is the 4th element of the tuple.
  const lineMatch = src.match(/'production\.voice\.provider'[^[]+/s);
  assert.ok(lineMatch, 'production.voice.provider row not found');
  const lineText = lineMatch[0];
  assert.ok(/voxcpm2/i.test(lineText), 'help text must mention voxcpm2');
  assert.ok(/kaggle/i.test(lineText), 'help text must mention Kaggle (account needed)');
  assert.ok(/30\s*min|~30/i.test(lineText), 'help text must mention ~30 min run time');
  assert.ok(/indicf5.*backup|backup.*indicf5/i.test(lineText), 'help text must say IndicF5 is the backup');
});

// ─── 3. voice-strings.js: engineChipLabel ────────────────────────────────────

test('engineChipLabel: returns "VoxCPM2" for voxcpm2', async () => {
  const { engineChipLabel } = await import('../public/js/voice-strings.js');
  assert.equal(engineChipLabel('voxcpm2'), 'VoxCPM2');
});

test('engineChipLabel: returns "IndicF5" for indicf5', async () => {
  const { engineChipLabel } = await import('../public/js/voice-strings.js');
  assert.equal(engineChipLabel('indicf5'), 'IndicF5');
});

test('engineChipLabel: returns "Unknown" for unrecognised engine ids (not the raw id)', async () => {
  // Security fix: raw engine ids must not be shown to users or passed into DOM content.
  const { engineChipLabel } = await import('../public/js/voice-strings.js');
  assert.equal(engineChipLabel('new-engine'), 'Unknown');
  assert.equal(engineChipLabel(''), 'Unknown');
});

// ─── 4. voice-strings.js: friendlyRunError ───────────────────────────────────

test('friendlyRunError: passes through non-weights errors unchanged', async () => {
  const { friendlyRunError } = await import('../public/js/voice-strings.js');
  const msg = 'GPU busy — no free GPU after 3 tries (try again later)';
  assert.equal(friendlyRunError(msg), msg);
});

test('friendlyRunError: returns undefined/null unchanged', async () => {
  const { friendlyRunError } = await import('../public/js/voice-strings.js');
  assert.equal(friendlyRunError(undefined), undefined);
  assert.equal(friendlyRunError(null), null);
});

test('friendlyRunError: weights check error is shown with a plain-English fix step', async () => {
  const { friendlyRunError } = await import('../public/js/voice-strings.js');
  const serverMsg = 'These VoxCPM2 voice takes were made with an unexpected model file, so they were not used. Run the voice again.';
  const result = friendlyRunError(serverMsg);
  // Must preserve the server message so the user understands what happened
  assert.ok(result.includes(serverMsg), 'server message must be preserved');
  // Must add a fix step so the user knows what to do
  assert.ok(result.length > serverMsg.length, 'a fix step must be appended');
  // No Hinglish in the appended text
  const appended = result.slice(serverMsg.length);
  assert.ok(!/karo|karo|wala|awaaz|nahi/i.test(appended), 'appended text must be plain English');
});

// ─── 5. listVoiceCandidates returns runEngine from voice_runs.engine ──────────

test('listVoiceCandidates: runEngine is indicf5 when voice_runs.engine is indicf5', async () => {
  const { db, item } = await candidateFixture({ engine: 'indicf5' });
  try {
    const result = listVoiceCandidates(db, item.id);
    assert.equal(result.available, true, 'candidates must be available');
    assert.equal(result.runEngine, 'indicf5', `runEngine must be 'indicf5'; got: ${result.runEngine}`);
  } finally {
    db.close();
  }
});

test('listVoiceCandidates: runEngine is voxcpm2 when voice_runs.engine is voxcpm2', async () => {
  const { db, item } = await candidateFixture({ engine: 'voxcpm2' });
  try {
    const result = listVoiceCandidates(db, item.id);
    assert.equal(result.available, true, 'candidates must be available');
    assert.equal(result.runEngine, 'voxcpm2', `runEngine must be 'voxcpm2'; got: ${result.runEngine}`);
  } finally {
    db.close();
  }
});

test('listVoiceCandidates: runEngine defaults to indicf5 when no matching voice_run exists', async () => {
  // Use the candidateFixture but with a runId that doesn't exist in voice_runs.
  const db = freshDb('voxcpm2-ui-no-run');
  try {
    settingsFor(db, { review: { humanOnly: false } });
    const item = createContentItem(db, { title: 'No run test', series: 'ai-in-30', pillar: 'tutorial' });
    const settings = settingsFor(db);
    const pkg = packageFromIdea(getIdea('agents-explained'), settings);
    pkg.presenter = { mode: 'none' };
    pkg.voice = { engine: 'indicf5' };
    pkg.disclosures = { ...pkg.disclosures, syntheticVoice: true };
    const version = addVersion(db, item.id, pkg, { createdBy: 'test' });

    // Build a fake candidateSet JSON (not importing via the real importer to avoid needing voice_runs)
    const runId = newId('vcr');
    const units = segmentUnits(pkg.scenes);
    // Minimal fake candidateSet for the narration asset meta_json (no actual candidates stored)
    // We just need listVoiceCandidates to look up voice_runs by runId and find nothing.
    // However, because candidateSource re-validates the candidateSet, we must provide a valid one.
    // Simplest: use the full fixture path but then delete the voice_runs record after insertion.
    const now = nowIso();
    db.run(
      "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'done', NULL, '[]', 'indicf5', ?, ?)",
      runId, item.id, version.id, now, now,
    );
    const run = { id: runId, content_id: item.id, version_id: version.id, units };
    const { outputs } = manifestFor(run);
    const dir = path.join(paths.tmp, `${runId}-norun`);
    fs.mkdirSync(dir, { recursive: true });
    const files = Object.keys(outputs).map((name) => ({ name, url: `https://storage.test/${name}` }));
    const kaggle = { download: async (url, dest) => { const name = url.split('/').at(-1); fs.writeFileSync(dest, outputs[name]); } };
    const candidateSet = await importVoiceCandidates({ db, run, files, kaggle, dir, inspect: fakeInspect });
    const sourceId = newId('ast');
    const sourcePath = path.join(paths.uploads, `${sourceId}.wav`);
    fs.writeFileSync(sourcePath, wav());
    db.run(
      "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json, platforms_allowed_json) VALUES (?, 'voice_narration', ?, 'vo.wav', ?, 'generated', 'owned', 1, 0, 1, ?, ?, ?, '[]')",
      sourceId, sourcePath, sha256(wav()), item.id, now,
      JSON.stringify({ narrationFingerprint: voiceTextFingerprint(pkg.scenes), runId, voiceCandidates: candidateSet, scenes: [], words: {} }),
    );
    // Now delete the voice_runs record to simulate an old run that was pruned.
    db.run('DELETE FROM voice_runs WHERE id = ?', runId);

    const result = listVoiceCandidates(db, item.id);
    assert.equal(result.available, true, 'candidates must be available');
    assert.equal(result.runEngine, 'indicf5', `runEngine must default to 'indicf5' when no run found; got: ${result.runEngine}`);
  } finally {
    db.close();
  }
});

// ─── 6. voice-strings.js: ENGINE_CHIP_LABEL exported object exists ───────────

test('voice-strings.js: ENGINE_CHIP_LABEL is a frozen object with voxcpm2 and indicf5', async () => {
  const { ENGINE_CHIP_LABEL } = await import('../public/js/voice-strings.js');
  assert.ok(ENGINE_CHIP_LABEL, 'ENGINE_CHIP_LABEL must be exported');
  assert.equal(typeof ENGINE_CHIP_LABEL, 'object');
  assert.ok('voxcpm2' in ENGINE_CHIP_LABEL, 'ENGINE_CHIP_LABEL must have voxcpm2');
  assert.ok('indicf5' in ENGINE_CHIP_LABEL, 'ENGINE_CHIP_LABEL must have indicf5');
  // Must be frozen (immutable pattern)
  assert.ok(Object.isFrozen(ENGINE_CHIP_LABEL), 'ENGINE_CHIP_LABEL must be frozen');
});

// ─── 7. studio-fullai.js uses friendlyRunError for voice run errors ───────────

test('studio-fullai.js: imports and uses friendlyRunError from voice-strings.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/views/studio-fullai.js'), 'utf8');
  assert.ok(
    src.includes('voice-strings') || src.includes('friendlyRunError'),
    'studio-fullai.js must import from voice-strings.js or use friendlyRunError',
  );
  assert.ok(
    src.includes('friendlyRunError'),
    'studio-fullai.js must call friendlyRunError to format run error messages',
  );
});

// ─── 8. editor-workspace-step.js shows engine chip ───────────────────────────

test('editor-workspace-step.js: imports engineChipLabel from voice-strings.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/views/editor-workspace-step.js'), 'utf8');
  assert.ok(
    src.includes('voice-strings'),
    'editor-workspace-step.js must import from voice-strings.js',
  );
  assert.ok(
    src.includes('engineChipLabel'),
    'editor-workspace-step.js must call engineChipLabel to render engine chips',
  );
});

test('editor-workspace-step.js: voice candidate row renders an engine chip', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/views/editor-workspace-step.js'), 'utf8');
  // Check that the candidate rendering includes a chip element with a class or data-attr
  assert.ok(
    src.includes('voice-engine-chip') || src.includes('engine-chip'),
    'editor-workspace-step.js must render an engine chip (class voice-engine-chip or engine-chip)',
  );
});

// ─── Stored candidate set: values come from the app's constants, not the manifest ─────────────
test('importVoiceCandidates stores the engine, rules and pinned weights from constants', async () => {
  const vox = (await candidateFixture({ engine: 'voxcpm2' })).candidateSet;
  assert.equal(vox.engine, 'voxcpm2');
  assert.equal(vox.rules, 'voxcpm2-tightened-v1');
  assert.equal(vox.model, 'openbmb/VoxCPM2');
  assert.equal(vox.weightsSha256, 'f7f964cfa9da23653baec6e6f7750719977ad944ed9f95fe52fe3a620506891d');
  const indic = (await candidateFixture({ engine: 'indicf5' })).candidateSet;
  assert.equal(indic.engine, 'indicf5');
  assert.equal(indic.rules, 'indicf5-tightened-v1');
  assert.equal('weightsSha256' in indic, false, 'IndicF5 sets keep the per-candidate pin only');
});

// ─── Choosing candidates keeps the run's engine (was hardcoded to indicf5) ─────────────────────
for (const engine of ['voxcpm2', 'indicf5']) {
  test(`selectVoiceCandidates: the new version's voice engine is the candidate set's engine (${engine})`, async () => {
    const f = await candidateFixture({ engine });
    try {
      const unit = f.candidateSet.units[0];
      await selectVoiceCandidates({
        db: f.db, contentId: f.item.id, versionId: f.version.id,
        selections: [{ unitId: unit.id, candidateId: unit.candidates[1].id }],
      });
      assert.equal(currentVersion(f.db, f.item.id).package.voice.engine, engine);
    } finally {
      f.db.close();
    }
  });
}
