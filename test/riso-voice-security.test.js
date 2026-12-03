// Phase 6 — riso voice security tests.
// Modelled on test/voxcpm2-security.test.js.
// TDD: written before the implementation; each test names a security property.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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

/** Minimal fake secrets that say slot 1 token is saved and known. */
function fakeSecrets(savedOwner = 'grvpal1') {
  const known = savedOwner ? { 1: { owner: savedOwner, checkedAt: nowIso() } } : {};
  return {
    has: (key) => key === 'kaggle_api_token',
    get: async () => 'FAKE-TOKEN-NOT-A-REAL-VALUE',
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
function fakeKaggle({ whoamiOwner = 'grvpal1', kernelStatus = 'RUNNING', kernelStatusError = null, saveKernelError = null, lostStart = false } = {}) {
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
      if (lostStart) throw Object.assign(new Error('Not found'), { code: 'kaggle_not_found', status: 404 });
      if (kernelStatusError) throw kernelStatusError;
      return { status: kernelStatus };
    },
    kernelOutput: async () => { calls.push('kernelOutput'); return { files: [], log: '' }; },
    download: async (url, dest) => { calls.push(`download:${path.basename(dest)}`); fs.writeFileSync(dest, 'fake'); },
    deleteDataset: async ({ slug }) => { calls.push(`deleteDataset:${slug}`); },
    deleteKernel: async ({ slug }) => { calls.push(`deleteKernel:${slug}`); },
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

test('account is never auto-picked', () => {
  const db = freshDb('rvs-nopick');
  const now = nowIso();
  // Write two known owners: grvpal1 (slot 1) and elder (slot 2).
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('kaggle_account_owners', ?, ?)",
    JSON.stringify({ 1: { owner: 'grvpal1', checkedAt: now }, 2: { owner: 'elder', checkedAt: now } }), now,
  );
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  // Both slots have tokens saved.
  const secrets = {
    has: (key) => key === 'kaggle_api_token' || key === 'kaggle_api_token_2',
    get: async () => 'FAKE-TOKEN',
  };
  const { episodeId, stepId } = insertEpisodeAndStep(db);

  // No account specified → must use slot 1 (grvpal1), owner stored as null/hint for dispatch.
  const result = queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [] });
  const run = getRisoVoiceRun(db, result.runId);
  // owner at queue time is null (not auto-assigned to either account).
  assert.equal(run.owner, null, 'owner must not be auto-assigned at queue time');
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
  const db = freshDb('rvs-tokenlog');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const { episodeId, stepId, runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });

  const logs = [];
  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.whoami = async () => { throw Object.assign(new Error('kaggle auth failed'), { code: 'kaggle_auth' }); };

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: (m) => logs.push(m), client });

  const run = getRisoVoiceRun(db, runId);
  const allText = JSON.stringify({ logs, error: run?.error ?? '' });
  assert.ok(!allText.includes('FAKE-TOKEN'), 'token value must not appear in logs or error');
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

test('lost start: notebook not created → run failed', async () => {
  const db = freshDb('rvs-lost');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  db.run("UPDATE riso_voice_runs SET owner = 'grvpal1' WHERE id = ?", runId);

  // Minimal fixtures so dispatch can pass the filesystem checks.
  const lostWorkDir = path.join(paths.tmp, `rvs-lost-wdir-${runId}`);
  const lostRefDir = path.join(lostWorkDir, 'voice', 'ref');
  fs.mkdirSync(lostRefDir, { recursive: true });
  fs.writeFileSync(path.join(lostRefDir, 'ref_plus.wav'), Buffer.alloc(0));
  fs.writeFileSync(path.join(lostRefDir, 'ref_text.txt'), 'test reference text');
  const lostReelsRoot = path.join(paths.tmp, `rvs-lost-rr-${runId}`);
  const lostUnitsDir = path.join(lostReelsRoot, 'ai-moe-ep7', 'voice', 'job-inputs');
  fs.mkdirSync(lostUnitsDir, { recursive: true });
  fs.writeFileSync(path.join(lostUnitsDir, 'units_v1.json'), JSON.stringify([{ id: 'u01', text: 'hello' }]));

  // Set units_sha to match what's on disk so the sha-mismatch guard passes (NOT NULL constraint).
  const lostSha = crypto.createHash('sha256').update(JSON.stringify([{id:'u01', text:'hello'}])).digest('hex');
  db.run("UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?", lostSha, runId);

  // kernelStatus throws kaggle_not_found (confirmed 404) → notebook was never created (lost start).
  const client = fakeKaggle({ whoamiOwner: 'grvpal1', lostStart: true });

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: lostWorkDir, _reelsRoot: lostReelsRoot });

  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'run must be failed after lost start');
  assert.match(run.error ?? '', /lost start/i, 'error must mention lost start');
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

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  // Kaggle returns fileName with "out/" prefix — collect must strip it, validate, then try download.
  client.kernelOutput = async () => ({ files: [{ fileName: 'out/v_u01_s7.wav', url: 'fake://url' }], log: '' });
  client.download = async (_url, dest) => {
    throw Object.assign(new Error('File too large: 25000000 > 20971520'), { code: 'download_size_exceeded' });
  };

  await collectRisoVoiceTakes({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: paths.data });
  const run = getRisoVoiceRun(db, runId);
  assert.equal(run.status, 'failed', 'run must fail when file is too large');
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
  assert.match(run.error ?? '', /mismatch|count/i, 'error must describe the count mismatch');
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
  const db = freshDb('rvs-h1a');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-h1a', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  let makeToken = null;
  const fakeClient = fakeKaggle({ whoamiOwner: 'grvpal1' });
  const fakeMake = ({ token }) => { makeToken = token; return fakeClient; };

  await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, make: fakeMake, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.equal(makeToken, 'FAKE-TOKEN-NOT-A-REAL-VALUE', 'make must be called with slot-1 token');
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

// ─── H3: handlers use closure secrets ────────────────────────────────────────

test('H3: riso handler uses closure secrets (ctx.secrets is not accessed)', async () => {
  // RED before fix: handler used ctx.secrets → ctx with no secrets property would throw.
  const db = freshDb('rvs-h3');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });

  const closureSecrets = fakeSecrets('grvpal1');
  const handlers = createHandlers({ db, secrets: closureSecrets, getSettings: () => settings });
  const handler = handlers['riso.voice.dispatch'];

  // ctx has NO secrets property — with old code (ctx.secrets) it would throw.
  const ctx = { log: () => {} };
  let threw = false;
  try {
    await handler({ runId }, ctx);
  } catch (err) {
    if (String(err?.message ?? '').includes('secrets')) threw = true;
  }
  assert.ok(!threw, 'handler must not throw about secrets when ctx.secrets is absent');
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

test('M2a: queueRisoVoiceRun enqueues an early poll at ~10 min (M2)', () => {
  // RED before fix: no early poll → a silently dropped dispatch job would not be detected.
  const db = freshDb('rvs-m2a');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2 } });
  const secrets = fakeSecrets('grvpal1');
  const { episodeId, stepId } = insertEpisodeAndStep(db);

  const { runId } = queueRisoVoiceRun(db, settings, secrets, { episodeId, stepId, units: [] });

  const earlyPoll = db.get(
    "SELECT * FROM jobs WHERE type = 'riso.voice.poll' AND idempotency_key = ? AND max_attempts = 1",
    `riso.voice.poll:${runId}:early`,
  );
  assert.ok(earlyPoll, 'early poll job must be enqueued at queue time');
  const msUntilPoll = Date.parse(earlyPoll.run_after) - Date.now();
  assert.ok(msUntilPoll > 5 * MIN && msUntilPoll < 15 * MIN, `early poll must be ~10 min away, got ${(msUntilPoll / 60000).toFixed(1)} min`);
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

test('M7: symlink ref clip is refused by dispatch (M7)', async () => {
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
    // Windows without symlink privilege: skip test.
    db.close();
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

test('L3: kaggle_auth (403) on kernelStatus schedules poll, not lost start (L3)', async () => {
  // RED before fix: any kernelStatus error triggered lost start → 403 would incorrectly fail the run.
  const db = freshDb('rvs-l3');
  const settings = settingsFor(db, { risoReels: { enabled: true, maxKaggleVoiceRuns: 2, voiceRunMinutes: 150 } });
  const { runId } = insertEpisodeAndStep(db, { runStatus: 'uploading' });
  const units = [{ id: 'u01', text: 'hello' }];
  const { workDir, reelsRoot, sha } = makeDispatchFixture(runId, 'rvs-l3', units);
  db.run('UPDATE riso_voice_runs SET units_sha = ? WHERE id = ?', sha, runId);

  const client = fakeKaggle({ whoamiOwner: 'grvpal1' });
  client.kernelStatus = async () => { throw Object.assign(new Error('Forbidden'), { code: 'kaggle_auth', status: 403 }); };

  const result = await dispatchRisoVoiceRun({ db, secrets: fakeSecrets(), settings, runId, log: () => {}, client, _workDir: workDir, _reelsRoot: reelsRoot });
  assert.equal(result.status, 'uploading', '403 on kernelStatus must NOT trigger lost start');
  const run = getRisoVoiceRun(db, runId);
  assert.notEqual(run.status, 'failed', 'run must not be failed after transient 403');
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
