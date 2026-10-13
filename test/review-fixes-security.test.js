// Security review fixes, 13 Oct 2026 (second pass on the review-fix branch):
// - Kaggle clean-up is never "verified" with another account's token, nor for a dataset Kaggle is still creating,
//   and failed batches are retried like finished ones;
// - the backup copy folder must be a confirmed local drive (fail closed);
// - the stored AI base URL is checked again right before the key would be sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { AppError } from '../src/core/errors.js';
import { getBatch, pollBatch } from '../src/cloud/batches.js';
import { validateCopyToDir } from '../src/ops/backup.js';
import { listModels } from '../src/ai/models.js';

const secretsStub = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };

function insertBatch(db, id, { status = 'done', submittedAgoMin = 20, pending = ['Kaggle dataset still listed'] } = {}) {
  const now = nowIso();
  db.run(`INSERT INTO cloud_batches (id, provider, status, content_ids_json, sent_json, owner, dataset_ref, kernel_ref, submitted_at, finished_at, cleanup_pending_json, created_at, updated_at, polls, poll_errors)
          VALUES (?, 'kaggle', ?, '[]', '[]', 'tester', ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
  id, status, `tester/asm-job-${id}`, `tester/asm-render-${id}`, new Date(Date.now() - submittedAgoMin * 60_000).toISOString(), now, JSON.stringify(pending), now, now);
}

/** Kaggle where everything this test owns answers 403 (= gone, or not visible to this token). */
function goneEverywhere(whoami = 'tester') {
  const calls = [];
  const refuse = (m) => async (a) => { calls.push({ m, ...a }); throw new AppError('kaggle_auth', `Kaggle refused the request (${m}: 403)`, { status: 502 }); };
  return { calls, whoami: async () => whoami, datasetStatus: refuse('datasetStatus'), kernelStatus: refuse('kernelStatus'), deleteDataset: refuse('deleteDataset'), deleteKernel: refuse('deleteKernel') };
}

test('clean-up with ANOTHER account\'s token is never verified (its 403 only means "not yours to see")', async () => {
  const db = freshDb();
  insertBatch(db, 'cb_sec01');
  const kaggle = goneEverywhere('someone_else');
  const r = await pollBatch({ db, secrets: secretsStub, settings: settingsFor(db, { cloud: { enabled: true } }), batchId: 'cb_sec01', client: kaggle });
  assert.equal(r.cleanupPending, true);
  const b = getBatch(db, 'cb_sec01');
  assert.ok(!b.cleanup_verified_at);
  assert.match(b.cleanupPending.join(' '), /belongs to someone_else.*files are on tester/);
  assert.equal(kaggle.calls.length, 0, 'nothing is looked up or deleted with the wrong account');
  db.close();
});

test('a dataset created minutes ago is deleted but not yet confirmed (Kaggle also says 403 while it is being created)', async () => {
  const db = freshDb();
  insertBatch(db, 'cb_sec02', { submittedAgoMin: 2 });
  const kaggle = goneEverywhere();
  const r = await pollBatch({ db, secrets: secretsStub, settings: settingsFor(db, { cloud: { enabled: true } }), batchId: 'cb_sec02', client: kaggle });
  assert.equal(r.cleanupPending, true);
  assert.ok(kaggle.calls.some((c) => c.m === 'deleteDataset'), 'the delete is still tried');
  assert.match(getBatch(db, 'cb_sec02').cleanupPending.join(' '), /only just created/);
  db.close();
});

test('a FAILED batch with pending clean-up is retried too (failures are where clean-up most often goes wrong)', async () => {
  const db = freshDb();
  insertBatch(db, 'cb_sec03', { status: 'failed' });
  const r = await pollBatch({ db, secrets: secretsStub, settings: settingsFor(db, { cloud: { enabled: true } }), batchId: 'cb_sec03', client: goneEverywhere() });
  assert.equal(r.cleanupVerified, true);
  assert.ok(getBatch(db, 'cb_sec03').cleanup_verified_at);
  db.close();
});

test('backup copy folder: only a confirmed local (3) or removable (2) drive is accepted — unknown (0) fails closed', async () => {
  await assert.doesNotReject(validateCopyToDir('D:\\Backups', { getDriveType: async () => 3 }));
  await assert.doesNotReject(validateCopyToDir('E:\\Backups', { getDriveType: async () => 2 }));
  for (const type of [0, 1, 4, 5, 6]) {
    await assert.rejects(validateCopyToDir('Q:\\backups', { getDriveType: async () => type }), (err) => err.code === 'validation_failed', `type ${type}`);
  }
});

test('the stored AI base URL is checked before the key is sent: an unknown host never gets a request', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { openaiCompatible: { baseUrl: 'https://evil.example/v1' } } });
  let fetched = 0;
  const out = await listModels({ provider: 'openai', secrets: { has: () => true, get: async () => 'sk-test' }, settings, refresh: true, fetchImpl: async () => { fetched += 1; return new Response('{}'); } });
  assert.equal(fetched, 0, 'no request left this PC');
  assert.equal(out.source ?? out.kind ?? 'built-in', 'built-in');
  db.close();
});
