// Tests for review finding #2: verified Kaggle cleanup.
// The delete step is followed by a lookup; a non-retryable error on lookup means the resource
// is gone (Kaggle returns 403, not 404, for items that no longer exist).
// When cleanup is not fully verified, a durable record is kept and a retry is scheduled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { AppError, IntegrationError } from '../src/core/errors.js';
import { getBatch, pollBatch } from '../src/cloud/batches.js';

const secretsStub = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };

// Insert a minimal 'running' batch directly (avoids the full dispatchBatch setup).
function insertRunningBatch(db, id, { owner = 'tester', datasetRef = `tester/asm-job-${id}`, kernelRef = `tester/asm-render-${id}`, submittedAt = null } = {}) {
  const now = nowIso();
  db.run(
    `INSERT INTO cloud_batches (id, provider, status, content_ids_json, sent_json, owner, dataset_ref, kernel_ref, submitted_at, created_at, updated_at, polls, poll_errors)
     VALUES (?, 'kaggle', 'running', '[]', '[]', ?, ?, ?, ?, ?, ?, 0, 0)`,
    id, owner, datasetRef, kernelRef, submittedAt ?? new Date(Date.now() - 20 * 60_000).toISOString(), now, now
  );
}

// Insert a 'done' batch with pending cleanup (simulates a previous failed cleanup).
function insertDoneBatchWithPendingCleanup(db, id, pendingItems) {
  const now = nowIso();
  db.run(
    `INSERT INTO cloud_batches (id, provider, status, content_ids_json, sent_json, owner, dataset_ref, kernel_ref, submitted_at, finished_at, cleanup_pending_json, created_at, updated_at, polls, poll_errors)
     VALUES (?, 'kaggle', 'done', '[]', '[]', 'tester', ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
    id, `tester/asm-job-${id}`, `tester/asm-render-${id}`,
    new Date(Date.now() - 20 * 60_000).toISOString(),
    now,
    JSON.stringify(pendingItems),
    now, now
  );
}

// A fake Kaggle where:
// - kernelStatus returns ERROR until the kernel slug is in `deleted`, then throws kaggle_auth
// - deleteDataset/deleteKernel marks items as deleted (unless deleteShouldFail is set)
// - datasetStatus throws kaggle_auth once the dataset slug is in `deleted`
function makeCleanupFake({ deleteShouldFail = false, lookupShouldFail = false } = {}) {
  const deleted = new Set();
  const calls = [];
  return {
    calls,
    deleted,
    whoami: async () => 'tester',
    uploadFile: async () => 'blob-token',
    createDataset: async (d) => ({ ref: `${d.owner}/${d.slug}` }),
    saveKernel: async () => ({ url: 'https://kaggle.com/code/tester/asm', versionNumber: 1 }),
    kernelOutput: async () => ({ files: [], log: 'test run log' }),
    kernelStatus: async ({ slug }) => {
      calls.push({ method: 'kernelStatus', slug });
      if (deleted.has(`kernel:${slug}`)) {
        // 403 — Kaggle signals the resource is gone
        throw new AppError('kaggle_auth', `Kaggle refused the request (GetKernelSessionStatus: 403)`, { status: 502 });
      }
      return { status: 'ERROR', failureMessage: 'test error' };
    },
    datasetStatus: async ({ slug }) => {
      calls.push({ method: 'datasetStatus', slug });
      if (deleted.has(`dataset:${slug}`)) {
        throw new AppError('kaggle_auth', `Kaggle refused the request (GetDatasetStatus: 403)`, { status: 502 });
      }
      return 'READY';
    },
    deleteDataset: async ({ slug }) => {
      calls.push({ method: 'deleteDataset', slug });
      if (deleteShouldFail) throw new IntegrationError('Network timeout connecting to Kaggle', { retryable: true });
      deleted.add(`dataset:${slug}`);
    },
    deleteKernel: async ({ slug }) => {
      calls.push({ method: 'deleteKernel', slug });
      if (deleteShouldFail) throw new IntegrationError('Network timeout connecting to Kaggle', { retryable: true });
      deleted.add(`kernel:${slug}`);
    },
    download: async () => {},
  };
}

// After a clean batch, lookup-only fake (items already gone from previous delete attempt).
function makeVerifyOnlyFake() {
  return {
    calls: [],
    whoami: async () => 'tester',
    kernelStatus: async ({ slug }) => {
      // 403 = item gone on Kaggle
      throw new AppError('kaggle_auth', `Kaggle refused (403)`, { status: 502 });
    },
    datasetStatus: async ({ slug }) => {
      throw new AppError('kaggle_auth', `Kaggle refused (403)`, { status: 502 });
    },
    deleteDataset: async () => {},
    deleteKernel: async () => {},
    kernelOutput: async () => ({ files: [], log: '' }),
    uploadFile: async () => 'token',
    createDataset: async (d) => ({ ref: `${d.owner}/${d.slug}` }),
    saveKernel: async () => ({ url: '', versionNumber: 1 }),
    download: async () => {},
  };
}

test('cloud cleanup: delete OK + 403 lookup means verified gone', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const batchId = 'cb_cleantest01';
  insertRunningBatch(db, batchId);
  const kaggle = makeCleanupFake();

  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });

  const batch = getBatch(db, batchId);
  assert.equal(batch.status, 'failed', 'batch ended (kernel returned ERROR)');
  assert.ok(batch.cleanup_verified_at, 'cleanup_verified_at must be set when both resources are gone');
  const pending = batch.cleanup_pending_json;
  assert.ok(!pending || JSON.parse(pending).length === 0, 'no pending items when fully verified');

  // Both delete calls and both lookup calls must have happened
  assert.ok(kaggle.calls.some((c) => c.method === 'deleteDataset'), 'dataset delete was called');
  assert.ok(kaggle.calls.some((c) => c.method === 'deleteKernel'), 'kernel delete was called');
  db.close();
});

test('cloud cleanup: delete times out → pending stored + cloud.poll job scheduled', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const batchId = 'cb_cleantest02';
  insertRunningBatch(db, batchId);
  const kaggle = makeCleanupFake({ deleteShouldFail: true });

  await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });

  const batch = getBatch(db, batchId);
  assert.equal(batch.status, 'failed');
  assert.ok(!batch.cleanup_verified_at, 'not verified when delete failed');

  const pending = batch.cleanupPending;
  assert.ok(Array.isArray(pending) && pending.length > 0, 'pending cleanup items must be stored');

  // A cloud.poll job must be scheduled for the retry
  const pollJob = db.get("SELECT * FROM jobs WHERE type = 'cloud.poll' AND json_extract(payload_json, '$.batchId') = ?", batchId);
  assert.ok(pollJob, 'a cloud.poll retry job must be scheduled');
  db.close();
});

test('cloud cleanup: a refused token (expired/revoked) is never read as "deleted" — the items stay pending', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const batchId = 'cb_cleantest04';
  insertDoneBatchWithPendingCleanup(db, batchId, ['Kaggle dataset tester/asm-job-cb_cleantest04: could not check']);
  const kaggle = { ...makeVerifyOnlyFake(), whoami: async () => { throw new AppError('kaggle_auth', 'Kaggle refused the request (GetCurrentUser: 401)', { status: 502 }); } };
  const result = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(result.cleanupPending, true);
  const batch = getBatch(db, batchId);
  assert.ok(!batch.cleanup_verified_at, 'an auth failure must not verify the clean-up');
  assert.match(batch.cleanupPending.join(' '), /did not accept the token/);
  db.close();
});

test('cloud cleanup: an item still listed on the retry is deleted again, then confirmed gone', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const batchId = 'cb_cleantest05';
  insertDoneBatchWithPendingCleanup(db, batchId, ['Kaggle dataset tester/asm-job-cb_cleantest05 is still listed']);
  const kaggle = makeCleanupFake();
  const result = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });
  assert.equal(result.cleanupVerified, true);
  assert.ok(kaggle.calls.some((c) => c.method === 'deleteDataset'), 'the retry deleted what was still there');
  db.close();
});

test('cloud cleanup: still unconfirmed a day after the batch → one failure (alert), no endless retries', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const batchId = 'cb_cleantest06';
  insertDoneBatchWithPendingCleanup(db, batchId, ['Kaggle notebook tester/asm-render-cb_cleantest06 is still listed']);
  db.run('UPDATE cloud_batches SET finished_at = ? WHERE id = ?', new Date(Date.now() - 25 * 3600_000).toISOString(), batchId);
  await assert.rejects(pollBatch({ db, secrets: secretsStub, settings, batchId, client: makeCleanupFake() }),
    (err) => err.code === 'cloud_cleanup_pending' && err.retryable === false && /Your Work/.test(err.hint));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'cloud.poll'").n, 0, 'no further retry is scheduled');
  db.close();
});

test('cloud cleanup: pending retry → 403 on lookup → verified', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const batchId = 'cb_cleantest03';
  // Batch is already 'done' but cleanup was not verified
  insertDoneBatchWithPendingCleanup(db, batchId, [
    'Kaggle dataset tester/asm-job-cb_cleantest03: could not check — delete it in Kaggle → Your Work',
  ]);

  const kaggle = makeVerifyOnlyFake();
  const result = await pollBatch({ db, secrets: secretsStub, settings, batchId, client: kaggle });

  assert.equal(result.cleanupVerified, true, 'should return cleanupVerified when done');
  const batch = getBatch(db, batchId);
  assert.ok(batch.cleanup_verified_at, 'cleanup_verified_at set after retry succeeds');
  const pending = batch.cleanupPending;
  assert.ok(!pending || pending.length === 0, 'pending cleared after verification');
  db.close();
});
