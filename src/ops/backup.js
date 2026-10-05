// Backup and restore. A backup = consistent SQLite snapshot (VACUUM INTO) + your uploaded
// assets. Renders and exports are regenerable and excluded; secrets are excluded (DPAPI keys
// are tied to this Windows account — reconnect accounts after restoring elsewhere).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { paths } from '../config.js';
import { runBinary } from '../media/ffmpeg.js';
import { invalid, notFound } from '../core/errors.js';
import { nowIso, safeFilename } from '../core/util.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

export async function createBackup(db, { keep = 10, copyToDir = '' } = {}) {
  const stamp = nowIso().replace(/[:.]/g, '-');
  const staging = path.join(paths.tmp, `backup-${stamp}`);
  fs.mkdirSync(staging, { recursive: true });
  const snapshot = path.join(staging, 'app.db');
  db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  fs.writeFileSync(path.join(staging, 'backup.json'), JSON.stringify({ createdAt: nowIso(), contains: ['app.db', 'uploads/'], excludes: ['media/ (re-render)', 'exports/ (re-export)', 'secrets/ (reconnect)'], app: 'ai-social-manager' }, null, 2));
  // Stock clips are re-downloadable, so they are left out (keeps backups and off-site copies small).
  if (fs.existsSync(paths.uploads)) fs.cpSync(paths.uploads, path.join(staging, 'uploads'), { recursive: true, filter: (src) => !src.startsWith(path.join(paths.uploads, 'stock')) });
  const file = path.join(paths.backups, `backup-${stamp}.tar.gz`);
  try {
    await runBinary(TAR, ['-czf', file, '-C', staging, '.'], { timeoutMs: 10 * 60_000 });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  const all = listBackups();
  for (const old of all.slice(keep)) fs.rmSync(path.join(paths.backups, old.name), { force: true });
  const copiedTo = copyToDir ? copyOffsite(file, copyToDir, keep) : null;
  return { file, size: fs.statSync(file).size, copiedTo };
}

/**
 * Second copy in another folder (e.g. OneDrive) so a disk failure or theft does not lose the
 * database. Backups never contain secrets or account tokens (those stay in data/secrets).
 */
const BACKUP_NAME = /^backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.tar\.gz$/;

function copyOffsite(file, dir, keep) {
  if (!path.isAbsolute(dir)) throw invalid('The backup copy folder must be a full path, e.g. C:\\Users\\you\\OneDrive');
  // A dedicated subfolder: pruning there can never touch files another tool put in `dir`.
  const own = path.join(dir, 'ai-social-manager-backups');
  fs.mkdirSync(own, { recursive: true });
  const target = path.join(own, path.basename(file));
  fs.copyFileSync(file, target);
  const copies = fs.readdirSync(own).filter((f) => BACKUP_NAME.test(f)).sort().reverse();
  for (const old of copies.slice(keep)) fs.rmSync(path.join(own, old), { force: true });
  return target;
}

export function listBackups() {
  if (!fs.existsSync(paths.backups)) return [];
  return fs
    .readdirSync(paths.backups)
    .filter((f) => /^backup-.*\.tar\.gz$/.test(f))
    .map((name) => ({ name, size: fs.statSync(path.join(paths.backups, name)).size, createdAt: fs.statSync(path.join(paths.backups, name)).mtime.toISOString() }))
    .sort((a, b) => b.name.localeCompare(a.name));
}

const CLEANUP = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

function backupFile(name) {
  const safe = safeFilename(name);
  const file = path.join(paths.backups, safe);
  if (!/^backup-.*\.tar\.gz$/.test(safe) || !fs.existsSync(file)) throw notFound('Backup');
  return { safe, file };
}

/**
 * What an unpacked backup holds and whether it can be used: SQLite's integrity check on its
 * database, row counts, and the uploads its database names that are missing from it (stock
 * clips are left out of backups on purpose and are not counted).
 */
function inspectUnpacked(dir) {
  const dbFile = path.join(dir, 'app.db');
  if (!fs.existsSync(dbFile)) return { ok: false, damaged: true, problem: 'This backup has no database' };
  let snapshot;
  try {
    snapshot = new DatabaseSync(dbFile, { readOnly: true });
    const integrity = snapshot.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join('; ');
    const count = (table) => snapshot.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    const holds = { contentItems: count('content_items'), versions: count('content_versions'), assets: count('assets'), posts: count('posts') };
    const uploadsDir = path.join(dir, 'uploads');
    const missingUploads = snapshot.prepare('SELECT path FROM assets').all().filter(({ path: p }) => {
      const rel = path.relative(paths.uploads, String(p ?? ''));
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep)[0] === 'stock') return false;
      return !fs.existsSync(path.join(uploadsDir, rel));
    }).length;
    const damaged = integrity !== 'ok';
    const problem = damaged ? `The database is damaged (${integrity.slice(0, 200)})` : missingUploads ? `${missingUploads} upload${missingUploads === 1 ? ' is' : 's are'} missing from it` : null;
    return { ok: !problem, damaged, integrity, ...holds, missingUploads, ...(problem ? { problem } : {}) };
  } catch (err) {
    return { ok: false, damaged: true, problem: `The database is damaged or not a database (${String(err.message).slice(0, 120)})` };
  } finally {
    snapshot?.close();
  }
}

/** A restore drill that never touches the live data: unpack aside, inspect, remove the copy. */
export async function verifyBackup(name) {
  const { safe, file } = backupFile(name);
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'verify-'));
  try {
    await runBinary(TAR, ['-xzf', file, '-C', dir], { timeoutMs: 10 * 60_000 });
    return { backup: safe, checkedAt: nowIso(), ...inspectUnpacked(dir) };
  } finally {
    fs.rmSync(dir, CLEANUP);
  }
}

/** Stage a restore; it is applied on the next start, before the database is opened. A damaged backup is refused. */
export async function stageRestore(name) {
  const { safe, file } = backupFile(name);
  const staging = path.join(paths.tmp, 'restore-staging');
  fs.rmSync(staging, CLEANUP);
  fs.mkdirSync(staging, { recursive: true });
  await runBinary(TAR, ['-xzf', file, '-C', staging], { timeoutMs: 10 * 60_000 });
  const found = inspectUnpacked(staging);
  // A missing upload loses one recording; a damaged database would replace everything with nothing.
  if (found.damaged) {
    fs.rmSync(staging, CLEANUP);
    throw invalid(found.problem);
  }
  fs.writeFileSync(paths.restoreMarker, JSON.stringify({ backup: safe, stagedAt: nowIso(), staging }));
  return { staged: safe, ...(found.problem ? { warning: found.problem } : {}), note: 'Restart the app (scripts\\stop.ps1 then scripts\\start.ps1) to apply the restore.' };
}

/** Called at boot. Keeps the current database as app.db.pre-restore-<time>. */
export function applyPendingRestore(log) {
  if (!fs.existsSync(paths.restoreMarker)) return null;
  const marker = JSON.parse(fs.readFileSync(paths.restoreMarker, 'utf8'));
  const stamp = nowIso().replace(/[:.]/g, '-');
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${paths.db}${suffix}`;
    if (fs.existsSync(f)) fs.renameSync(f, `${paths.db}.pre-restore-${stamp}${suffix}`);
  }
  fs.copyFileSync(path.join(marker.staging, 'app.db'), paths.db);
  if (fs.existsSync(path.join(marker.staging, 'uploads'))) fs.cpSync(path.join(marker.staging, 'uploads'), paths.uploads, { recursive: true, force: false, errorOnExist: false });
  fs.rmSync(marker.staging, { recursive: true, force: true });
  fs.rmSync(paths.restoreMarker, { force: true });
  log?.warn('restore applied', { backup: marker.backup, previousDatabase: `app.db.pre-restore-${stamp}` });
  return marker.backup;
}
