// Review fixes 2026-10-13: backup offsite-copy hardening + UNC/network-drive path validation
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb } from './helpers.js';
import { createBackup, validateCopyToDir } from '../src/ops/backup.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'asm-offsitetest-'));

// ---- Fix 1: a failing offsite copy must not fail the whole backup job ----

test('a failing offsite copy returns copyError but the main backup file still exists', async () => {
  const db = freshDb();
  const dir = tmp();
  try {
    const fail = async () => { throw new Error('Access is denied.'); };
    const result = await createBackup(db, { keep: 5, copyToDir: dir, _copyOffsiteFn: fail });
    assert.ok(fs.existsSync(result.file), 'main backup file must exist');
    assert.equal(result.copiedTo, null, 'copiedTo must be null when copy fails');
    assert.ok(typeof result.copyError === 'string' && result.copyError.length > 0, 'copyError must explain the failure');
    assert.match(result.copyError, /Access is denied/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a successful offsite copy returns copiedTo and no copyError', async () => {
  const db = freshDb();
  const dir = tmp();
  try {
    const result = await createBackup(db, { keep: 5, copyToDir: dir });
    assert.ok(fs.existsSync(result.file), 'main backup file must exist');
    assert.ok(typeof result.copiedTo === 'string' && result.copiedTo.length > 0, 'copiedTo must be set on success');
    assert.ok(fs.existsSync(result.copiedTo), 'the copy must exist on disk');
    assert.equal(result.copyError, undefined, 'no copyError on success');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('offsite copy sets copyError when destination has no free space (does not fail the job)', async () => {
  const db = freshDb();
  const dir = tmp();
  try {
    // statfs returns ample space for the backup location but none for the offsite dir
    const dirResolved = path.resolve(dir).replace(/\\/g, '/');
    const fakeStatfs = (p) => {
      const pp = path.resolve(p).replace(/\\/g, '/');
      if (pp.startsWith(dirResolved)) return { bavail: 0, bsize: 4096 };
      return { bavail: 1_000_000_000, bsize: 4096 };
    };
    const result = await createBackup(db, { keep: 5, copyToDir: dir, statfs: fakeStatfs });
    assert.ok(fs.existsSync(result.file), 'main backup still exists');
    assert.equal(result.copiedTo, null, 'no copiedTo when no space');
    assert.ok(typeof result.copyError === 'string', 'copyError is set');
    assert.match(result.copyError, /space|fit/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('offsite copy uses an atomic write: no .part files remain after success', async () => {
  const db = freshDb();
  const dir = tmp();
  try {
    await createBackup(db, { keep: 5, copyToDir: dir });
    const own = path.join(dir, 'ai-social-manager-backups');
    const parts = fs.readdirSync(own).filter((f) => f.endsWith('.part'));
    assert.deepEqual(parts, [], 'no .part files left after a successful copy');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Fix 2: validateCopyToDir – UNC paths and network drives rejected ----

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
  await assert.doesNotReject(validateCopyToDir('C:\\Users\\gaurav\\OneDrive', { getDriveType: localDrive }));
});

test('validateCopyToDir: a network drive (DriveType 4) is rejected', async () => {
  const networkDrive = async () => 4;
  await assert.rejects(
    validateCopyToDir('Z:\\nas-backup', { getDriveType: networkDrive }),
    (err) => { assert.match(err.message, /network drive/i); return true; },
  );
});
