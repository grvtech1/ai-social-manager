// Backup and restore. A backup = consistent SQLite snapshot (VACUUM INTO) + your uploaded
// assets. Renders and exports are regenerable and excluded; secrets are excluded (DPAPI keys
// are tied to this Windows account — reconnect accounts after restoring elsewhere).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { paths } from '../config.js';
import { runBinary } from '../media/ffmpeg.js';
import { invalid, MissingRequirementError, notFound } from '../core/errors.js';
import { nowIso, safeFilename, sha256File } from '../core/util.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

// Store portable paths per asset. A path outside uploads is unresolved, never silently ignored.
function relativeUpload(file, root = paths.uploads) {
  const impl = /^[a-z]:[/\\]/i.test(root) ? path.win32 : path.posix;
  const rel = impl.relative(root, String(file ?? '')).replace(/\\/g, '/');
  return !rel || impl.isAbsolute(rel) || rel.split('/').some(p => p === '..' || p === '.') ? null : rel;
}
function validRelative(rel) {
  return typeof rel === 'string' && rel.length > 0 && !/[:\\]/.test(rel) && !rel.startsWith('/') && !rel.split('/').some(p => !p || p === '.' || p === '..');
}
function readManifest(dir) {
  const file = path.join(dir, 'backup.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}
function assetMap(dir, snapshot) {
  const manifest = readManifest(dir);
  return snapshot.prepare('SELECT id, path, origin, sha256 FROM assets').all().map(a => {
    const saved = manifest.version === 2 ? manifest.assets?.[a.id] : null;
    const rel = saved ? saved.relative : relativeUpload(a.path, manifest.uploadsRoot ?? paths.uploads);
    return { id: a.id, relative: validRelative(rel) ? rel : null,
      // Only the app's downloadable stock cache is optional; owned recordings never are.
      // A stock clip is optional only when its path really is in the stock cache (a manifest's
      // word alone could keep an outside path, which a later Delete would remove).
      cache: a.origin === 'pexels' && validRelative(rel) && rel.startsWith('stock/'),
      sha256: a.sha256 || saved?.sha256 || null };
  });
}

// Left out of uploads: stock clips are re-downloadable; my-videos holds your own copies of videos
// kept elsewhere (Home → Meri videos), and the frames made from them.
const LEFT_OUT = new Set(['stock', 'my-videos']);
const keptUpload = (src) => !LEFT_OUT.has(relativeUpload(src)?.split('/')[0]);
const tarPack = (file, dir) => runBinary(TAR, ['-czf', file, '-C', dir, '.'], { timeoutMs: 10 * 60_000 });

function bytesIn(dir, keep = () => true) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (!keep(p)) continue;
    if (entry.isDirectory()) total += bytesIn(p, keep);
    else if (entry.isFile()) total += fs.statSync(p).size;
  }
  return total;
}

// A backup needs room for its staging copy and the archive. Refusing up front beats a half-written
// archive (11 Oct: tar.exe "Write error" on a full disk).
function assertBackupSpace(statfs) {
  let free, data;
  try {
    const s = statfs(paths.backups);
    free = Number(s.bavail) * Number(s.bsize);
    data = (fs.existsSync(paths.db) ? fs.statSync(paths.db).size : 0) + (fs.existsSync(paths.uploads) ? bytesIn(paths.uploads, keptUpload) : 0);
  } catch {
    return; // this check only advises: if the disk or a file cannot be measured, carry on
  }
  const need = 2 * data + 200e6;
  if (Number.isFinite(free) && free < need) {
    throw new MissingRequirementError(`Not enough free disk for a backup (${(free / 1e9).toFixed(1)} GB free, about ${(need / 1e9).toFixed(1)} GB needed)`,
      `Free some space, or keep fewer backups in Setup (each one is about ${(data / 1e9).toFixed(1)} GB). Your earlier backups are untouched.`);
  }
}

export async function createBackup(db, { keep = 10, copyToDir = '', pack = tarPack, statfs = fs.statfsSync } = {}) {
  fs.mkdirSync(paths.backups, { recursive: true });
  // A crash during an earlier backup can leave a .part archive: never a usable backup.
  for (const f of fs.readdirSync(paths.backups).filter((n) => /^backup-.*\.tar\.gz\.part$/.test(n))) fs.rmSync(path.join(paths.backups, f), { force: true });
  assertBackupSpace(statfs);
  const stamp = nowIso().replace(/[:.]/g, '-');
  const staging = path.join(paths.tmp, `backup-${stamp}`);
  fs.mkdirSync(staging, { recursive: true });
  const snapshot = path.join(staging, 'app.db');
  db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  if (fs.existsSync(paths.uploads)) fs.cpSync(paths.uploads, path.join(staging, 'uploads'), { recursive: true, filter: keptUpload });
  const file = path.join(paths.backups, `backup-${stamp}.tar.gz`);
  // Written as .part and renamed when complete: a failed archive is never listed, restored, or
  // counted by the pruning below (which would otherwise remove a good backup in its place).
  const part = `${file}.part`;
  try {
    const savedDb = new DatabaseSync(snapshot, { readOnly: true });
    let rows;
    try { rows = savedDb.prepare('SELECT id, path, origin, sha256 FROM assets').all(); } finally { savedDb.close(); }
    const assets = {};
    for (const a of rows) {
      const relative = relativeUpload(a.path);
      const copy = relative ? path.join(staging, 'uploads', relative) : null;
      assets[a.id] = { relative, cache: a.origin === 'pexels' && relative?.startsWith('stock/'),
        sha256: a.sha256 || (copy && fs.existsSync(copy) && fs.statSync(copy).isFile() ? await sha256File(copy) : null) };
    }
    fs.writeFileSync(path.join(staging, 'backup.json'), JSON.stringify({ version: 2, uploadsRoot: paths.uploads, assets, createdAt: nowIso(), contains: ['app.db', 'uploads/'], excludes: ['media/ (re-render)', 'exports/ (re-export)', 'secrets/ (reconnect)', 'uploads/stock/ (re-download)', 'uploads/my-videos/ (your own copies)'], app: 'ai-social-manager' }, null, 2));
    await pack(part, staging);
    fs.renameSync(part, file);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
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
async function inspectUnpacked(dir) {
  const dbFile = path.join(dir, 'app.db');
  if (!fs.existsSync(dbFile)) return { ok: false, damaged: true, problem: 'This backup has no database' };
  let snapshot;
  try {
    snapshot = new DatabaseSync(dbFile, { readOnly: true });
    const integrity = snapshot.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join('; ');
    const count = (table) => snapshot.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    const holds = { contentItems: count('content_items'), versions: count('content_versions'), assets: count('assets'), posts: count('posts') };
    const uploadsDir = path.join(dir, 'uploads');
    let missingUploads = 0, changedUploads = 0;
    for (const a of assetMap(dir, snapshot)) {
      if (a.cache) continue;
      const file = a.relative ? path.join(uploadsDir, a.relative) : null;
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { missingUploads++; continue; }
      if (a.sha256 && await sha256File(file) !== a.sha256) changedUploads++;
    }
    const damaged = integrity !== 'ok';
    const problem = damaged ? `The database is damaged (${integrity.slice(0, 200)})` : missingUploads ? `${missingUploads} upload${missingUploads === 1 ? ' is' : 's are'} missing or unresolved` : changedUploads ? `${changedUploads} upload(s) failed their file hash check` : null;
    return { ok: !problem, damaged, integrity, ...holds, missingUploads, changedUploads, ...(problem ? { problem } : {}) };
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
    return { backup: safe, checkedAt: nowIso(), ...await inspectUnpacked(dir) };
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
  const found = await inspectUnpacked(staging);
  // A missing upload loses one recording; a damaged database would replace everything with nothing.
  if (!found.ok) {
    fs.rmSync(staging, CLEANUP);
    throw invalid(found.problem);
  }
  fs.writeFileSync(paths.restoreMarker, JSON.stringify({ backup: safe, stagedAt: nowIso(), staging }));
  return { staged: safe, ...(found.problem ? { warning: found.problem } : {}), note: 'Restart the app (scripts\\stop.ps1 then scripts\\start.ps1) to apply the restore.' };
}

/**
 * At start-up: apply a staged restore, or set it aside when it cannot be applied (the marker is
 * renamed restore-failed-<time>.json and the error logged), so one bad restore never stops the
 * app from starting on its current data.
 */
export async function applyRestoreAtBoot(log) {
  try {
    return await applyPendingRestore(log);
  } catch (err) {
    if (fs.existsSync(paths.restoreMarker)) {
      const aside = path.join(paths.data, `restore-failed-${nowIso().replace(/[:.]/g, '-')}.json`);
      fs.renameSync(paths.restoreMarker, aside);
      log?.error('restore was not applied; the app starts on its current data', { error: String(err?.message ?? err), marker: aside, note: 'Any app.db.pre-restore-* or uploads.pre-restore-* left from a partial attempt is your previous data.' });
    } else {
      log?.error('restore was not applied', { error: String(err?.message ?? err) });
    }
    return null;
  }
}

/** Called at boot. Keeps the current database as app.db.pre-restore-<time>. */
export async function applyPendingRestore(log) {
  if (!fs.existsSync(paths.restoreMarker)) return null;
  const marker = JSON.parse(fs.readFileSync(paths.restoreMarker, 'utf8'));
  if (path.resolve(marker.staging) !== path.resolve(paths.tmp, 'restore-staging')) throw invalid('Invalid restore staging path');
  const checked = await inspectUnpacked(marker.staging);
  if (!checked.ok) throw invalid(checked.problem);
  const restored = new DatabaseSync(path.join(marker.staging, 'app.db'));
  try {
    const entries = assetMap(marker.staging, restored);
    restored.exec('BEGIN IMMEDIATE');
    for (const a of entries) if (a.relative) restored.prepare('UPDATE assets SET path = ? WHERE id = ?').run(path.join(paths.uploads, a.relative), a.id);
    restored.exec('COMMIT');
  } finally { restored.close(); }
  const stamp = nowIso().replace(/[:.]/g, '-');
  const previousUploads = path.join(paths.data, `uploads.pre-restore-${stamp}`);
  const readyDb = path.join(paths.tmp, `restore-db-${stamp}`);
  const readyUploads = path.join(paths.tmp, `restore-uploads-${stamp}`);
  const movedDb = [];
  let movedUploads = false, installedUploads = false, installedDb = false;
  try {
    // Prepare all bytes before moving the current installation. A copy failure changes nothing.
    fs.copyFileSync(path.join(marker.staging, 'app.db'), readyDb);
    fs.mkdirSync(readyUploads);
    if (fs.existsSync(path.join(marker.staging, 'uploads'))) fs.cpSync(path.join(marker.staging, 'uploads'), readyUploads, { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const f = `${paths.db}${suffix}`;
      if (fs.existsSync(f)) { fs.renameSync(f, `${paths.db}.pre-restore-${stamp}${suffix}`); movedDb.push(suffix); }
    }
    if (fs.existsSync(paths.uploads)) { fs.renameSync(paths.uploads, previousUploads); movedUploads = true; }
    fs.renameSync(readyUploads, paths.uploads); installedUploads = true;
    fs.renameSync(readyDb, paths.db); installedDb = true;
  } catch (err) {
    if (installedDb) fs.rmSync(paths.db);
    if (installedUploads) fs.renameSync(paths.uploads, readyUploads);
    if (movedUploads) fs.renameSync(previousUploads, paths.uploads);
    for (const suffix of movedDb) fs.renameSync(`${paths.db}.pre-restore-${stamp}${suffix}`, `${paths.db}${suffix}`);
    throw err;
  } finally {
    fs.rmSync(readyDb, { force: true });
    fs.rmSync(readyUploads, CLEANUP);
  }
  fs.rmSync(marker.staging, { recursive: true, force: true });
  fs.rmSync(paths.restoreMarker, { force: true });
  log?.warn('restore applied', { backup: marker.backup, previousDatabase: `app.db.pre-restore-${stamp}` });
  return marker.backup;
}
