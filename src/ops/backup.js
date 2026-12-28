// Backup and restore. A backup = consistent SQLite snapshot (VACUUM INTO) + your uploaded
// assets. Renders and exports are regenerable and excluded; secrets are excluded (DPAPI keys
// are tied to this Windows account — reconnect accounts after restoring elsewhere).
// With a backup folder set (his Google Drive: src/ops/vault.js keeps each upload there once), the copy on this
// laptop holds the database only (backup-<time>-db.tar.gz): full archives of every take had filled the disk.
// A backup keeps the app's floor (MIN_FREE_BYTES stay free): when his videos do not fit it holds the database and the small files, and says so.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { paths } from '../config.js';
import { snapshotDatabase } from '../db/snapshot.js';
import { runBinary } from '../media/ffmpeg.js';
import { invalid, MissingRequirementError, notFound } from '../core/errors.js';
import { nowIso, parseJson, safeFilename, sha256File } from '../core/util.js';
import { runPowerShell, psQuote } from '../core/powershell.js';
import { MIN_FREE_BYTES } from './prune.js';
import { lockDownRestored } from './after-restore.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

// Store portable paths per asset. A path outside uploads is unresolved, never silently ignored.
export function relativeUpload(file, root = paths.uploads) {
  const impl = /^[a-z]:[/\\]/i.test(root) ? path.win32 : path.posix;
  const rel = impl.relative(root, String(file ?? '')).replace(/\\/g, '/');
  return !rel || impl.isAbsolute(rel) || rel.split('/').some(p => p === '..' || p === '.') ? null : rel;
}
export function validRelative(rel) {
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
// A file the app is still writing (x.part, x.part.mp4; src/web/upload-part.js): renamed into place when complete, backed up then.
const IN_PROGRESS = /\.part(\.[a-z0-9]{1,5})?$/i;
export const keptUpload = (src) => !LEFT_OUT.has(relativeUpload(src)?.split('/')[0]) && !IN_PROGRESS.test(src);
// What makes a backup big: his takes and every other video file. A voice recorded in the app ends in .webm too and is kept: `voices` are
// those files (their paths in uploads).
const VIDEO_FILE = /\.(?:mp4|m4v|mov|webm|mkv|avi)$/i;
const withoutVideos = (src, voices) => keptUpload(src) && (!VIDEO_FILE.test(src) || voices.includes(relativeUpload(src)));
const voiceFiles = (db) => db.all("SELECT path FROM assets WHERE kind = 'audio_narration'").map((a) => relativeUpload(a.path)).filter(Boolean);
// A copy without his recordings: the database alone when the uploads are kept in the backup folder's vault, with the small files when the videos did not fit.
const DB_ONLY = /-db\.tar\.gz$/;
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

const inGb = (bytes, round) => `${(round(bytes / 1e8) / 10).toFixed(1)} GB`;

/**
 * What this backup can hold while MIN_FREE_BYTES stay free on the disk: { keep: which uploads, note: said when his videos stay out }. Its
 * staging copy and the archive (then the copy its check unpacks) stand on the disk together. When not even the small one fits it is
 * refused up front, which beats a half-written archive (11 Oct: tar.exe "Write error" on a full disk).
 */
function whatFits(statfs, uploads, voices) {
  const choices = uploads ? [keptUpload, (src) => withoutVideos(src, voices)] : [null];
  let free, needs;
  try {
    const s = statfs(paths.backups);
    free = Number(s.bavail) * Number(s.bsize);
    const db = fs.existsSync(paths.db) ? fs.statSync(paths.db).size : 0;
    needs = choices.map((keep) => 2 * (db + (keep && fs.existsSync(paths.uploads) ? bytesIn(paths.uploads, keep) : 0)) + MIN_FREE_BYTES);
  } catch {
    return { keep: choices[0], note: '' }; // this check only advises: if the disk or a file cannot be measured, carry on
  }
  const fits = needs.findIndex((need) => !(free < need));
  if (fits < 0) {
    throw new MissingRequirementError(`Not enough free disk for a backup (${inGb(free, Math.floor)} free, about ${inGb(needs.at(-1), Math.ceil)} needed)`,
      `Free some space, or keep fewer backups in Setup. The app leaves ${inGb(MIN_FREE_BYTES, Math.round)} of the disk free. Your earlier backups are untouched.`);
  }
  return { keep: choices[fits], note: fits ? `Saved without your videos: ${inGb(free, Math.floor)} free, ${inGb(needs[0], Math.ceil)} needed.` : '' };
}

/** What the archive says it holds; `uploadsKept: false`: a restore leaves the uploads on this laptop where they are. */
function holding(uploads, note, voices) {
  if (!uploads) return { contains: ['app.db'], uploadsKept: false, uploadsAt: 'the backup folder\'s vault (Setup → Advanced)' };
  if (note) return { contains: ['app.db', 'uploads/ (without the videos)'], uploadsKept: false, uploadsAt: 'this laptop', withoutVideos: true, voices };
  return { contains: ['app.db', 'uploads/'] };
}

// ---- Offsite copy path validation (Fix 2) ----

/** Ask Windows for the DriveType of the given drive letter (3 = local, 4 = network). */
async function defaultGetDriveType(letter) {
  if (process.platform !== 'win32') return 3; // non-Windows: no network-drive concept
  try {
    const out = await runPowerShell(`(Get-CimInstance Win32_LogicalDisk -Filter ${psQuote('DeviceID=\'' + letter + ':\'')}).DriveType`);
    const n = Number(out.trim());
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0; // could not check: validateCopyToDir refuses 0 (fail closed)
  }
}

/**
 * Validate a copyToDir value before it is saved to settings.
 * - Empty / falsy: valid (no offsite copy configured).
 * - UNC paths (\\server\share or //server/share): rejected — would send the archive over
 *   the network and leak the NTLM hash on Windows.
 * - Non-absolute paths: rejected.
 * - Network drives (DriveType 4): rejected.
 * - Local drives (DriveType 3, including Google Drive for Desktop and OneDrive): accepted.
 *
 * `getDriveType` is injectable for tests (receives the uppercase drive letter, e.g. 'C').
 */
export async function validateCopyToDir(dir, { getDriveType = defaultGetDriveType } = {}) {
  if (!dir) return null; // empty = no second copy, always valid
  const s = String(dir);
  // UNC paths send the archive (and the Windows NTLM hash) to another machine.
  if (/^[/\\]{2}[^/\\]/.test(s)) throw invalid('The backup copy folder must not be a network (UNC) path (e.g. \\\\server\\share). Use a local folder, such as C:\\Users\\you\\OneDrive.');
  // Must be an absolute drive-letter path on Windows.
  if (!/^[a-zA-Z]:[/\\]/.test(s)) throw invalid('The backup copy folder must be a full path starting with a drive letter, e.g. C:\\Users\\you\\OneDrive');
  const driveType = await getDriveType(s[0].toUpperCase());
  if (driveType === 4) throw invalid('The backup copy folder is on a network drive. Use a local folder instead (OneDrive and Google Drive for Desktop are local drives, not network drives).');
  // Fail closed (security review 13 Oct): only a removable (2) or local (3) drive is a safe destination; 0 = could not
  // be checked or no such drive, 1 = no root, 5/6 = CD / RAM disk.
  if (driveType !== 2 && driveType !== 3) throw invalid(`The drive ${s[0].toUpperCase()}: of the backup copy folder could not be confirmed as a local drive (Windows drive type ${driveType}). Check that the drive exists, then save again.`);
  return null;
}

/**
 * A backup on this laptop. `uploads: false` (his uploads are kept in the backup folder's vault) writes the database
 * alone as backup-<time>-db.tar.gz. When his videos do not fit (whatFits), the small files go with it under the same kind of name,
 * and `note` says so. The newest `keep` of each kind are kept: a backup without his recordings never prunes a full one
 * (deleting those is his call, Operations → Backups).
 */
export async function createBackup(db, { keep = 10, uploads = true, pack = tarPack, statfs = fs.statfsSync } = {}) {
  fs.mkdirSync(paths.backups, { recursive: true });
  // A crash during an earlier backup can leave a .part archive: never a usable backup.
  for (const f of fs.readdirSync(paths.backups).filter((n) => /^backup-.*\.tar\.gz\.part$/.test(n))) fs.rmSync(path.join(paths.backups, f), { force: true });
  const voices = voiceFiles(db);
  const { keep: goesIn, note } = whatFits(statfs, uploads, voices);
  const whole = uploads && !note;
  const stamp = nowIso().replace(/[:.]/g, '-');
  const staging = path.join(paths.tmp, `backup-${stamp}`);
  const snapshot = path.join(staging, 'app.db');
  const file = path.join(paths.backups, `backup-${stamp}${whole ? '' : '-db'}.tar.gz`);
  // Written as .part and renamed when complete: a failed archive is never listed, restored, or
  // counted by the pruning below (which would otherwise remove a good backup in its place).
  const part = `${file}.part`;
  try {
    fs.mkdirSync(staging, { recursive: true });
    // The database first: an upload added meanwhile is only an extra file. One deleted in between fails the restore drill, so that
    // archive is not trusted and the older backups stay.
    await snapshotDatabase(db, snapshot);
    if (goesIn && fs.existsSync(paths.uploads)) fs.cpSync(paths.uploads, path.join(staging, 'uploads'), { recursive: true, filter: goesIn });
    const savedDb = new DatabaseSync(snapshot, { readOnly: true });
    let rows;
    try { rows = savedDb.prepare('SELECT id, path, origin, sha256 FROM assets').all(); } finally { savedDb.close(); }
    const assets = {};
    for (const a of rows) {
      const relative = relativeUpload(a.path);
      // A backup without his recordings hashes the uploads as they are on this laptop (the vault checks its own copies).
      const copy = relative ? (whole ? path.join(staging, 'uploads', relative) : path.join(paths.uploads, relative)) : null;
      assets[a.id] = { relative, cache: a.origin === 'pexels' && relative?.startsWith('stock/'),
        sha256: a.sha256 || (copy && fs.existsSync(copy) && fs.statSync(copy).isFile() ? await sha256File(copy) : null) };
    }
    fs.writeFileSync(path.join(staging, 'backup.json'), JSON.stringify({ version: 2, uploadsRoot: paths.uploads, assets, createdAt: nowIso(),
      ...holding(uploads, note, voices),
      excludes: ['media/ (re-render)', 'exports/ (re-export)', 'secrets/ (reconnect)', 'uploads/stock/ (re-download)', 'uploads/my-videos/ (your own copies)'], app: 'ai-social-manager' }, null, 2));
    await pack(part, staging);
    fs.renameSync(part, file);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  // Pruning happens only after a successful restore drill (see pruneBackups): if the drill
  // fails the new archive is kept for inspection and the older ones survive intact.
  return { file, size: fs.statSync(file).size, databaseOnly: !whole, ...(note ? { note } : {}) };
}

/**
 * Remove older archives of the same kind beyond `keep`. Called by the backup job (and scripts/ops.mjs) only after
 * the new archive has passed its restore drill, so a failed drill never deletes good backups. Returns { deleted }.
 */
export function pruneBackups(keep, databaseOnly, { protect = [], passed = null } = {}) {
  const sameKind = listBackups().filter((b) => b.databaseOnly === databaseOnly);
  // `passed` (after a failed drill): only archives that passed a drill count towards `keep`, so a lasting cause that
  // fails every drill cannot keep every daily archive until the disk is full. None passed yet: delete nothing.
  const counted = passed ? sameKind.filter((b) => passed.has(b.name)) : sameKind;
  if (passed && !counted.length) return { deleted: [] };
  // `protect`: never deleted (the archive just made: a hand-named one sorting first must not push it out).
  const kept = new Set([...protect, ...counted.slice(0, Math.max(1, keep)).map((b) => b.name)]);
  const old = sameKind.filter((b) => !kept.has(b.name));
  for (const b of old) fs.rmSync(path.join(paths.backups, b.name), { force: true });
  return { deleted: old.map((b) => b.name) };
}

export function listBackups() {
  if (!fs.existsSync(paths.backups)) return [];
  return fs
    .readdirSync(paths.backups)
    .filter((f) => /^backup-.*\.tar\.gz$/.test(f))
    .map((name) => ({ name, size: fs.statSync(path.join(paths.backups, name)).size, createdAt: fs.statSync(path.join(paths.backups, name)).mtime.toISOString(), databaseOnly: DB_ONLY.test(name) }))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * The outcome of the most recently completed ops.backup job: { ok, at } on success (with `note` when his videos did not fit) or
 * { ok: false, problem, at } on failure.  Returns null when no backup job has ever finished.
 * Reads only finished jobs (succeeded / failed) so an in-progress backup is not reported.
 * A failed backup is NEVER reported as ok=true.
 */
export function lastBackupOutcome(db) {
  const job = db.get(
    "SELECT status, last_error, result_json, finished_at, updated_at FROM jobs WHERE type = 'ops.backup' AND status IN ('succeeded', 'failed') ORDER BY updated_at DESC, rowid DESC LIMIT 1",
  );
  if (!job) return null;
  const at = job.finished_at ?? job.updated_at;
  const note = parseJson(job.result_json, null)?.note;
  if (job.status === 'succeeded') return { ok: true, at, ...(note ? { note } : {}) };
  return { ok: false, problem: job.last_error ?? 'Backup failed', at };
}

/** Delete one backup on this laptop (his click in Operations → Backups; never done by the app on its own beyond `keep`). */
export function deleteBackup(name) {
  const { safe, file } = backupFile(name);
  fs.rmSync(file, { force: true });
  return { deleted: safe };
}

const CLEANUP = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

function backupFile(name) {
  const safe = safeFilename(name);
  const file = path.join(paths.backups, safe);
  if (!/^backup-.*\.tar\.gz$/.test(safe) || !fs.existsSync(file)) throw notFound('Backup');
  return { safe, file };
}

/**
 * The views and triggers in a database. The app's own schema has none (src/db/migrations.js creates tables and
 * indexes only; test/backup-vault.test.js holds it to that), so one in a backup was not made by this app: a trigger
 * would run on the app's own writes after a restore, and a view can stand in for a table.
 */
export function foreignSchema(snapshot) {
  return snapshot.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('view', 'trigger')").all().map((r) => `${r.type} ${r.name}`);
}

/**
 * What an unpacked backup holds and whether it can be used: SQLite's integrity check on its
 * database, row counts, and the uploads its database names that are missing from it (stock
 * clips are left out of backups on purpose and are not counted). A database-only backup keeps
 * the uploads on this laptop: those must be here (the vault in the backup folder has them all), or in it (the small files).
 * A database with a view or trigger is refused before any of it is read.
 */
async function inspectUnpacked(dir) {
  const dbFile = path.join(dir, 'app.db');
  if (!fs.existsSync(dbFile)) return { ok: false, damaged: true, problem: 'This backup has no database' };
  let snapshot;
  try {
    const manifest = readManifest(dir);
    const databaseOnly = manifest.uploadsKept === false;
    const noVideos = databaseOnly && manifest.withoutVideos === true;
    snapshot = new DatabaseSync(dbFile, { readOnly: true });
    const foreign = foreignSchema(snapshot);
    if (foreign.length) return { ok: false, damaged: true, problem: `This backup's database holds what this app never makes (${foreign.slice(0, 3).join(', ')}): it is not restored` };
    const integrity = snapshot.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join('; ');
    const count = (table) => snapshot.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    const holds = { contentItems: count('content_items'), versions: count('content_versions'), assets: count('assets'), posts: count('posts') };
    // What this archive holds itself; the rest has to be on this laptop.
    const packed = (relative) => !databaseOnly || (noVideos && withoutVideos(path.join(paths.uploads, relative), manifest.voices ?? []));
    let missingUploads = 0, changedUploads = 0, lost = 0;
    for (const a of assetMap(dir, snapshot)) {
      if (a.cache) continue;
      const own = Boolean(a.relative) && packed(a.relative);
      const file = a.relative ? path.join(own ? path.join(dir, 'uploads') : paths.uploads, a.relative) : null;
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { missingUploads++; if (own) lost++; continue; }
      // The live uploads are not part of a database-only backup: they are not hashed against it.
      if (own && a.sha256 && await sha256File(file) !== a.sha256) changedUploads++;
    }
    const damaged = integrity !== 'ok';
    const missingText = noVideos && !lost
      ? `${missingUploads} video${missingUploads === 1 ? '' : 's'} this backup was saved without ${missingUploads === 1 ? 'is' : 'are'} not on this laptop any more. Choose another backup`
      : databaseOnly && !lost
      ? `${missingUploads} upload${missingUploads === 1 ? '' : 's'} this database-only backup names ${missingUploads === 1 ? 'is' : 'are'} not on this laptop: restore from the vault in your backup folder instead (it has them)`
      : `${missingUploads} upload${missingUploads === 1 ? ' is' : 's are'} missing or unresolved`;
    const problem = damaged ? `The database is damaged (${integrity.slice(0, 200)})` : missingUploads ? missingText : changedUploads ? `${changedUploads} upload(s) failed their file hash check` : null;
    return { ok: !problem, damaged, integrity, databaseOnly, ...holds, missingUploads, changedUploads, ...(problem ? { problem } : {}) };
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

/** The one folder a restore is staged in (applyPendingRestore accepts no other). */
export const restoreStaging = () => path.join(paths.tmp, 'restore-staging');

/**
 * Check a backup unpacked into the restore staging folder and mark it to be applied at the next start. A missing
 * upload loses a recording and a damaged database would replace everything with nothing: either is refused, and the
 * staged copy removed.
 */
export async function stageUnpacked(staging, label, { trust = 'local' } = {}) {
  if (path.resolve(staging) !== path.resolve(restoreStaging())) throw invalid('Invalid restore staging path');
  const found = await inspectUnpacked(staging);
  if (!found.ok) {
    fs.rmSync(staging, CLEANUP);
    throw invalid(found.problem);
  }
  // `trust`: 'local' (a backup on this laptop), 'known' (a vault snapshot this app made), 'unknown' (one it did not):
  // what the start-up does after applying it (after-restore.js).
  fs.writeFileSync(paths.restoreMarker, JSON.stringify({ backup: label, stagedAt: nowIso(), staging, trust }));
  return { staged: label, databaseOnly: found.databaseOnly, note: 'Restart the app (scripts\\stop.ps1 then scripts\\start.ps1) to apply the restore. Publishing stays stopped afterwards until you lift the emergency stop (Operations).' };
}

/** Stage a restore; it is applied on the next start, before the database is opened. A damaged backup is refused. */
export async function stageRestore(name) {
  const { safe, file } = backupFile(name);
  const staging = restoreStaging();
  fs.rmSync(staging, CLEANUP);
  fs.mkdirSync(staging, { recursive: true });
  await runBinary(TAR, ['-xzf', file, '-C', staging], { timeoutMs: 10 * 60_000 });
  return stageUnpacked(staging, safe);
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

/**
 * Called at boot. Keeps the current database as app.db.pre-restore-<time> (and the current uploads as
 * uploads.pre-restore-<time>; a database-only backup leaves the uploads where they are and puts back the small files it holds).
 */
export async function applyPendingRestore(log) {
  if (!fs.existsSync(paths.restoreMarker)) return null;
  const marker = JSON.parse(fs.readFileSync(paths.restoreMarker, 'utf8'));
  if (path.resolve(marker.staging) !== path.resolve(restoreStaging())) throw invalid('Invalid restore staging path');
  const checked = await inspectUnpacked(marker.staging);
  if (!checked.ok) throw invalid(checked.problem);
  const keepUploads = checked.databaseOnly === true;
  // A marker from before `trust` existed staged a backup on this laptop; anything unexpected counts as unknown.
  const trust = marker.trust === undefined ? 'local' : ['local', 'known'].includes(marker.trust) ? marker.trust : 'unknown';
  const restored = new DatabaseSync(path.join(marker.staging, 'app.db'));
  let changed;
  try {
    const entries = assetMap(marker.staging, restored);
    restored.exec('BEGIN IMMEDIATE');
    for (const a of entries) if (a.relative) restored.prepare('UPDATE assets SET path = ? WHERE id = ?').run(path.join(paths.uploads, a.relative), a.id);
    // In the same transaction: the database is installed locked down, or not at all (after-restore.js).
    changed = lockDownRestored(restored, trust);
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
    if (!keepUploads) fs.mkdirSync(readyUploads);
    // Into uploads that stay only what is gone from there: nothing on this laptop is written over.
    if (fs.existsSync(path.join(marker.staging, 'uploads'))) fs.cpSync(path.join(marker.staging, 'uploads'), keepUploads ? paths.uploads : readyUploads, { recursive: true, force: !keepUploads });
    for (const suffix of ['', '-wal', '-shm']) {
      const f = `${paths.db}${suffix}`;
      if (fs.existsSync(f)) { fs.renameSync(f, `${paths.db}.pre-restore-${stamp}${suffix}`); movedDb.push(suffix); }
    }
    if (!keepUploads) {
      if (fs.existsSync(paths.uploads)) { fs.renameSync(paths.uploads, previousUploads); movedUploads = true; }
      fs.renameSync(readyUploads, paths.uploads); installedUploads = true;
    }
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
  log?.warn('restore applied', { backup: marker.backup, previousDatabase: `app.db.pre-restore-${stamp}`, changed });
  return { backup: marker.backup, trust, changed };
}
