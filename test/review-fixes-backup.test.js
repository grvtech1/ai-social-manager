// Review fixes 2026-10-13: UNC/network-drive path validation of the backup folder.
// (The offsite copy of whole archives became the store-once vault on 18 Oct: its failure, space and atomic-write
// guarantees are tested in test/backup-vault.test.js.)
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCopyToDir } from '../src/ops/backup.js';

// ---- validateCopyToDir – UNC paths and network drives rejected ----

test('validateCopyToDir: empty string is valid (no second copy configured)', async () => {
  await assert.doesNotReject(validateCopyToDir(''));
});

test('validateCopyToDir: null/undefined is valid (no second copy configured)', async () => {
  await assert.doesNotReject(validateCopyToDir(null));
  await assert.doesNotReject(validateCopyToDir(undefined));
});

test('validateCopyToDir: UNC path with backslashes is rejected', async () => {
  await assert.rejects(
    validateCopyToDir('\\\\server\\share'),
    (err) => { assert.match(err.message, /UNC|network path/i); return true; },
  );
});

test('validateCopyToDir: UNC path with forward slashes is rejected', async () => {
  await assert.rejects(
    validateCopyToDir('//server/share'),
    (err) => { assert.match(err.message, /UNC|network path/i); return true; },
  );
});

test('validateCopyToDir: a relative path is rejected', async () => {
  await assert.rejects(
    validateCopyToDir('some/relative/path'),
    (err) => { assert.match(err.message, /full path|absolute/i); return true; },
  );
});

test('validateCopyToDir: a local drive (DriveType 3) is accepted', async () => {
  // DriveType 3 = Local Disk: OneDrive and Google Drive for desktop use this
  const localDrive = async () => 3;
  await assert.doesNotReject(validateCopyToDir('C:\\Users\\someone\\OneDrive', { getDriveType: localDrive }));
});

test('validateCopyToDir: a network drive (DriveType 4) is rejected', async () => {
  const networkDrive = async () => 4;
  await assert.rejects(
    validateCopyToDir('Z:\\nas-backup', { getDriveType: networkDrive }),
    (err) => { assert.match(err.message, /network drive/i); return true; },
  );
});
