// Bug 6: old good backups were pruned by createBackup before the drill, and a failed drill
// still returned success. The fix: createBackup no longer prunes (a new pruneBackups() is
// called only after drill.ok), and a failed drill fails the job with a clear AppError.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb, settingsFor } from './helpers.js';
import { createBackup, listBackups } from '../src/ops/backup.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { nowIso } from '../src/core/util.js';

const roomy = () => ({ bavail: 1e9, bsize: 4096 });

// ── createBackup no longer prunes ──────────────────────────────────────────────

test('createBackup: does not prune old archives (pruning deferred to caller after a successful drill)', async () => {
  const db = freshDb('nodrill-noprune');
  // Create the first backup
  const b1 = await createBackup(db, { keep: 1, statfs: roomy });
  const name1 = path.basename(b1.file);
  // Create a second backup with the same keep=1 — currently this prunes name1 immediately
  await createBackup(db, { keep: 1, statfs: roomy });
  const names = listBackups().map((b) => b.name);
  // After the fix: createBackup does not prune, so name1 still exists
  assert.ok(names.includes(name1), 'previous archive survives createBackup (pruning deferred to after drill)');
  db.close();
});

// ── handler: failed drill → AppError thrown, previous archive kept ─────────────

test('ops.backup handler: keep=1, previous good archive, new backup drill fails → previous survives and handler rejects', async () => {
  // Step 1: create a good first archive from a clean db
  const cleanDb = freshDb('drill-clean');
  const b1 = await createBackup(cleanDb, { keep: 5, statfs: roomy });
  const name1 = path.basename(b1.file);
  cleanDb.close();

  // Step 2: create a db with a trigger — verifyBackup will refuse the archive it produces
  const triggerDb = freshDb('drill-trigger');
  triggerDb.raw.exec("CREATE TRIGGER vt_drill_fail AFTER UPDATE ON settings BEGIN SELECT 1; END");

  // Step 3: run the ops.backup handler; the archive built from triggerDb will fail the drill
  const fakeCtx = { log: () => {}, job: { id: 'job_drill_fail' }, heartbeat: () => {}, signal: undefined };
  const handler = createHandlers({
    db: triggerDb,
    secrets: { has: () => false, get: async () => null },
    getSettings: () => settingsFor(triggerDb, { backup: { keep: 1 } }),
  })['ops.backup'];

  // Before the fix: handler returns success and name1 is deleted by createBackup
  // After the fix: handler throws AppError and name1 survives
  await assert.rejects(
    () => handler({}, fakeCtx),
    (err) => {
      // Must be an error (AppError or similar) that names the drill failure
      assert.ok(err.message, 'error has a message');
      assert.match(err.message, /drill|check|integrity|trigger|never makes/i, 'error message describes the drill failure');
      return true;
    },
  );

  // The previous good archive must still exist — not deleted before the new one was verified
  const names = listBackups().map((b) => b.name);
  assert.ok(names.includes(name1), 'previous good archive survives a failed drill');

  triggerDb.close();
});

test('ops.backup handler: a drill that keeps failing never fills the disk — older failed archives go, the newest passed one and the new one stay', async () => {
  const cleanDb = freshDb('drill-repeat-clean');
  const good = path.basename((await createBackup(cleanDb, { keep: 9, statfs: roomy })).file);
  cleanDb.close();
  const triggerDb = freshDb('drill-repeat-trigger');
  triggerDb.raw.exec('CREATE TRIGGER vt_drill_fail2 AFTER UPDATE ON settings BEGIN SELECT 1; END');
  // The good archive passed its drill (as the job records it); two later nights failed theirs.
  triggerDb.audit('system', 'backup.verified', good, { backup: good, ok: true });
  const failedA = path.basename((await createBackup(triggerDb, { keep: 9, statfs: roomy })).file);
  const failedB = path.basename((await createBackup(triggerDb, { keep: 9, statfs: roomy })).file);
  const handler = createHandlers({
    db: triggerDb,
    secrets: { has: () => false, get: async () => null },
    getSettings: () => settingsFor(triggerDb, { backup: { keep: 1 } }),
  })['ops.backup'];
  await assert.rejects(() => handler({}, { log: () => {}, job: { id: 'job_drill_repeat' }, heartbeat: () => {}, signal: undefined }), /integrity check/);
  const names = listBackups().map((b) => b.name);
  assert.ok(names.includes(good), 'the newest archive that passed a drill stays');
  assert.ok(!names.includes(failedA) && !names.includes(failedB), 'older archives that never passed go');
  assert.ok(names.some((n) => ![good, failedA, failedB].includes(n)), 'the archive just made stays for inspection');
  triggerDb.close();
});
