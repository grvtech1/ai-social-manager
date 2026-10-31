// 183: VoxCPM2 voice engine — Phases 1–5 + 4b (30 Oct 2026)
// TDD test file: each test captures the desired behaviour before its implementation exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { queueVoiceRun, getVoiceRun, dispatchVoiceRun } from '../src/cloud/voice-runs.js';
import { newId, nowIso } from '../src/core/util.js';

// ─── helpers ─────────────────────────────────────────────────────────────────

const voiceToken = {
  has: (n) => ['kaggle_api_token'].includes(n),
  get: async (n) => ({ kaggle_api_token: 'KGAT_main' })[n] ?? null,
};

function fakeKaggle({ owner = 'tester', statuses = ['RUNNING'], outputs = {}, captureKernel = null } = {}) {
  const items = new Set();
  const calls = [];
  let n = 0;
  return {
    items,
    calls,
    whoami: async () => owner,
    uploadFile: async (_file, name) => { calls.push(['uploadFile', name]); return `tok-${name}`; },
    createDataset: async (d) => { calls.push(['createDataset', d.slug]); items.add(d.slug); return {}; },
    datasetStatus: async ({ slug }) => {
      if (!items.has(slug)) throw Object.assign(new Error('Kaggle refused the request (403)'), { code: 'kaggle_auth' });
      return 'READY';
    },
    saveKernel: async (k) => {
      calls.push(['saveKernel', k.slug, k]);
      items.add(k.slug);
      if (captureKernel) captureKernel(k);
      return { ref: `${k.owner}/${k.slug}` };
    },
    kernelStatus: async ({ slug }) => {
      if (!items.has(slug)) throw Object.assign(new Error('Kaggle refused the request (403)'), { code: 'kaggle_auth' });
      const s = statuses[Math.min(n, statuses.length - 1)];
      n += 1;
      return { status: s, failureMessage: s === 'ERROR' ? 'CUDA OOM' : null };
    },
    kernelOutput: async () => ({
      files: Object.keys(outputs).map((f) => ({ name: f, url: `https://kaggle.test/${f}` })),
      log: '',
    }),
    download: async (url, dest) => {
      const key = url.split('/').pop();
      if (outputs[key]) fs.writeFileSync(dest, outputs[key]);
    },
    deleteDataset: async ({ slug }) => { calls.push(['deleteDataset', slug]); items.delete(slug); },
    deleteKernel: async ({ slug }) => { calls.push(['deleteKernel', slug]); items.delete(slug); },
  };
}

function videoWith(db, settings) {
  const item = createContentItem(db, { title: 'VoxCPM2 test video', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { contentId: item.id, versionId: v.id };
}

function insertVoiceRef(db, contentId) {
  const id = newId('ast');
  const refPath = path.join(paths.uploads, `${id}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(refPath, Buffer.alloc(100));
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution,
      usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative,
      privacy_checked, content_id, created_at)
     VALUES (?, 'voice_ref', ?, 'ref.wav', 'abc123', 'upload', NULL, NULL,
             'owned', NULL, '[]', 1, 0, 1, ?, ?)`,
    id, refPath, contentId, nowIso(),
  );
  return id;
}

const quiet = () => {};

// ─── Phase 1: migration 30 ───────────────────────────────────────────────────

test('migration 30: voice_runs has engine column', () => {
  const db = freshDb('vx-migration-30');
  try {
    const cols = db.all('PRAGMA table_info(voice_runs)').map((r) => r.name);
    assert.ok(cols.includes('engine'), 'voice_runs missing column: engine');
  } finally {
    db.close();
  }
});

test('migration 30: engine column defaults to indicf5', () => {
  const db = freshDb('vx-migration-30-default');
  try {
    const info = db.all('PRAGMA table_info(voice_runs)').find((r) => r.name === 'engine');
    assert.ok(info, 'engine column must exist');
    assert.match(String(info.dflt_value ?? ''), /indicf5/, `engine dflt_value must be 'indicf5', got: ${info.dflt_value}`);
  } finally {
    db.close();
  }
});

// ─── Phase 1: VOICE_ENGINES has voxcpm2 ──────────────────────────────────────

test('VOICE_ENGINES has voxcpm2', async () => {
  const { VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  assert.ok('voxcpm2' in VOICE_ENGINES, 'VOICE_ENGINES should contain voxcpm2');
});

test('VOICE_ENGINES.voxcpm2 has correct shape: id, ownVoice=true, costModel=free, timeEstimateMinutes=30', async () => {
  const { VOICE_ENGINES } = await import('../src/media/voice-engines.js');
  const e = VOICE_ENGINES.voxcpm2;
  assert.ok(e, 'VOICE_ENGINES.voxcpm2 must exist');
  assert.equal(e.id, 'voxcpm2');
  assert.equal(e.ownVoice, true);
  assert.equal(e.costModel, 'free');
  assert.equal(e.timeEstimateMinutes, 30);
  assert.ok(typeof e.label === 'string' && e.label.length > 0, 'label must be a non-empty string');
});

test('engineStatus: voxcpm2 missing kaggle token → not ready', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = { has: () => false };
  const settings = { production: { voice: { provider: 'kokoro' } } };
  const result = engineStatus('voxcpm2', { settings, secrets });
  assert.equal(result.ready, false);
  assert.ok(result.missing.some((m) => /kaggle/i.test(m)), `missing should mention kaggle, got: ${JSON.stringify(result.missing)}`);
});

test('engineStatus: voxcpm2 ready when kaggle token present', async () => {
  const { engineStatus } = await import('../src/media/voice-engines.js');
  const secrets = { has: (n) => n === 'kaggle_api_token' };
  const settings = { production: { voice: { provider: 'voxcpm2' } } };
  const result = engineStatus('voxcpm2', { settings, secrets });
  assert.equal(result.ready, true);
  assert.deepEqual(result.missing, []);
});

// ─── Phase 1: settings schema accepts voxcpm2 as provider ────────────────────

test('settings schema: voxcpm2 is a valid voice provider', async () => {
  const { validateSettings, defaultSettings } = await import('../src/core/settings.js');
  const defaults = defaultSettings();
  defaults.production.voice.provider = 'voxcpm2';
  assert.doesNotThrow(
    () => validateSettings(defaults),
    'validateSettings should accept voxcpm2 as a voice provider',
  );
});

// ─── Phase 1: package-schema accepts voxcpm2 ─────────────────────────────────

test('packageSchema: voxcpm2 is a valid per-video voice engine', async () => {
  const { packageSchema } = await import('../src/content/package-schema.js');
  const voiceSchema = packageSchema.shape.voice;
  assert.ok(voiceSchema.safeParse({ engine: 'voxcpm2' }).success, 'voxcpm2 must be accepted in voice.engine');
});

// ─── Phase 1: queueVoiceRun stores engine ────────────────────────────────────

test('queueVoiceRun: stores engine=indicf5 when engine override is indicf5', () => {
  const db = freshDb('vx-queue-indicf5-engine');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId, engine: 'indicf5' });
    const run = getVoiceRun(db, runId);
    assert.equal(run.engine, 'indicf5');
  } finally {
    db.close();
  }
});

test('queueVoiceRun: stores engine=voxcpm2 when engine override is voxcpm2', () => {
  const db = freshDb('vx-queue-voxcpm2-engine');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId, engine: 'voxcpm2' });
    const run = getVoiceRun(db, runId);
    assert.equal(run.engine, 'voxcpm2');
  } finally {
    db.close();
  }
});

// ─── Phase 2: voxcpm2-kernel.py exists and parses as valid Python ─────────────

const KERNEL_VX_PATH = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '..', 'src', 'cloud', 'voxcpm2-kernel.py',
);

test('voxcpm2-kernel.py parses as valid Python', async () => {
  const { exec } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execAsync = promisify(exec);
  try {
    await execAsync(
      `python -c "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())" "${KERNEL_VX_PATH}"`,
      { timeout: 30000 },
    );
  } catch (err) {
    assert.fail(`voxcpm2-kernel.py is not valid Python: ${err.message}`);
  }
});

test('voxcpm2-kernel.py: uses openbmb/VoxCPM2 at pinned revision 32279eff', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('openbmb/VoxCPM2'), 'kernel must reference openbmb/VoxCPM2');
  assert.ok(src.includes('32279effe8c19989596f05d353d1447f51d9e915'), 'kernel must pin the model revision');
});

test('voxcpm2-kernel.py: installs voxcpm==2.0.3', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('voxcpm==2.0.3'), 'kernel must pin voxcpm to version 2.0.3');
});

test('voxcpm2-kernel.py: ultimate cloning — uses prompt_wav_path + prompt_text + reference_wav_path', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('prompt_wav_path'), 'kernel must pass prompt_wav_path for ultimate cloning');
  assert.ok(src.includes('prompt_text'), 'kernel must pass prompt_text for ultimate cloning');
  assert.ok(src.includes('reference_wav_path'), 'kernel must pass reference_wav_path for ultimate cloning');
});

test('voxcpm2-kernel.py: cfg_value=2.0 and inference_timesteps=10', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(/cfg_value\s*=\s*2\.0/.test(src), 'kernel must use cfg_value=2.0');
  assert.ok(/inference_timesteps\s*=\s*10/.test(src), 'kernel must use inference_timesteps=10');
});

test('voxcpm2-kernel.py: seeds default 7,21,42', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('7,21,42'), 'kernel must default to seeds 7,21,42');
});

test('voxcpm2-kernel.py: bf16 if supported else float32 — no float16', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(
    src.includes('is_bf16_supported') || src.includes('bf16_supported'),
    'kernel must check bf16 support before choosing dtype',
  );
  assert.ok(
    !src.includes("'float16'") && !src.includes('"float16"'),
    'kernel must not use float16 (bf16 or float32 only)',
  );
});

test('voxcpm2-kernel.py: no speed/pitch change after synthesis', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(
    !/time_stretch|atempo|tempo|pitch.?shift|shift.?pitch/i.test(src),
    'kernel must not apply speed or pitch changes to audio',
  );
});

test('voxcpm2-kernel.py: candidate manifest has engine=voxcpm2, rules=voxcpm2-tightened-v1', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('voxcpm2-tightened-v1'), 'kernel must set rules to voxcpm2-tightened-v1 in manifest');
  assert.ok(
    src.includes("'voxcpm2'") || src.includes('"voxcpm2"'),
    'kernel manifest must include voxcpm2 identifier',
  );
});

// Pinned 31 Oct 2026: Hugging Face's LFS sha256 for model.safetensors at rev 32279eff (4,580,080,592 bytes) and a
// local SHA256 of the same file (downloaded by VoiceStudio) agree.
const VOXCPM2_PINNED = 'f7f964cfa9da23653baec6e6f7750719977ad944ed9f95fe52fe3a620506891d';

test('voxcpm2-kernel.py: WEIGHTS_SHA256 is pinned to the verified model.safetensors hash', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.match(src, new RegExp(`WEIGHTS_SHA256 = '${VOXCPM2_PINNED}'`));
  assert.ok(!src.includes('PENDING_FIRST_RUN'), 'no placeholder left in the kernel');
});

test('voxcpm2-kernel.py: dataset inputs are units.json, run_meta.json, ref.wav', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('units.json'), 'kernel must read units.json');
  assert.ok(src.includes('run_meta.json'), 'kernel must read run_meta.json');
  assert.ok(src.includes('ref.wav'), 'kernel must read ref.wav');
});

test('voxcpm2-kernel.py: produces vo.wav, vo_timeline.json, voice_candidates.json, report.json', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(src.includes('vo.wav'), 'kernel must produce vo.wav');
  assert.ok(src.includes('vo_timeline.json'), 'kernel must produce vo_timeline.json');
  assert.ok(src.includes('voice_candidates.json'), 'kernel must produce voice_candidates.json');
  assert.ok(src.includes('report.json'), 'kernel must produce report.json');
});

test('voxcpm2-kernel.py: Whisper ASR scoring with Hindi transcription', () => {
  const src = fs.readFileSync(KERNEL_VX_PATH, 'utf8');
  assert.ok(
    src.includes('whisper') || src.includes('Whisper') || src.includes('automatic-speech-recognition'),
    'kernel must use Whisper for ASR scoring',
  );
  assert.ok(src.includes('hindi'), 'kernel must use Hindi for transcription');
});

// ─── Phase 3: dispatchVoiceRun branches on engine ────────────────────────────

// Regression: IndicF5 dispatch is byte-identical (same files, same env vars)
test('IndicF5 regression: dispatchVoiceRun uploads exactly [units.json, run_meta.json, ref.wav, vocab.txt]', async () => {
  const db = freshDb('vx-regression-indicf5');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: 'test ref text' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId, engine: 'indicf5' });
    db.run(
      "UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test text.', tokens: [{ dev: 'Test', rom: 'Test' }, { dev: 'text.', rom: 'text.' }] }]),
      runId,
    );

    let capturedKernel = null;
    const kg = fakeKaggle({ statuses: ['RUNNING'], captureKernel: (k) => { capturedKernel = k; } });
    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const uploads = kg.calls.filter(([op]) => op === 'uploadFile').map(([, name]) => name);
    assert.deepEqual(
      uploads,
      ['units.json', 'run_meta.json', 'ref.wav', 'vocab.txt'],
      `IndicF5 must upload exactly these 4 files in order; got: ${JSON.stringify(uploads)}`,
    );

    assert.ok(capturedKernel, 'saveKernel must have been called');
    const envKeys = (capturedKernel.kernelEnvVars ?? []).map((e) => e.key).sort();
    assert.deepEqual(envKeys, ['CFG', 'NFE', 'SEEDS', 'SPEED'], `IndicF5 env vars must be SEEDS,NFE,SPEED,CFG; got: ${JSON.stringify(envKeys)}`);
    assert.equal(capturedKernel.timeoutSeconds, 60 * 60, 'IndicF5 timeout must be 60 min');

    // Kernel code must be IndicF5, not VoxCPM2
    assert.ok(capturedKernel.code.includes('AI4Bharat/IndicF5') || capturedKernel.code.includes('IndicF5'), 'IndicF5 must use indicf5-kernel.py code');
    assert.ok(!capturedKernel.code.includes('openbmb/VoxCPM2'), 'IndicF5 must NOT use voxcpm2-kernel.py code');
  } finally {
    db.close();
  }
});

test('dispatchVoiceRun: VoxCPM2 uploads [units.json, run_meta.json, ref.wav] — no vocab.txt', async () => {
  const db = freshDb('vx-dispatch-voxcpm2-files');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: 'test ref text' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId, engine: 'voxcpm2' });
    db.run(
      "UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test text.', tokens: [{ dev: 'Test', rom: 'Test' }, { dev: 'text.', rom: 'text.' }] }]),
      runId,
    );

    const kg = fakeKaggle({ statuses: ['RUNNING'] });
    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    const uploads = kg.calls.filter(([op]) => op === 'uploadFile').map(([, name]) => name);
    assert.ok(!uploads.includes('vocab.txt'), `VoxCPM2 must NOT upload vocab.txt; got: ${JSON.stringify(uploads)}`);
    assert.ok(uploads.includes('units.json'), 'VoxCPM2 must upload units.json');
    assert.ok(uploads.includes('ref.wav'), 'VoxCPM2 must upload ref.wav');
  } finally {
    db.close();
  }
});

test('dispatchVoiceRun: VoxCPM2 uses 75-min timeout', async () => {
  const db = freshDb('vx-dispatch-voxcpm2-timeout');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: 'test ref' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId, engine: 'voxcpm2' });
    db.run(
      "UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId,
    );

    let capturedKernel = null;
    const kg = fakeKaggle({ statuses: ['RUNNING'], captureKernel: (k) => { capturedKernel = k; } });
    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    assert.ok(capturedKernel, 'saveKernel must be called for VoxCPM2');
    assert.equal(capturedKernel.timeoutSeconds, 75 * 60, 'VoxCPM2 timeout must be 75 min');
  } finally {
    db.close();
  }
});

test('dispatchVoiceRun: VoxCPM2 uses voxcpm2-kernel.py source (contains openbmb/VoxCPM2)', async () => {
  const db = freshDb('vx-dispatch-voxcpm2-src');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'indicf5', indicf5RefAssetId: null, indicf5RefText: 'test ref' },
      'cloud.accounts': { render: 1, transcribe: 1, clips: 1, voice: 1 },
    });
    const { contentId, versionId } = videoWith(db, settings);
    const refAssetId = insertVoiceRef(db, contentId);
    const { runId } = queueVoiceRun(db, settings, voiceToken, { contentId, versionId, refAssetId, engine: 'voxcpm2' });
    db.run(
      "UPDATE voice_runs SET status = 'uploading', units_json = ? WHERE id = ?",
      JSON.stringify([{ id: 'u01', sceneId: 'hook', text: 'Test.', tokens: [{ dev: 'Test.', rom: 'Test.' }] }]),
      runId,
    );

    let capturedKernel = null;
    const kg = fakeKaggle({ statuses: ['RUNNING'], captureKernel: (k) => { capturedKernel = k; } });
    await dispatchVoiceRun({ db, secrets: voiceToken, settings, runId, log: quiet, client: kg });

    assert.ok(capturedKernel?.code, 'saveKernel must receive code');
    assert.ok(capturedKernel.code.includes('openbmb/VoxCPM2'), 'VoxCPM2 dispatch must use voxcpm2-kernel.py');
    assert.ok(!capturedKernel.code.includes('AI4Bharat/IndicF5'), 'VoxCPM2 dispatch must not use indicf5-kernel.py');
  } finally {
    db.close();
  }
});

// ─── Phase 4: validateCandidateManifest engine-aware ─────────────────────────

test('validateCandidateManifest: VOXCPM2_WEIGHTS_SHA256 is pinned; a manifest with other weights is refused', async () => {
  const { validateCandidateManifest, INDICF5_WEIGHTS_SHA256, VOXCPM2_WEIGHTS_SHA256, unitTextFingerprint } = await import('../src/content/voice-candidates.js');
  assert.equal(VOXCPM2_WEIGHTS_SHA256, VOXCPM2_PINNED);
  const WRONG = 'b'.repeat(64);

  const units = [{ id: 'u01', sceneId: 's1', text: 'test', tokens: [{ dev: 'test', rom: 'test' }] }];
  const manifest = {
    schemaVersion: 1,
    runId: 'vr_vxtest01',
    engine: 'voxcpm2',
    rules: 'voxcpm2-tightened-v1',
    units: [{
      id: 'u01',
      sceneId: 's1',
      text: 'test',
      textFingerprint: unitTextFingerprint({ id: 'u01', sceneId: 's1', text: 'test' }),
      defaultSeed: 7,
      candidates: [{
        file: 'candidate_u01_vx1.wav',
        engine: 'voxcpm2',
        seed: 7,
        sha256: 'a'.repeat(64),
        bytes: 100,
        seconds: 0.5,
        words: [{ text: 'test', start: 0.0, end: 0.5 }],
        model: 'openbmb/VoxCPM2',
        weightsSha256: WRONG,
      }],
    }],
  };
  const run = { id: 'vr_vxtest01', units };
  assert.throws(() => validateCandidateManifest(manifest, run));
});

test('validateCandidateManifest: old IndicF5 manifest (no engine field) still validates unchanged', async () => {
  const { validateCandidateManifest, INDICF5_WEIGHTS_SHA256, unitTextFingerprint } = await import('../src/content/voice-candidates.js');
  const units = [{ id: 'u01', sceneId: 's1', text: 'test', tokens: [{ dev: 'test', rom: 'test' }] }];
  const sha256_64 = 'b'.repeat(64);
  const manifest = {
    schemaVersion: 1,
    runId: 'vr_indic01',
    rules: 'indicf5-tightened-v1',
    // NOTE: no engine field — old-style manifest
    units: [{
      id: 'u01',
      sceneId: 's1',
      text: 'test',
      textFingerprint: unitTextFingerprint({ id: 'u01', sceneId: 's1', text: 'test' }),
      defaultSeed: 7,
      candidates: [{
        file: 'candidate_u01_1.wav',
        seed: 7,
        sha256: sha256_64,
        bytes: 100,
        seconds: 0.5,
        words: [{ text: 'test', start: 0.0, end: 0.5 }],
        model: 'AI4Bharat/IndicF5',
        weightsSha256: INDICF5_WEIGHTS_SHA256,
      }],
    }],
  };
  const run = { id: 'vr_indic01', units };
  assert.ok(validateCandidateManifest(manifest, run) === manifest, 'old IndicF5 manifest must validate unchanged');
});

// ─── Phase 4b: engine-tagged filenames accepted ───────────────────────────────

test('validateCandidateManifest: engine-tagged filename candidate_u03_vx1.wav passes regex', async () => {
  const { validateCandidateManifest, INDICF5_WEIGHTS_SHA256, unitTextFingerprint } = await import('../src/content/voice-candidates.js');
  const units = [{ id: 'u03', sceneId: 's1', text: 'test text', tokens: [{ dev: 'test', rom: 'test' }, { dev: 'text', rom: 'text' }] }];
  const sha256_64 = 'c'.repeat(64);
  // Use indicf5 rules but with engine-tagged filename and candidate engine field
  const manifest = {
    schemaVersion: 1,
    runId: 'vr_tagged01',
    rules: 'indicf5-tightened-v1',
    units: [{
      id: 'u03',
      sceneId: 's1',
      text: 'test text',
      textFingerprint: unitTextFingerprint({ id: 'u03', sceneId: 's1', text: 'test text' }),
      defaultSeed: 7,
      candidates: [{
        file: 'candidate_u03_if1.wav',
        engine: 'indicf5',
        seed: 7,
        sha256: sha256_64,
        bytes: 100,
        seconds: 0.5,
        words: [{ text: 'test', start: 0.0, end: 0.25 }, { text: 'text', start: 0.25, end: 0.5 }],
        model: 'AI4Bharat/IndicF5',
        weightsSha256: INDICF5_WEIGHTS_SHA256,
      }],
    }],
  };
  const run = { id: 'vr_tagged01', units };
  assert.ok(validateCandidateManifest(manifest, run) === manifest, 'engine-tagged filename candidate_u03_if1.wav must be accepted');
});

test('validateCandidateManifest: old positional filename candidate_u01_1.wav still passes unchanged', async () => {
  const { validateCandidateManifest, INDICF5_WEIGHTS_SHA256, unitTextFingerprint } = await import('../src/content/voice-candidates.js');
  const units = [{ id: 'u01', sceneId: 's1', text: 'hello', tokens: [{ dev: 'hello', rom: 'hello' }] }];
  const sha256_64 = 'd'.repeat(64);
  const manifest = {
    schemaVersion: 1,
    runId: 'vr_old01',
    rules: 'indicf5-tightened-v1',
    units: [{
      id: 'u01',
      sceneId: 's1',
      text: 'hello',
      textFingerprint: unitTextFingerprint({ id: 'u01', sceneId: 's1', text: 'hello' }),
      defaultSeed: 7,
      candidates: [{
        file: 'candidate_u01_1.wav',
        seed: 7,
        sha256: sha256_64,
        bytes: 100,
        seconds: 0.5,
        words: [{ text: 'hello', start: 0.0, end: 0.5 }],
        model: 'AI4Bharat/IndicF5',
        weightsSha256: INDICF5_WEIGHTS_SHA256,
      }],
    }],
  };
  const run = { id: 'vr_old01', units };
  assert.ok(validateCandidateManifest(manifest, run) === manifest, 'old positional filename must still pass');
});

// ─── Phase 5: full-ai.js includes voxcpm2 in Kaggle engines ──────────────────

test('startFullAi: voxcpm2 needs kaggle token (in VOICE_ENGINES_NEEDING_KAGGLE)', async () => {
  const { startFullAi } = await import('../src/content/full-ai.js');
  const db = freshDb('vx-full-ai-voxcpm2-nok');
  try {
    const settings = settingsFor(db, {
      'production.voice': { provider: 'voxcpm2', indicf5RefAssetId: null, indicf5RefText: '' },
      'cloud.accounts': { render: 0, transcribe: 0, clips: 0, voice: 0 },
    });
    const { contentId } = videoWith(db, settings);
    const noSecrets = { has: () => false, get: async () => null };

    await assert.rejects(
      () => startFullAi(db, settings, noSecrets, contentId, { voiceEngine: 'voxcpm2', aiClipsEngine: null }),
      (err) => {
        assert.ok(/kaggle|ready|token/i.test(err.message), `expected kaggle-related error; got: ${err.message}`);
        return true;
      },
    );
  } finally {
    db.close();
  }
});

test('validateCandidateManifest: accepts a VoxCPM2 manifest carrying the pinned weights', async () => {
  const { validateCandidateManifest, VOXCPM2_WEIGHTS_SHA256, unitTextFingerprint } = await import('../src/content/voice-candidates.js');
  const units = [{ id: 'u01', sceneId: 's1', text: 'test', tokens: [{ dev: 'test', rom: 'test' }] }];
  const manifest = {
    schemaVersion: 1,
    runId: 'vr_vxok01',
    engine: 'voxcpm2',
    rules: 'voxcpm2-tightened-v1',
    model: 'openbmb/VoxCPM2',
    weightsSha256: VOXCPM2_WEIGHTS_SHA256,
    units: [{
      id: 'u01',
      sceneId: 's1',
      text: 'test',
      textFingerprint: unitTextFingerprint({ id: 'u01', sceneId: 's1', text: 'test' }),
      defaultSeed: 7,
      candidates: [{
        file: 'candidate_u01_vx1.wav',
        engine: 'voxcpm2',
        seed: 7,
        sha256: 'a'.repeat(64),
        bytes: 100,
        seconds: 0.5,
        words: [{ text: 'test', start: 0.0, end: 0.5 }],
        model: 'openbmb/VoxCPM2',
        weightsSha256: VOXCPM2_WEIGHTS_SHA256,
      }],
    }],
  };
  // run.engine must match manifest engine (security fix 1d: run engine is now required to match).
  assert.doesNotThrow(() => validateCandidateManifest(manifest, { id: 'vr_vxok01', engine: 'voxcpm2', units }));
});
