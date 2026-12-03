// Phase 6 — riso voice security tests.
// Modelled on test/voxcpm2-security.test.js.
// TDD: written before the implementation; each test names a security property.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';

// ─── NETWORK GUARD: block all outgoing network calls in this test suite ───────
// Any real Kaggle API call or HTTP request will throw immediately.
// This protects against tests that accidentally use the real Kaggle client.
globalThis.fetch = () => { throw new Error('network blocked in tests: use a fake client instead of the real Kaggle API'); };
https.request = () => { throw new Error('network blocked in tests (node:https): use a fake client instead of the real Kaggle API'); };
// ─────────────────────────────────────────────────────────────────────────────
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { LAPTOP_ONLY_JOBS } from '../src/web/phone.js';
import { activeVoiceRunCount, slotsAvailable } from '../src/riso/voice/slots.js';
import { queueRisoVoiceRun, cancelRisoVoiceRun, getRisoVoiceRun, savedKaggleOwners } from '../src/riso/voice/launch.js';
import { dispatchRisoVoiceRun } from '../src/riso/voice/dispatch.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { pollRisoVoiceRun } from '../src/riso/voice/poll.js';
import { collectRisoVoiceTakes, TAKES_ALLOW_RE, validateTakeFileName } from '../src/riso/voice/collect.js';
import { NON_IDEMPOTENT, ASK_AGAIN_ONLY } from '../src/jobs/queue.js';
import { updateSettings, getSettings } from '../src/core/settings.js';
import { createRouter, fail as httpFail } from '../src/web/http.js';
import { registerRiso } from '../src/web/api-riso.js';
import { Readable, Writable } from 'node:stream';
// Note: voice.dialog.js (LOW 13 / H2) is a browser-only module (imports dom.js which reads document).
// Its placeholder logic is covered by code review; a JSDOM-based test can be added in the browser suite.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const KERNEL_PATH = path.join(ROOT, 'src', 'cloud', 'voxcpm2-takes-kernel.py');
const MIN = 60_000;

// ─── helpers ─────────────────────────────────────────────────────────────────

function risoSettings(overrides = {}) {
  return {
    risoReels: {
      enabled: true,
      maxKaggleVoiceRuns: 2,
      defaultSeeds: [7, 21, 42, 3],
      voiceRunMinutes: 150,
      ...overrides,
    },
  };
}

/** Minimal fake secrets that say slot 1 token is saved and known.
 *  Each slot gets a DISTINCT token so tests can verify which slot was used. */
function fakeSecrets(savedOwner = 'grvpal1') {
  const known = savedOwner ? { 1: { owner: savedOwner, checkedAt: nowIso() } } : {};
  return {
    has: (key) => key === 'kaggle_api_token' || key === 'kaggle_api_token_2',
    // Slot 1 → 'FAKE-TOKEN-SLOT1'; slot 2 → 'FAKE-TOKEN-SLOT2'.
    get: async (key) => key === 'kaggle_api_token' ? 'FAKE-TOKEN-SLOT1' : 'FAKE-TOKEN-SLOT2',
    _known: known,
  };
}

/** Insert a fake episode, voice step, and optionally a riso_voice_run row. */
function insertEpisodeAndStep(db, { status = 'queued', runStatus = null } = {}) {
  const episodeId = newId('ep');
  const stepId = newId('rs');
  const now = nowIso();
  db.run(
    `INSERT INTO riso_episodes (id, reel_rel, series, number, title, manifest_sha, created_at, updated_at)
     VALUES (?, 'ai-moe-ep7', 'ai-andar-se', 7, 'Test', 'sha_x', ?, ?)`,
    episodeId, now, now,
  );
  db.run(
    `INSERT INTO riso_steps (id, episode_id, kind, status, input_key, created_at, updated_at)
     VALUES (?, ?, 'voice', ?, 'key_x', ?, ?)`,
    stepId, episodeId, status, now, now,
  );
  let runId = null;
  if (runStatus) {
    runId = newId('rvr');
    db.run(
      `INSERT INTO riso_voice_runs (id, episode_id, step_id, status, seeds_json, units_sha, run_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      runId, episodeId, stepId, runStatus, '[7,21,42,3]', 'sha_u',
      `asm-riso-${runId.toLowerCase().replace(/_/g, '-')}`, now, now,
    );
  }
  return { episodeId, stepId, runId };
}

/** Fake Kaggle client for tests. Tracks calls and can inject errors. */
function fakeKaggle({ whoamiOwner = 'grvpal1', kernelStatus = 'RUNNING', kernelStatusError = null, saveKernelError = null } = {}) {
  const calls = [];
  return {
    calls,
    whoami: async () => { calls.push('whoami'); return whoamiOwner; },
    uploadFile: async (_, name) => { calls.push(`upload:${name}`); return `tok-${name}`; },
    createDataset: async (opts) => { calls.push(`createDataset:${opts.slug}`); },
    saveKernel: async (opts) => {
      calls.push(`saveKernel:${opts.slug}`);
      if (saveKernelError) throw saveKernelError;
      return { ref: `${whoamiOwner}/${opts.slug}` };
    },
    kernelStatus: async ({ slug }) => {
      calls.push(`kernelStatus:${slug}`);
      if (kernelStatusError) throw kernelStatusError;
      return { status: kernelStatus };
    },
    kernelOutput: async () => { calls.push('kernelOutput'); return { files: [], log: '' }; },
    // Capture the cap argument so tests can assert it.
    download: async (url, dest, cap) => { calls.push(`download:${path.basename(dest)}:cap=${cap}`); fs.writeFileSync(dest, 'fake'); },
    deleteDataset: async ({ slug }) => { calls.push(`deleteDataset:${slug}`); },
    deleteKernel: async ({ slug }) => { calls.push(`deleteKernel:${slug}`); },
    // For cleanup verification: returns null by default (dataset deleted).
    datasetStatus: async ({ slug }) => { calls.push(`datasetStatus:${slug}`); return null; },
    kernelStatusRaw: async ({ slug }) => { calls.push(`kernelStatusRaw:${slug}`); return null; },
  };
}

// ─── Kernel copy ─────────────────────────────────────────────────────────────

test('voxcpm2-takes-kernel: pinned revision line is present', () => {
  const content = fs.readFileSync(KERNEL_PATH, 'utf8');
  assert.match(content, /MODEL_REV\s*=\s*['"]32279effe8c19989596f05d353d1447f51d9e915['"]/, 'MODEL_REV must be the pinned revision');
  assert.match(content, /# Pinned model revision:/, 'header must name the pinned model revision');
});

test('voxcpm2-takes-kernel: source sha256 header present and body bytes match (M6)', () => {
  const SOURCE_SHA256 = 'a44ded4811694962efe89e606b38ffad3de8d641cf318d28e278cb473adcb4b1';
  const buf = fs.readFileSync(KERNEL_PATH);
  // No BOM: first byte must not be EF BB BF.
  assert.ok(!(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), 'kernel file must not have a UTF-8 BOM');
  // Skip 4 header lines to find the body start.
  let lines = 0, i = 0;
  while (i < buf.length && lines < 4) { if (buf[i++] === 0x0a) lines++; }
  const bodyHash = crypto.createHash('sha256').update(buf.slice(i)).digest('hex');
  assert.equal(bodyHash, SOURCE_SHA256, 'kernel body bytes must exactly match the pinned source sha256');
});

// ─── Allow-list ───────────────────────────────────────────────────────────────

test('TAKES_ALLOW_RE: allows expected file names', () => {
  const ok = ['asr.json', 'report.json', 'run.log', 'v_u01_s7.wav', 'v_unit_42_s42.wav', 'v_A_B_C_s1.wav'];
  for (const name of ok) assert.ok(TAKES_ALLOW_RE.test(name), `expected '${name}' to pass`);
});

test('TAKES_ALLOW_RE: rejects unsafe file names', () => {
  const bad = ['../evil.sh', '/etc/passwd', 'evil.py', 'vo.wav', 'vo_timeline.json', 'v_.wav', ''];
  for (const name of bad) assert.ok(!TAKES_ALLOW_RE.test(name), `expected '${name}' to fail`);
});

// ─── validateTakeFileName ─────────────────────────────────────────────────────

test('validateTakeFileName: ../ is refused', () => {
  assert.throws(() => validateTakeFileName('../evil.sh'), /path separator/);
});

test('validateTakeFileName: absolute path is refused', () => {
  assert.throws(() => validateTakeFileName('/etc/passwd'), /absolute path/);
});

test('validateTakeFileName: Windows absolute path is refused', () => {
  assert.throws(() => validateTakeFileName('C:\\secrets.txt'), /path separator/);
});

test('validateTakeFileName: file not in allow-list is refused', () => {
  assert.throws(() => validateTakeFileName('evil.exe'), /allow-list/);
  assert.throws(() => validateTakeFileName('vo.wav'), /allow-list/);
});

test('validateTakeFileName: valid names pass', () => {
  assert.equal(validateTakeFileName('asr.json'), 'asr.json');
  assert.equal(validateTakeFileName('v_u01_s7.wav'), 'v_u01_s7.wav');
});

// ─── Slot limit ───────────────────────────────────────────────────────────────

test('slot limit: refuses when both voice tables are at max', () => {
  const db = freshDb('rvs-slot');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets();

  // Fill both slots from voice_runs (content voice).
  for (let i = 0; i < 2; i++) {
    const id = newId('vr');
    const now = nowIso();
    db.run(
      "INSERT INTO voice_runs (id, content_id, version_id, status, ref_asset_id, units_json, engine, created_at, updated_at) VALUES (?, ?, ?, 'running', NULL, '[]', 'voxcpm2', ?, ?)",
      id, newId('ci'), newId('cv'), now, now,
    );
  }

  const count = activeVoiceRunCount(db);
  assert.equal(count, 2);
  assert.equal(slotsAvailable(db, settings), false);
  db.close();
});

test('slot limit: queueRisoVoiceRun throws kaggle_slots_full when no slots', () => {
  const db = freshDb('rvs-slot-q');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 1 } });
  const secrets = fakeSecrets();

  // Fill the one slot.
  const { episodeId, stepId } = insertEpisodeAndStep(db, { status: 'done', runStatus: 'running' });

  try {
    queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [] });
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.code, 'kaggle_slots_full');
  } finally {
    db.close();
  }
});

// ─── Token / account checks ───────────────────────────────────────────────────

test('account not saved is refused', () => {
  const db = freshDb('rvs-acct');
  // Write known owners to the settings table (slot 1 = grvpal1 only).
  const now = nowIso();
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)",
    JSON.stringify({ 1: { owner: 'grvpal1', checkedAt: now } }), now,
  );
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets('grvpal1');
  const { episodeId, stepId } = insertEpisodeAndStep(db);

  try {
    queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [], account: 'stranger' });
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.code, 'kaggle_account_not_saved');
    // The error message must NOT contain any token value.
    assert.ok(!String(err.message).includes('FAKE-TOKEN'), 'error must not contain token value');
  } finally {
    db.close();
  }
});

test('account is never auto-picked: owner is not set at queue time', () => {
  // RED before fix: queueRisoVoiceRun auto-picked from savedKaggleOwners → owner could be set
  // to slot 2 (brother's account) silently.
  const db = freshDb('rvs-nopick');
  const now = nowIso();
  // Write two known owners: grvpal1 (slot 1) and elder (slot 2).
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)",
    JSON.stringify({ 1: { owner: 'grvpal1', checkedAt: now }, 2: { owner: 'elder', checkedAt: now } }), now,
  );
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets(); // both slots have tokens
  const { episodeId } = insertEpisodeAndStep(db);

  // No account specified → dispatch learns it via whoami (not set at queue time).
  const result = queueRisoVoiceRun(db, settings, secrets, { episodeId, units: [] });
  const run = getRisoVoiceRun(db, result.runId);
  // owner at queue time must be null — never auto-assigned to either account.
  assert.equal(run.owner, null, 'owner must not be auto-assigned at queue time');
  // step must reference this run.
  assert.equal(run.step_id, result.stepId, 'run must reference its step');
  db.close();
});

test('no saved token for slot 1 is refused when no account given', () => {
  const db = freshDb('rvs-notoken');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  // No token saved.
  const secrets = { has: () => false, get: async () => { throw new Error('no token'); } };
  const { episodeId, stepId } = insertEpisodeAndStep(db);

  try {
    queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [] });
    assert.fail('should have thrown');
  } catch (err) {
    assert.equal(err.code, 'kaggle_token_missing');
  } finally {
    db.close();
  }
});

// ─── No token in logs/errors/responses ───────────────────────────────────────

test('no token value appears in run error message', async () => {
  // RED before fix: an error handler might echo the error which included the token value.
  // Test WITHOUT a provided client so secrets.get() is called and the token passes through make().
  const db = freshDb('rvs-tokenlog');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const logs = [];
  // Use make to simulate auth failure after get() so the token is "in flight".
  const fakeSecretsTL = {
    has: (k) => k === 'kaggle_api_token',
    get: async () => 'SUPER-SECRET-TOKEN-VALUE',
    _known: { 1: { owner: 'grvpal1', checkedAt: nowIso() } },
  };
  const fakeMakeTL = ({ token }) => ({
    whoami: async () => { throw Object.assign(new Error(`Forbidden token=${token}`), { code: 'kaggle_auth' }); },
    uploadFile: async () => { throw new Error('never'); },
  });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecretsTL, settings, runId, log: (m) => logs.push(m), make: fakeMakeTL });
  const run = getRisoVoiceRun(db, runId);
  const allText = JSON.stringify({ logs, error: run?.error ?? '' });
  // The token value must not appear anywhere.
  assert.ok(!allText.includes('SUPER-SECRET-TOKEN-VALUE'), 'token value must not appear in logs or error');
  db.close();
});

// ─── Run name validation ──────────────────────────────────────────────────────

test('run name is unique and URL-safe', () => {
  const db = freshDb('rvs-runname');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets();
  const { episodeId, stepId } = insertEpisodeAndStep(db);

  const result = queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [] });
  const run = getRisoVoiceRun(db, result.runId);
  assert.match(run.run_name, /^asm-riso-[a-z0-9-]+$/, 'run_name must be URL-safe and start with asm-riso-');
  db.close();
});

// ─── GPU busy retry ladder ────────────────────────────────────────────────────

test('GPU busy: re-enqueues dispatch with exponential back-off', async () => {
  const db = freshDb('rvs-gpu');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });

  // Update the run with owner so dispatch skips the whoami call path.
  // Set units_sha to match what's on disk (sha_u is a placeholder; NOT NULL constraint).
  const gpuSha = crypto.createHash('sha256').update(JSON.stringify([{id:'u01', text:'hello'}])).digest('hex');
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1', dataset_ref = 'grvpal1/riso-takes-test', units_sha = ? WHERE id = ?", gpuSha, runId);

  // Minimal fixtures so dispatch can pass the filesystem checks.
  const dispatchWorkDir = path.join(paths.tmp, `rvs-gpu-wdir-${runId}`);
  const refDir = path.join(dispatchWorkDir, 'voice', 'ref');
  fs.mkdirSync(refDir, { recursive: true });
  fs.writeFileSync(path.join(refDir, 'ref_plus.wav'), Buffer.alloc(0));
  fs.writeFileSync(path.join(refDir, 'ref_text.txt'), 'test reference text');
  const dispatchReelsRoot = path.join(paths.tmp, `rvs-gpu-rr-${runId}`);
  const unitsDir = path.join(dispatchReelsRoot, 'ai-moe-ep7', 'voice', 'job-inputs');
  fs.mkdirSync(unitsDir, { recursive: true });
  fs.writeFileSync(path.join(unitsDir, 'units_v1.json'), JSON.stringify([{ id: 'u01', text: 'hello' }]));

  const gpuBusyError = Object.assign(new Error('GPU session count exceeded'), { code: 'gpu_busy' });
  const client = fakeKaggle({ whoamiOwner: 'grvpal1', saveKernelError: gpuBusyError });

  // Patch saveKernel to throw GPU busy.
  client.saveKernel = async () => { throw new Error('GPU session count exceeded'); };

  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: dispatchWorkDir, _reelsRoot: dispatchReelsRoot });
  assert.equal(result.status, 'uploading', 'status must remain uploading after GPU busy');
  assert.equal(result.waiting, 'free Kaggle GPU');

  // Check the gpu_retries counter incremented.
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.gpu_retries, 1, 'gpu_retries must be 1 after first GPU busy');

  // Check a retry dispatch job was enqueued.
  const job = db.get("SELECT * FROM jobs WHERE type = 'riso.voice.dispatch' AND payload_json LIKE ? ORDER BY created_at DESC LIMIT 1", `%${runId}%`);
  assert.ok(job, 'retry dispatch job must be enqueued');
  assert.match(job.idempotency_key, /retry:1$/, 'idempotency key must include retry count');
  db.close();
});

// ─── Lost start check ─────────────────────────────────────────────────────────

test('lost start: poll on uploading run with no live dispatch job → run failed (real error path)', async () => {
  // RED before fix: lostStart() called failRun with no retry; there was no live dispatch job
  // check at all. The old dispatch-side check used kaggle_not_found/404 which the real Kaggle
  // client never throws (it throws IntegrationError/502 for not-found notebooks). This test
  // calls pollRisoVoiceRun directly (the actual lostStart path) with no live dispatch job.
  const db = freshDb('rvs-lost');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb' WHERE id = ?", runId);
  // No live dispatch job → lostStart fires immediately.
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });

  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'run must be failed when no live dispatch job exists');
  assert.match(run.error ?? '', /interrupted|start/i, 'error must mention interrupted start');
  db.close();
});

// ─── Cancel stops polling ────────────────────────────────────────────────────

test('cancel: marks run cancelled and enqueues a poll', () => {
  const db = freshDb('rvs-cancel');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'running' });

  cancelRisoVoiceRun(db, runId);

  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'cancelled', 'run must be cancelled');

  const job = db.get("SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND payload_json LIKE ? LIMIT 1", `%${runId}%`);
  assert.ok(job, 'poll job must be enqueued after cancel');
  db.close();
});

test('cancel: poll after cancel triggers cleanup settle', async () => {
  const db = freshDb('rvs-cancel-settle');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'running' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/riso-takes-nb-test', notebook_seen = 1 WHERE id = ?", runId);

  cancelRisoVoiceRun(db, runId);

  // Poll should settle (cleanup).
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  const result = await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });
  assert.equal(result.status, 'cancelled');
  db.close();
});

// ─── Cleanup retry after 24 h ─────────────────────────────────────────────────

test('cleanup retry: re-enqueues poll at 15 min when cleanup is not verified (M3)', async () => {
  const db = freshDb('rvs-cleanup');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'done' });
  const finishedAt = new Date(Date.now() - 30 * 60 * 1000).toISOString(); // 30 min ago
  const runName = `asm-riso-${runId.toLowerCase().replace(/_/g, '-')}`;
  // ownDataset/ownNotebook use slugPart(run_name) = run_name.slice(0,50), not slice after 'asm-riso-'.
  const slugPart = (name) => String(name).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 50);
  const dsSlug = `riso-takes-${slugPart(runName)}`;
  const nbSlug = `riso-takes-nb-${slugPart(runName)}`;
  db.run(
    'UPDATE riso_voice_runs SET owner = ?, dataset_ref = ?, kernel_ref = ?, finished_at = ?, cleanup_json = ? WHERE id = ?',
    'grvpal1',
    `grvpal1/${dsSlug}`,
    `grvpal1/${nbSlug}`,
    finishedAt,
    JSON.stringify({ allVerified: false, pending: ['still pending'], resources: [] }),
    runId,
  );

  // Client where delete fails → cleanup stays unverified → poll must schedule a retry.
  const client = {
    ...fakeKaggle({ whoamiOwner: 'grvpal1' }),
    deleteDataset: async () => { throw new Error('simulated delete failure'); },
    deleteKernel: async () => { throw new Error('simulated delete failure'); },
  };

  const pollsBefore = db.all("SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND idempotency_key LIKE '%:cleanup%'").length;
  await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });
  const pollsAfter = db.all("SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND idempotency_key LIKE '%:cleanup%'").length;

  assert.ok(pollsAfter > pollsBefore, 'a cleanup retry poll must be scheduled when cleanup is not verified');

  // Verify retry is at ~15 min (not 24 h).
  const retryJob = db.get("SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND idempotency_key LIKE '%:cleanup%' ORDER BY created_at DESC LIMIT 1");
  const msUntilRetry = Date.parse(retryJob.run_after) - Date.now();
  assert.ok(msUntilRetry < 20 * 60 * 1000, `cleanup retry must be within 20 min, got ${msUntilRetry / 60000} min`);
  db.close();
});

// ─── Path traversal / symlink / size / count ──────────────────────────────────

test('collect: file name with ../ is refused (H4c+d)', async () => {
  const db = freshDb('rvs-trav');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'downloading' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7]' WHERE id = ?", runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1', kernelStatus: 'COMPLETE' });
  // Kaggle returns fileName with "out/" prefix (H4c+d). Path traversal must be blocked after stripping prefix.
  client.kernelOutput = async () => ({
    files: [{ fileName: 'out/../evil.sh', url: 'fake://url' }],
    log: '',
  });

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });
  // The file must be blocked and NOT downloaded anywhere.
  const evilPath = path.join(paths.data, '..', '..', '..', '..', '..', '..', 'evil.sh');
  assert.ok(!fs.existsSync(evilPath), 'out/../evil.sh must not be downloaded');
  db.close();
});

test('collect: oversized file is refused (H4c+d: fileName with out/ prefix)', async () => {
  const db = freshDb('rvs-size');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'downloading' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7]' WHERE id = ?", runId);

  const MAX_WAV_BYTES = 20 * 1024 * 1024;
  let capturedCap = null;
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  // Kaggle returns fileName with "out/" prefix — collect must strip it, validate, then try download.
  client.kernelOutput = async () => ({ files: [{ fileName: 'out/v_u01_s7.wav', url: 'fake://url' }], log: '' });
  // Capture the cap argument that collect passes to download, then throw to simulate oversize.
  client.download = async (_url, _dest, cap) => {
    capturedCap = cap;
    throw Object.assign(new Error(`File too large: 25000000 > ${MAX_WAV_BYTES}`), { code: 'download_size_exceeded' });
  };

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'run must fail when file is too large');
  // RED before fix: collect passed no cap to download; capturedCap would be undefined.
  assert.equal(capturedCap, MAX_WAV_BYTES, `download must be called with the WAV size cap (${MAX_WAV_BYTES}), got ${capturedCap}`);
  db.close();
});

test('collect: count mismatch (uploaded lines × seeds) fails the run (H4c+d, L4)', async () => {
  const db = freshDb('rvs-count');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'downloading' });
  // 2 seeds, 2 lines uploaded → expect 4 wavs. Only 1 wav will be returned.
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7,21]', result_json = ? WHERE id = ?",
    JSON.stringify({ linesCount: 2 }), runId,
  );

  const workDir = paths.data;
  const dataDir = path.join(workDir, 'voice-data', runId);
  fs.mkdirSync(dataDir, { recursive: true });
  const asrData = { u01: { text: 'test', best_seed: 7, takes: [] }, u02: { text: 'test2', best_seed: 7, takes: [] } };
  fs.writeFileSync(path.join(dataDir, 'asr.json'), JSON.stringify(asrData));
  fs.writeFileSync(path.join(dataDir, 'v_u01_s7.wav'), 'fake-wav');

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  // Kaggle returns fileName with "out/" prefix (H4c+d).
  client.kernelOutput = async () => ({
    files: [
      { fileName: 'out/asr.json', url: 'asr' },
      { fileName: 'out/v_u01_s7.wav', url: 'w1' },
    ],
    log: '',
  });
  client.download = async (_url, dest) => { /* files already on disk */ };

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'count mismatch must fail the run');
  assert.match(run.error ?? '', /missing|wav|mismatch|count/i, 'error must describe the missing expected wavs');
  db.close();
});

// ─── savedKaggleOwners (security: no token value) ────────────────────────────

test('savedKaggleOwners: returns owner names, not token values', () => {
  const db = freshDb('rvs-owners');
  const now = nowIso();
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)",
    JSON.stringify({ 1: { owner: 'grvpal1', checkedAt: now } }), now,
  );
  const secrets = fakeSecrets('grvpal1');
  const result = savedKaggleOwners(db, secrets);
  assert.equal(result.length, 1);
  assert.equal(result[0].owner, 'grvpal1');
  // No token value should be in the result.
  const json = JSON.stringify(result);
  assert.ok(!json.includes('FAKE-TOKEN'), 'token value must not appear in savedKaggleOwners result');
  db.close();
});

// ═══ New finding tests (Phase 6 Round-2 security review) ═════════════════════

/** Create workdir + reels root with ref files and units on disk. Returns sha of units. */
function makeDispatchFixture(runId, tmpBase, units = [{ id: 'u01', text: 'hello' }]) {
  const workDir = path.join(paths.tmp, `${tmpBase}-wdir-${runId}`);
  const refDir = path.join(workDir, 'voice', 'ref');
  fs.mkdirSync(refDir, { recursive: true });
  fs.writeFileSync(path.join(refDir, 'ref_plus.wav'), Buffer.alloc(0));
  fs.writeFileSync(path.join(refDir, 'ref_text.txt'), 'test reference text');
  const reelsRoot = path.join(paths.tmp, `${tmpBase}-rr-${runId}`);
  const unitsDir = path.join(reelsRoot, 'ai-moe-ep7', 'voice', 'job-inputs');
  fs.mkdirSync(unitsDir, { recursive: true });
  fs.writeFileSync(path.join(unitsDir, 'units_v1.json'), JSON.stringify(units));
  const sha = crypto.createHash('sha256').update(JSON.stringify(units.map((u) => ({ id: u.id, text: u.text })))).digest('hex');
  return { workDir, reelsRoot, sha };
}

// ─── L2: riso voice types in LAPTOP_ONLY_JOBS ────────────────────────────────

test('L2: riso voice job types are in LAPTOP_ONLY_JOBS', () => {
  // RED before fix: riso types were absent from the set → phone could enqueue them.
  assert.ok(LAPTOP_ONLY_JOBS.has('riso.voice.dispatch'), 'riso.voice.dispatch must be laptop-only');
  assert.ok(LAPTOP_ONLY_JOBS.has('riso.voice.poll'), 'riso.voice.poll must be laptop-only');
  assert.ok(LAPTOP_ONLY_JOBS.has('riso.voice.collect'), 'riso.voice.collect must be laptop-only');
});

// ─── H1a: slot-1 token used directly by make() ───────────────────────────────

test('H1a: dispatch with no run.owner calls make with slot-1 token (H1)', async () => {
  // RED before fix: kaggleFor was used → it could pick brother's slot from settings.
  // RED before fix: dispatch used kaggleFor() which honours settings.cloud.accounts.voice
  // → voice=2 would route the call to the brother's slot instead of slot 1.
  const db = freshDb('rvs-h1a');
  // cloud.accounts.voice = 2 would be honoured by the old kaggleFor() path.
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 }, cloud: { accounts: { voice: 2 } } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-h1a', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  let makeToken = null;
  const fakeClient = fakeKaggle({ whoamiOwner: 'grvpal1' });
  const fakeMake = ({ token }) => { makeToken = token; return fakeClient; };

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, make: fakeMake, _workDir: workDir, _reelsRoot: reelsRoot });
  // Must use slot-1 token (FAKE-TOKEN-SLOT1), never slot-2 token (FAKE-TOKEN-SLOT2).
  assert.equal(makeToken, 'FAKE-TOKEN-SLOT1', 'make must be called with slot-1 token even when cloud.accounts.voice=2');
  db.close();
});

// ─── H1b: stale owner-cache mismatch refused ─────────────────────────────────

test('H1b: stale slot-1 owner cache mismatch → kaggle_auth refused (H1)', async () => {
  // RED before fix: no cache check → wrong account token would be silently used.
  const db = freshDb('rvs-h1b');
  const now = nowIso();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)",
    JSON.stringify({ 1: { owner: 'elder', checkedAt: now } }), now);
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-h1b', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' }); // token belongs to grvpal1, cache says elder
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'stale owner cache mismatch must fail the run');
  assert.match(run.error ?? '', /expected|elder|grvpal1/i, 'error must describe the owner mismatch');
  db.close();
});

// ─── H3: handlers use closure secrets (not ctx.secrets) ──────────────────────

test('H3: riso handler uses closure secrets — slot-1 key fetched from closure, not ctx', async () => {
  // RED before fix: handler used ctx.secrets → with old code, ctx.secrets.get() would be called,
  // ctxAsked would have items and closureAsked would be empty → both assertions below fail.
  // This is a true RED/GREEN test because the two assertion results flip between old and new code.
  const db = freshDb('rvs-h3');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  // Closure secrets (passed to createHandlers) — the ONLY store that must be used.
  const closureAsked = [];
  const closureSecrets = {
    has: (k) => k === 'kaggle_api_token',
    get: async (k) => { closureAsked.push(k); return 'CLOSURE-TOKEN'; },
  };
  // ctx secrets — a DIFFERENT store that must NEVER be accessed.
  const ctxAsked = [];
  const ctxSecrets = {
    has: (k) => k === 'kaggle_api_token',
    get: async (k) => { ctxAsked.push(k); return 'CTX-TOKEN'; },
  };
  const handlers = createHandlers({ db, secrets: closureSecrets, getSettings: () => settings });
  const handler = handlers['riso.voice.dispatch'];
  // ctx carries ctxSecrets; the handler must NEVER read it.
  // Dispatch will fail (no workDir configured in tests) but only AFTER calling secrets.get().
  const ctx = { log: () => {}, secrets: ctxSecrets };
  await handler({ runId }, ctx).catch(() => {}); // ignore dispatch failure
  // Closure secrets must have been asked for the slot-1 key.
  assert.ok(closureAsked.includes('kaggle_api_token'), 'slot-1 key must be fetched from closure secrets');
  // ctx secrets must never have been asked.
  assert.equal(ctxAsked.length, 0, 'ctx.secrets must not be accessed — handler must use closure secrets only');
  db.close();
});

// ─── H4a: ref_text.txt uploaded to Kaggle ────────────────────────────────────

test('H4a: ref_text.txt is uploaded to Kaggle alongside ref clip', async () => {
  // RED before fix: ref_text.txt was not uploaded → voice model had no reference transcript.
  const db = freshDb('rvs-h4a');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-h4a', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.ok(client.calls.some((c) => c === 'upload:ref_text.txt'), 'ref_text.txt must be uploaded to Kaggle');
  assert.ok(client.calls.some((c) => c === 'upload:ref.wav'), 'ref.wav must be uploaded');
  assert.ok(client.calls.some((c) => c === 'upload:lines.json'), 'lines.json must be uploaded');
  db.close();
});

// ─── H4b: SEEDS injected in kernel code ──────────────────────────────────────

test('H4b: SEEDS env-var injected as first two lines of kernel code', async () => {
  // RED before fix: kernelEnvVars used (dropped by kaggle.js) → SEEDS never reached the Python code.
  const db = freshDb('rvs-h4b');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  db.run("UPDATE riso_voice_runs SET seeds_json = '[7,21]' WHERE id = ?", runId);
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-h4b', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  let savedCode = null;
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.saveKernel = async (opts) => { savedCode = opts.code; return { ref: `grvpal1/${opts.slug}` }; };

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.ok(savedCode !== null, 'saveKernel must have been called');
  const lines = (savedCode ?? '').split('\n');
  assert.match(lines[0], /^import os$/, 'first line must be: import os');
  assert.match(lines[1], /os\.environ\["SEEDS"\]\s*=\s*"7,21"/, 'second line must set SEEDS from seeds_json');
  db.close();
});

// ─── M1: kernelRef from pre-computed nbSlug, not Kaggle response ──────────────

test('M1: dispatch stores pre-computed kernel_ref, not what Kaggle returned (M1)', async () => {
  // RED before fix: kernel_ref was set from r.ref (Kaggle response) → outsider could supply a foreign slug.
  const db = freshDb('rvs-m1');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-m1', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.saveKernel = async (opts) => ({ ref: 'grvpal1/foreign-slug-from-kaggle' });

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  const run = getRisoVoiceRun(db, runId);
  assert.notEqual(run.kernel_ref, 'grvpal1/foreign-slug-from-kaggle', 'kernel_ref must not be from Kaggle response');
  assert.match(run.kernel_ref ?? '', /^grvpal1\/riso-takes-nb-asm-riso-/, 'kernel_ref must use pre-computed nbSlug');
  db.close();
});

// ─── M2a: early poll enqueued at queue time ───────────────────────────────────

test('M2a: queueRisoVoiceRun does NOT enqueue an early poll (LOW 10 — dispatch has its own chain)', () => {
  // RED before fix: queueRisoVoiceRun enqueued an early poll that duplicated dispatch's own poll chain.
  // LOW 10 removed it; poll.lostStart schedules a retry instead when the dispatch job is missing.
  const db = freshDb('rvs-m2a');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets('grvpal1');
  const { episodeId, stepId } = insertEpisodeAndStep(db);

  const { runId } = queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [] });

  // After queue, only the dispatch job should exist — no early poll job.
  const earlyPoll = db.get(
    "SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND idempotency_key LIKE ? AND max_attempts = 1",
    `%riso.voice.poll:${runId}:early%`,
  );
  assert.ok(!earlyPoll, 'NO early poll must be enqueued by queueRisoVoiceRun (LOW 10)');

  // The dispatch job must still be enqueued.
  const dispatchJob = db.get("SELECT * FROM jobs WHERE type = 'riso.voice.dispatch' AND payload_json LIKE ?", `%${runId}%`);
  assert.ok(dispatchJob, 'dispatch job must be enqueued');
  db.close();
});

// ─── M4: advance-cancel before createDataset ─────────────────────────────────

test('M4: cancel between upload and createDataset stops dispatch (M4)', async () => {
  // RED before fix: no advance check before createDataset → cancelled run would still create Kaggle resources.
  const db = freshDb('rvs-m4');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-m4', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  let uploads = 0;
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.uploadFile = async (_, name) => {
    uploads++;
    // Cancel after all 3 uploads complete — before the advance check fires.
    if (uploads >= 3) db.run("UPDATE riso_voice_runs SET status = 'cancelled' WHERE id = ?", runId);
    return `tok-${name}`;
  };

  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.equal(result.status, 'cancelled', 'cancelled run must return {status: cancelled} without creating Kaggle resources');
  assert.ok(!client.calls.some((c) => c.startsWith('createDataset')), 'createDataset must not be called after cancel');
  assert.ok(!client.calls.some((c) => c.startsWith('saveKernel')), 'saveKernel must not be called after cancel');
  db.close();
});

// ─── M7: symlink ref clip refused ────────────────────────────────────────────

test('M7: symlink ref clip is refused by dispatch (M7)', async (t) => {
  // RED before fix: no lstatSync symlink check → attacker-controlled symlink could exfiltrate a file via Kaggle.
  const db = freshDb('rvs-m7');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-m7', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const refClip = path.join(workDir, 'voice', 'ref', 'ref_plus.wav');
  const realTarget = path.join(workDir, 'voice', 'ref', 'real_ref.wav');
  fs.writeFileSync(realTarget, Buffer.alloc(0));
  fs.unlinkSync(refClip);
  try {
    fs.symlinkSync(realTarget, refClip);
  } catch {
    // Windows without symlink privilege: skip the test explicitly so it's visible in reports.
    db.close();
    t.skip('symlinks not allowed on this platform (requires SeCreateSymbolicLinkPrivilege)');
    return;
  }

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'symlink ref clip must fail dispatch');
  assert.match(run.error ?? '', /symlink/i, 'error must mention symlink');
  db.close();
});

// ─── L3: 403 on kernelStatus does NOT trigger lost start ─────────────────────

test('L3: kaggle_auth (403) on kernelStatus in poll (young run) schedules short retry (not failRun)', async () => {
  // RED before fix: dispatch checked kernelStatus after saveKernel; with M2 that check is gone.
  // The equivalent protection lives in poll.js watchNotebook: a 403 on a young run (< 10 min old)
  // schedules a 30-second poll rather than failing the run (Kaggle creates notebooks asynchronously).
  const db = freshDb('rvs-l3');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'running' });
  const recentTime = new Date(Date.now() - 1 * 60 * 1000).toISOString(); // 1 min ago (young)
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', notebook_seen = 0, submitted_at = ?, started_at = ? WHERE id = ?",
    recentTime, recentTime, runId,
  );

  // kernelStatus throws kaggle_auth/403 — the real Kaggle shape (NOT kaggle_not_found/404).
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.kernelStatus = async () => { throw Object.assign(new Error('Forbidden'), { code: 'kaggle_auth', status: 403 }); };

  const result = await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });
  assert.ok(result.waiting, `poll must return a waiting result for a young 403, got: ${JSON.stringify(result)}`);
  const run = getRisoVoiceRun(db, runId);
  assert.notEqual(run.status, 'failed', 'run must not be failed after transient 403 on young run');
  // A short retry poll must have been scheduled.
  const retryPoll = db.get("SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND payload_json LIKE ?", `%${runId}%`);
  assert.ok(retryPoll, 'a retry poll must be scheduled after transient 403');
  db.close();
});

// ─── L5a: invalid unit id refused at queue time ──────────────────────────────

test('L5a: invalid unit id (not u<N>) refused at queue time (L5)', () => {
  // RED before fix: no id validation → arbitrary ids (from an injected units file) could reach Kaggle.
  const db = freshDb('rvs-l5a');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets();
  const { episodeId, stepId } = insertEpisodeAndStep(db);
  try {
    queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [{ id: 'x1', text: 'bad' }] });
    assert.fail('should have thrown units_invalid');
  } catch (err) {
    assert.equal(err.code, 'units_invalid');
  } finally {
    db.close();
  }
});

// ─── L5b: units_sha mismatch refused at dispatch time ────────────────────────

test('L5b: units on disk changed since queue → dispatch fails (L5)', async () => {
  // RED before fix: no sha check → stale/altered units could be dispatched silently.
  const db = freshDb('rvs-l5b');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  // sha stored at queue time is for 'original', but disk has 'changed'.
  const queueSha = crypto.createHash('sha256').update(JSON.stringify([{ id: 'u01', text: 'original' }])).digest('hex');
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', queueSha, runId);
  const { workDir, reelsRoot } = makeDispatchFixture(runId, 'rvs-l5b', [{ id: 'u01', text: 'changed' }]);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'units_sha mismatch must fail dispatch');
  assert.match(run.error ?? '', /changed|mismatch/i, 'error must describe units mismatch');
  db.close();
});

// ═══ Voice step lifecycle tests ═══════════════════════════════════════════════

// ─── queue creates voice step in same transaction ─────────────────────────────

test('step lifecycle: queue creates voice step in same transaction as run row', () => {
  // RED before fix: queueRisoVoiceRun created only the run row; the route found no live voice step.
  const db = freshDb('rvs-step-queue');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, defaultSeeds: [7] } });
  const secrets = fakeSecrets();
  const { episodeId } = insertEpisodeAndStep(db); // inserts a step that must be superseded
  const units = [{ id: 'u01', text: 'hello world' }];
  const { runId, stepId } = queueRisoVoiceRun(db, settings, secrets, { episodeId, units });
  // Run row was created.
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.episode_id, episodeId, 'run must belong to the episode');
  assert.equal(run.step_id, stepId, 'run row must reference the new step');
  assert.equal(run.status, 'queued', 'run must start queued');
  // Step row was created in the same transaction.
  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', stepId);
  assert.ok(step, 'voice step must exist in riso_steps');
  assert.equal(step.status, 'queued', 'voice step must be queued');
  const sha = crypto.createHash('sha256').update(JSON.stringify(units)).digest('hex');
  assert.equal(step.input_key, `voice:${sha}`, 'step input_key must be voice:<sha>');
  // Old step must be superseded — only one live voice step allowed.
  const allVoice = db.all('SELECT * FROM riso_steps WHERE episode_id = ? AND kind = ?', episodeId, 'voice');
  const live = allVoice.filter((s) => s.status !== 'superseded');
  assert.equal(live.length, 1, 'exactly one live voice step must exist after queue');
  assert.equal(live[0].id, stepId, 'the live step must be the newly created one');
  db.close();
});

// ─── collect success → voice step done ───────────────────────────────────────

test('step lifecycle: collect success → voice step becomes done with runDir', async () => {
  // RED before fix: collect did not call updateStep → step stayed queued after a successful collect.
  const db = freshDb('rvs-step-collect-done');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId, stepId } = insertEpisodeAndStep(db, { runStatus: 'downloading' });
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7]', result_json = ? WHERE id = ?",
    JSON.stringify({ linesCount: 1 }), runId,
  );
  const workDir = paths.data;
  const dataDir = path.join(workDir, 'voice-data', runId);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'asr.json'), JSON.stringify({ u01: { text: 'hello', best_seed: 7, takes: [] } }));

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.kernelOutput = async () => ({ files: [{ fileName: 'out/v_u01_s7.wav', url: 'fake' }], log: '' });
  client.download = async (_url, dest) => { fs.writeFileSync(dest, 'fake-wav'); };

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir });

  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'done', 'run must be done after successful collect');
  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', stepId);
  assert.equal(step.status, 'done', 'voice step must be done after collect success');
  const result = JSON.parse(step.result_json ?? 'null');
  assert.ok(result !== null, 'step result_json must be set');
  assert.equal(result.runDir, runId, 'step result.runDir must be the run id');
  assert.equal(result.source, 'kaggle', 'step result.source must be kaggle');
  db.close();
});

// ─── dispatch fail → voice step failed ───────────────────────────────────────

test('step lifecycle: dispatch failRun → voice step becomes failed', async () => {
  // RED before fix: dispatch failRun did not call updateStep → step stayed queued after a failed dispatch.
  const db = freshDb('rvs-step-dispatch-failed');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId, stepId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  // units_sha = 'sha_u' (from insertEpisodeAndStep) will never match real disk units → sha mismatch → failRun.
  const { workDir, reelsRoot } = makeDispatchFixture(runId, 'rvs-step-df', [{ id: 'u01', text: 'hello' }]);
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'run must be failed after sha mismatch');
  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', stepId);
  assert.equal(step.status, 'failed', 'voice step must be failed after dispatch failRun');
  db.close();
});

// ─── cancel + poll settle → voice step cancelled ─────────────────────────────

test('step lifecycle: cancel + poll settle → voice step becomes cancelled', async () => {
  // RED before fix: settle() did not call updateStep → step stayed queued after cancellation.
  const db = freshDb('rvs-step-cancel');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId, stepId } = insertEpisodeAndStep(db, { runStatus: 'queued' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb' WHERE id = ?", runId);
  cancelRisoVoiceRun(db, runId);
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'cancelled', 'run must be cancelled after settle');
  const step = db.get('SELECT * FROM riso_steps WHERE id = ?', stepId);
  assert.equal(step.status, 'cancelled', 'voice step must be cancelled after settle');
  db.close();
});

// ─── Reference folder: his clip lives outside the work folder (AI-PopUp-review/180-VOICESTUDIO-BLIND/ref) ───────────
// Found at integration (3 Dec): dispatch looked in <work>/voice/ref, which does not exist on his laptop.

test('ref folder: a reference folder outside the work folder is used (risoVoiceRefDir / _refDir)', async () => {
  const db = freshDb('rvs-refdir');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-refdir', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);
  // Move the fixture's ref files to a separate folder; the work folder no longer has voice/ref.
  const refDir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'rvs-blind-ref-'));
  for (const f of ['ref_plus.wav', 'ref_text.txt']) fs.renameSync(path.join(workDir, 'voice', 'ref', f), path.join(refDir, f));
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _refDir: refDir, _reelsRoot: reelsRoot });
  assert.ok(client.calls.includes('upload:ref.wav'));
  assert.ok(client.calls.includes('upload:ref_text.txt'));
  db.close();
});

test('ref folder: missing ref_text.txt in the reference folder stops the run before any upload', async () => {
  const db = freshDb('rvs-refdir-missing');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-refdir-missing', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);
  fs.rmSync(path.join(workDir, 'voice', 'ref', 'ref_text.txt'));
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot }).catch(() => {});
  assert.equal(client.calls.filter((c) => String(c).startsWith('upload:')).length, 0, 'nothing may be uploaded');
  db.close();
});

// ═══ Phase 6 Round-3 findings ════════════════════════════════════════════════

// ─── Route test helper ────────────────────────────────────────────────────────

function routeWorld(t, { enabled = false, secrets: s = null } = {}) {
  const db = freshDb('rvs-route');
  updateSettings(db, { risoReels: { enabled } }, 'test');
  const router = createRouter();
  registerRiso(router, { db, getSettings: () => getSettings(db), secrets: s ?? fakeSecrets() }, {});
  t.after(() => { try { db.close(); } catch {} });

  const r = new Readable({ read() {} });
  const call = async (method, url, body, extra = {}) => {
    const u = new URL(url, 'http://127.0.0.1:8787');
    const req = new Readable({ read() {} });
    if (body !== undefined) req.push(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    req.push(null);
    Object.assign(req, { method, headers: {}, viaPhone: extra.viaPhone ?? false });
    const res = new (class extends Writable {
      constructor() { super(); this.status = null; this.headers = {}; this.chunks = []; }
      writeHead(status, headers = {}) { this.status = status; this.headers = headers; this.headersSent = true; }
      _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
      get json() { return JSON.parse(Buffer.concat(this.chunks).toString()); }
    })();
    const m = router.match(method, u.pathname);
    if (!m) { res.writeHead(404, {}); res.end('{"ok":false}'); }
    else try { await m.handler(req, res, m.params, u); } catch (err) { httpFail(res, err); }
    await new Promise((resolve) => { if (res.writableFinished) resolve(); else res.once('finish', resolve); });
    return res;
  };
  return { db, call };
}

// ─── HIGH 1: Real-shaped units file — no units_mismatch ─────────────────────

test('HIGH 1: dispatch succeeds with real-shaped units (id, lines, text, bytes) including alternate take u1600b', async () => {
  // RED before fix: unitsSha hashed full unit objects → real units with extra fields (lines, bytes)
  // produced a different hash at dispatch time vs queue time → every real run failed with units_mismatch.
  const db = freshDb('rvs-high1');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  // Real-shaped units from reels/_riso-kit-demo (include alternate take u1600b).
  const realUnits = [
    { id: 'u1600', lines: [1], text: 'yaar sunlo ek baat', bytes: 77 },
    { id: 'u1600b', lines: [1], text: 'yaar sunlo ek baat alternate', bytes: 82 },
    { id: 'u1601', lines: [2], text: 'AI ka zamana aagaya', bytes: 69 },
  ];
  const { workDir, reelsRoot } = makeDispatchFixture(runId, 'rvs-high1', realUnits);
  // sha must be computed the same way queueRisoVoiceRun does it (project only id+text).
  const sha = crypto.createHash('sha256').update(JSON.stringify(realUnits.map(({ id, text }) => ({ id, text })))).digest('hex');
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  // With the fix, dispatch advances to running. Without the fix, it fails with units_mismatch.
  const run = getRisoVoiceRun(db, runId);
  assert.notEqual(run.status, 'failed', `dispatch must NOT fail with units_mismatch — error: ${run.error}`);
  assert.equal(run.status, 'running', 'dispatch must advance to running with real-shaped units');
  db.close();
});

// ─── HIGH 1b: alternate take id u1600b accepted at queue time ────────────────

test('HIGH 1b: alternate take id u1600b (letter suffix) is accepted at queue time', () => {
  // RED before fix: regex was ^u\\d+$ → ids like u1600b (from real episodes) were rejected at queue time.
  const db = freshDb('rvs-high1b');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets();
  const { episodeId, stepId } = insertEpisodeAndStep(db);
  // Must NOT throw — u1600b is a valid alternate take id.
  const result = queueRisoVoiceRun(db, settings, secrets, {
    episodeId, stepId, units: [
      { id: 'u1600', text: 'hello' },
      { id: 'u1600b', text: 'hello alternate' },
      { id: 'u1600c', text: 'hello another' },
    ],
  });
  assert.ok(result.runId, 'queue must succeed for units with alternate take ids');
  db.close();
});

// ─── MEDIUM 2: dispatch always advances to running after saveKernel ──────────

test('MEDIUM 2: dispatch always advances run to running after saveKernel returns', async () => {
  // RED before fix: dispatch checked kernelStatus after saveKernel; with an IntegrationError/502
  // (which is what real Kaggle throws for a not-yet-visible notebook) the run was stuck in
  // 'uploading' forever. Now: always advance to running immediately.
  const db = freshDb('rvs-m2b');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-m2b', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  // kernelStatus would throw IntegrationError/502 (the real Kaggle shape for a 404-equivalent).
  // With the fix, dispatch NEVER calls kernelStatus → run advances to running regardless.
  const IntegrationError = Object.assign(new Error('502 Bad Gateway'), { code: 'IntegrationError', status: 502 });
  const client = fakeKaggle({ whoamiOwner: 'grvpal1', kernelStatusError: IntegrationError });

  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.equal(result.status, 'running', 'dispatch must return {status: running} after saveKernel');
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'running', 'run must be running (not uploading) after dispatch');
  assert.ok(run.submitted_at, 'submitted_at must be set');
  assert.ok(run.started_at, 'started_at must be set');
  assert.equal(run.notebook_seen, 0, 'notebook_seen must be 0 (let poll decide)');
  db.close();
});

// ─── MEDIUM 3: notebook title equals the slug ────────────────────────────────

test('MEDIUM 3: saveKernel is called with title equal to the notebook slug', async () => {
  // RED before fix: title was 'riso takes <run>' but slug was 'riso-takes-nb-<run>' → Kaggle would
  // derive a different slug from the title, causing kernel_ref collisions in production.
  const db = freshDb('rvs-m3');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-m3', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  let savedTitle = null;
  let savedSlug = null;
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.saveKernel = async (opts) => {
    savedTitle = opts.title;
    savedSlug = opts.slug;
    return { ref: `grvpal1/${opts.slug}` };
  };

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.ok(savedSlug !== null, 'saveKernel must have been called');
  // The title must be the slug (up to its length) so Kaggle never derives a different slug from it.
  assert.equal(savedTitle, savedSlug.slice(0, 50), `saveKernel title must equal slug slice(0,50); slug=${savedSlug} title=${savedTitle}`);
  db.close();
});

// ─── MEDIUM 4: double queue → 409 conflict ───────────────────────────────────

test('MEDIUM 4: queueRisoVoiceRun throws conflict when an active run already exists for the episode', () => {
  // RED before fix: the guard checked step.id which is brand new → no existing runs → guard never fired.
  // The fix checks episode_id BEFORE creating the step.
  const db = freshDb('rvs-m4-dq');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets();
  const { episodeId } = insertEpisodeAndStep(db, { runStatus: 'running' });
  // A run is already active (status = running).
  try {
    queueRisoVoiceRun(db, settings, secrets, { episodeId, units: [] });
    assert.fail('should have thrown a conflict');
  } catch (err) {
    assert.equal(err.code, 'conflict', `expected conflict code, got ${err.code}: ${err.message}`);
    assert.match(err.message, /already active/i, 'error must say "already active"');
  } finally {
    db.close();
  }
});

// ─── MEDIUM 5a: lostStart with live dispatch job → schedule poll ──────────────

test('MEDIUM 5a: poll on uploading run WITH a live dispatch job schedules retry (not failRun)', async () => {
  // RED before fix: lostStart() returned {skipped} without scheduling anything → a silently
  // dropped dispatch job would never be detected and the run would stay uploading forever.
  const db = freshDb('rvs-m5a');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1' WHERE id = ?", runId);
  // Insert a live dispatch job (must include run_after for NOT NULL constraint).
  const now = nowIso();
  db.run(
    "INSERT INTO jobs (id, type, status, payload_json, max_attempts, attempts, run_after, created_at, updated_at) VALUES (?, 'riso.voice.dispatch', 'queued', ?, 1, 0, ?, ?, ?)",
    newId('job'), JSON.stringify({ runId }), now, now, now,
  );

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  const result = await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });

  assert.equal(result.skipped, 'start is still to come', 'poll must skip (not fail) when dispatch job is live');
  const run = getRisoVoiceRun(db, runId);
  assert.notEqual(run.status, 'failed', 'run must NOT be failed when dispatch job is live');
  // A retry poll must have been scheduled.
  const retryPoll = db.get("SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND payload_json LIKE ?", `%${runId}%`);
  assert.ok(retryPoll, 'a retry poll must be scheduled when start is still to come (M5a)');
  db.close();
});

// ─── MEDIUM 5b: collect schedules watchdog poll ───────────────────────────────

test('MEDIUM 5b: collect schedules a watchdog poll after advancing to downloading', async () => {
  // RED before fix: collect scheduled nothing → a crashed collect was never detected.
  const db = freshDb('rvs-m5b');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'running' });
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7]', result_json = ? WHERE id = ?",
    JSON.stringify({ linesCount: 1 }), runId,
  );

  // Set up data dir with asr.json and expected wav file.
  const dataDir = path.join(paths.data, 'voice-data', runId);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'asr.json'), JSON.stringify({ u01: { text: 'hi', best_seed: 7, takes: [] } }));

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.kernelOutput = async () => ({ files: [{ fileName: 'out/v_u01_s7.wav', url: 'fake' }], log: '' });
  client.download = async (_url, dest) => { fs.writeFileSync(dest, 'fake-wav'); };

  // Run collect — it should schedule a watchdog poll before downloading.
  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });

  const watchdog = db.get(
    "SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND idempotency_key LIKE ? AND idempotency_key LIKE ?",
    `%${runId}%`, `%collect-watchdog%`,
  );
  assert.ok(watchdog, 'collect must schedule a watchdog poll (M5b) so a crash is eventually detected');
  db.close();
});

// ─── MEDIUM 6: riso.voice.dispatch in NON_IDEMPOTENT + ASK_AGAIN_ONLY ────────

test('MEDIUM 6: riso.voice.dispatch is in NON_IDEMPOTENT', () => {
  // RED before fix: riso.voice.dispatch was not in NON_IDEMPOTENT → the job reaper could
  // auto-retry it after a lease expiry, starting a second GPU run on Kaggle.
  assert.ok(NON_IDEMPOTENT.has('riso.voice.dispatch'), 'riso.voice.dispatch must be in NON_IDEMPOTENT');
});

test('MEDIUM 6b: riso.voice.dispatch is in ASK_AGAIN_ONLY', () => {
  // RED before fix: not in ASK_AGAIN_ONLY → the job page showed a generic "Retry" button, inviting
  // the user to accidentally start a second GPU run.
  assert.ok(typeof ASK_AGAIN_ONLY['riso.voice.dispatch'] === 'string', 'riso.voice.dispatch must be in ASK_AGAIN_ONLY');
  assert.match(ASK_AGAIN_ONLY['riso.voice.dispatch'], /voice run|episode/i, 'ASK_AGAIN_ONLY message must direct the user to the episode page');
});

// ─── LOW 7: young check uses created_at, not updated_at ──────────────────────

test('LOW 7: dispatch young-check uses run.created_at (not updated_at) as fallback', async () => {
  // RED before fix: dispatch used run.updated_at as fallback for the young check; updated_at is
  // bumped on every poll, so a run with many polls would never be considered "young" even if it
  // started < 2 min ago — causing a spurious "lost start" error on the first poll.
  const db = freshDb('rvs-low7');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId, stepId } = insertEpisodeAndStep(db, { runStatus: 'running' });
  const oldTime = new Date(Date.now() - 30 * 60 * 1000).toISOString(); // 30 min ago
  const recentTime = new Date(Date.now() - 1 * 60 * 1000).toISOString(); // 1 min ago
  // started_at is recent (1 min), but updated_at is old (30 min — simulates many polls).
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', notebook_seen = 0, submitted_at = ?, started_at = ?, updated_at = ?, created_at = ? WHERE id = ?",
    recentTime, recentTime, oldTime, recentTime, runId,
  );
  // kernelStatus throws kaggle_auth/403 — real Kaggle throws this when notebook is still creating.
  const client = fakeKaggle({
    whoamiOwner: 'grvpal1',
    kernelStatusError: Object.assign(new Error('Forbidden'), { code: 'kaggle_auth', status: 403 }),
  });
  const result = await pollRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client });
  // With started_at recent, the run is "young" → schedule 30-second retry, not failRun.
  const run = getRisoVoiceRun(db, runId);
  assert.notEqual(run.status, 'failed', 'run must not be failed when started_at is recent (young run)');
  assert.ok(result.waiting, `result must have waiting field: ${JSON.stringify(result)}`);
  db.close();
});

// ─── LOW 9: 0 units → failRun ────────────────────────────────────────────────

test('LOW 9: collect fails when asr.json has zero unit keys (0 wavs expected)', async () => {
  // RED before fix: 0 units would produce 0 expected wav names → missing check never fired →
  // collect would mark done with 0 wavs (silently wrong).
  const db = freshDb('rvs-low9z');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'downloading' });
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7]', result_json = ? WHERE id = ?",
    JSON.stringify({ linesCount: 0 }), runId,
  );
  // Data must be at _workDir/voice-data/<runId> (collect.js uses run.id as the folder name).
  const dataDir = path.join(paths.data, 'voice-data', runId);
  fs.mkdirSync(dataDir, { recursive: true });
  // asr.json is empty object → 0 unit keys.
  fs.writeFileSync(path.join(dataDir, 'asr.json'), JSON.stringify({}));

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.kernelOutput = async () => ({ files: [{ fileName: 'out/asr.json', url: 'asr' }], log: '' });
  // Use no-op download — files are already on disk (don't overwrite asr.json with 'fake').
  client.download = async (_url, dest) => { /* files already pre-written */ };

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });
  // Should fail either because 0 units or empty expected list.
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', '0-unit collect must fail (LOW 9)');
  assert.match(run.error ?? '', /unit|empty|zero|wav|No expected/i, 'error must mention units/wavs');
  db.close();
});

test('LOW 9: collect fails when expected wav files are missing', async () => {
  // RED before fix: collect checked wavCount >= unitCount×seedCount but NOT exact names.
  // A file named v_u01_s999.wav would satisfy the count but not the expected v_u01_s7.wav.
  const db = freshDb('rvs-low9m');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'downloading' });
  db.run(
    "UPDATE riso_voice_runs SET owner = 'grvpal1', kernel_ref = 'grvpal1/nb', seeds_json = '[7]', result_json = ? WHERE id = ?",
    JSON.stringify({ linesCount: 1 }), runId,
  );
  // Data must be at _workDir/voice-data/<runId> (collect.js uses run.id as the folder name).
  const dataDir = path.join(paths.data, 'voice-data', runId);
  fs.mkdirSync(dataDir, { recursive: true });
  // asr.json says u01 exists but we put v_u01_s999.wav (wrong seed) instead of v_u01_s7.wav.
  fs.writeFileSync(path.join(dataDir, 'asr.json'), JSON.stringify({ u01: { best_seed: 7, takes: [] } }));
  fs.writeFileSync(path.join(dataDir, 'v_u01_s999.wav'), 'wrong-seed');

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.kernelOutput = async () => ({
    files: [
      { fileName: 'out/asr.json', url: 'asr' },
      { fileName: 'out/v_u01_s999.wav', url: 'w1' },
    ],
    log: '',
  });
  client.download = async (_url, dest) => { /* files already on disk */ };

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'missing expected wav must fail collect (LOW 9)');
  assert.match(run.error ?? '', /missing|wav/i, 'error must mention missing wav');
  db.close();
});

// ─── LOW 11: cancel before upload ────────────────────────────────────────────

test('LOW 11: dispatch cancels cleanly before uploads when run is cancelled at start', async () => {
  // RED before fix: cancel check happened AFTER all 3 uploads; a user clicking Cancel right before
  // upload would still create the Kaggle dataset with the blobs already uploaded.
  const db = freshDb('rvs-low11');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-low11', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  // Cancel the run BEFORE dispatch starts uploading.
  db.run("UPDATE riso_voice_runs SET status = 'cancelled' WHERE id = ?", runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  // Dispatch returns {skipped: 'cancelled'} or {status: 'cancelled'} when it cannot proceed.
  assert.ok(result.status === 'cancelled' || result.skipped === 'cancelled', `dispatch must return cancelled result, got: ${JSON.stringify(result)}`);
  // No upload calls must have happened.
  assert.equal(client.calls.filter((c) => String(c).startsWith('upload:')).length, 0, 'no uploads must happen when cancelled before dispatch (LOW 11)');
  db.close();
});

// ─── LOW 12: absolute risoVoiceRefDir + 64 KB ref_text.txt cap ───────────────

test('LOW 12: dispatch fails when risoVoiceRefDir is a relative path', async () => {
  // RED before fix: no absolute path check → a relative ref dir would resolve against cwd,
  // allowing reads outside the expected directory.
  const db = freshDb('rvs-low12-abs');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-low12-abs', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  // Pass a relative path as _refDir.
  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot, _refDir: 'voice/ref' });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'dispatch must fail when risoVoiceRefDir is relative');
  assert.match(run.error ?? '', /absolute/i, 'error must mention absolute path');
  db.close();
});

test('LOW 12: dispatch fails when ref_text.txt exceeds 64 KB', async () => {
  // RED before fix: no size cap on ref_text.txt → a giant reference transcript could be uploaded
  // to Kaggle, potentially causing notebook failures or unexpected costs.
  const db = freshDb('rvs-low12-cap');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-low12-cap', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  // Overwrite ref_text.txt with > 64 KB of data.
  const oversizedText = 'x'.repeat(65 * 1024);
  const refDir = path.join(workDir, 'voice', 'ref');
  fs.writeFileSync(path.join(refDir, 'ref_text.txt'), oversizedText);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'dispatch must fail when ref_text.txt exceeds 64 KB');
  assert.match(run.error ?? '', /64 KB|limit/i, 'error must mention the size limit');
  db.close();
});

// ─── Route tests ──────────────────────────────────────────────────────────────

test('route: POST /api/riso/episodes/:id/voice is blocked when flag is off', async (t) => {
  const w = routeWorld(t, { enabled: false });
  const { episodeId } = insertEpisodeAndStep(w.db);
  const res = await w.call('POST', `/api/riso/episodes/${episodeId}/voice`, {});
  assert.equal(res.status, 409, 'voice POST must return 409 when flag is off');
});

test('route: POST /api/riso/episodes/:id/voice is blocked from phone', async (t) => {
  const w = routeWorld(t, { enabled: true });
  const { episodeId } = insertEpisodeAndStep(w.db);
  const res = await w.call('POST', `/api/riso/episodes/${episodeId}/voice`, {}, { viaPhone: true });
  assert.equal(res.status, 403, 'voice POST must return 403 when viaPhone=true');
});

test('route: POST /api/riso/episodes/:id/voice schema: rejects unknown extra fields', async (t) => {
  const w = routeWorld(t, { enabled: true });
  const { episodeId } = insertEpisodeAndStep(w.db);
  // .strict() schema should reject unknown keys.
  const res = await w.call('POST', `/api/riso/episodes/${episodeId}/voice`, { account: 'grvpal1', unknownField: 'evil' });
  assert.ok(res.status === 400 || res.status === 422, `unknown field must be rejected: got ${res.status}`);
});

test('route: POST /api/riso/episodes/:id/voice/local is blocked when flag is off', async (t) => {
  const w = routeWorld(t, { enabled: false });
  const { episodeId } = insertEpisodeAndStep(w.db);
  const res = await w.call('POST', `/api/riso/episodes/${episodeId}/voice/local`, { runDir: 'some-run' });
  assert.equal(res.status, 409, 'voice/local must return 409 when flag is off');
});

test('route: POST /api/riso/episodes/:id/voice/local is blocked from phone', async (t) => {
  const w = routeWorld(t, { enabled: true });
  const { episodeId } = insertEpisodeAndStep(w.db);
  const res = await w.call('POST', `/api/riso/episodes/${episodeId}/voice/local`, { runDir: 'some-run' }, { viaPhone: true });
  assert.equal(res.status, 403, 'voice/local must return 403 when viaPhone=true');
});

test('route: POST /api/riso/episodes/:id/voice/local schema: rejects path-traversal runDir', async (t) => {
  const w = routeWorld(t, { enabled: true });
  const { episodeId } = insertEpisodeAndStep(w.db);
  // runDir with traversal characters must be rejected by the schema regex.
  const res = await w.call('POST', `/api/riso/episodes/${episodeId}/voice/local`, { runDir: '../evil' });
  assert.ok(res.status === 400 || res.status === 422, `traversal runDir must be rejected: got ${res.status}`);
});

test('route: POST /api/riso/voice/:runId/cancel is blocked when flag is off', async (t) => {
  const w = routeWorld(t, { enabled: false });
  const { runId } = insertEpisodeAndStep(w.db, { runStatus: 'running' });
  const res = await w.call('POST', `/api/riso/voice/${runId}/cancel`);
  assert.equal(res.status, 409, 'cancel must return 409 when flag is off');
});

test('route: GET /api/riso/voice/accounts is blocked from phone', async (t) => {
  const w = routeWorld(t, { enabled: true });
  const res = await w.call('GET', '/api/riso/voice/accounts', undefined, { viaPhone: true });
  assert.equal(res.status, 403, 'GET /voice/accounts must return 403 when viaPhone=true');
});

test('route: GET /api/riso/voice/accounts returns owner names (never tokens)', async (t) => {
  const w = routeWorld(t, { enabled: true });
  const now = nowIso();
  w.db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)",
    JSON.stringify({ 1: { owner: 'grvpal1', checkedAt: now } }), now,
  );
  const res = await w.call('GET', '/api/riso/voice/accounts');
  assert.equal(res.status, 200, 'GET /voice/accounts must return 200');
  const body = res.json;
  assert.ok(Array.isArray(body.data?.accounts ?? body.accounts), 'must return accounts array');
  const accounts = body.data?.accounts ?? body.accounts;
  assert.ok(accounts.every((a) => typeof a.owner === 'string'), 'each account must have owner string');
  const json = JSON.stringify(body);
  assert.ok(!json.includes('FAKE-TOKEN'), 'token values must never appear in accounts response');
});
