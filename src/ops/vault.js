// The backup vault: the app's data in a folder his cloud drive syncs (Google Drive for desktop: G:\My Drive, 5 TB on
// his plan; OneDrive) or on a USB disk. Each upload he keeps (takes, photos, pages) is stored ONCE, named by its
// SHA-256, and a snapshot is the database (gzip) plus a manifest naming the uploads it needs: a day's backup adds a
// few MB, not another copy of every take (full archives of 1.4 GB each had filled the laptop's disk).
// - Nothing half-written: every file is written as .part and renamed when complete (a sync tool never uploads half a
//   file), a snapshot folder is renamed into place only after its manifest, and each new upload is read back and its
//   hash checked before it counts.
// - Each snapshot is checked once written: its database unpacked aside (hash, SQLite's integrity check), every upload
//   it names present at its size, every upload its database names in it. Each run also re-hashes the two stored
//   uploads checked longest ago and stores a damaged one again from the laptop.
// - Kept by a calendar (KEEP): the newest few, the last of each of the newest 30 days, the first of each of the newest
//   12 months; an upload no kept snapshot names goes with them, a day later.
// - Google Drive for desktop holds each new file on this laptop until it has uploaded it (its cache is on C:, and G:
//   reports that drive's free space), so writing stops while it would leave less than the app's own floor
//   (MIN_FREE_BYTES, which renders need); the next backup carries on from what is already stored.
// - The folder is not trusted on the way back: anyone with his Google account could write there. A manifest must name
//   its own folder, sizes and hashes are held to what it says, a database with a view or trigger is refused
//   (backup.js), and a snapshot this app did not make (its manifest is not in data\vault-known.json) restores only
//   when he says he trusts it; after any restore publishing stays stopped (after-restore.js).
// - A snapshot restores through the app's own restore-at-start (backup.js): laid out as an unpacked backup, checked,
//   staged, applied when the app next starts.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../config.js';
import { snapshotDatabase } from '../db/snapshot.js';
import { AppError, invalid, MissingRequirementError, notFound } from '../core/errors.js';
import { nowIso, sha256File } from '../core/util.js';
import { MIN_FREE_BYTES } from './prune.js';
import { foreignSchema, keptUpload, relativeUpload, restoreStaging, stageUnpacked, validateCopyToDir, validRelative } from './backup.js';

export const VAULT_DIR = 'ai-social-manager-vault';
export const KEEP = Object.freeze({ recent: 3, daily: 30, monthly: 12 });
// A vault whose newest snapshot is older than this is called out (the daily backup has missed more than a day).
export const STALE_MS = 36 * 3600_000;
const SNAPSHOT_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
const SHA256 = /^[0-9a-f]{64}$/;
// A file the app is still writing (x.part, x.part.mp4): renamed into place when complete, backed up then.
const IN_PROGRESS = /\.part(\.[a-z0-9]{1,5})?$/i;
// Leftovers (an upload nothing names, a .part from a run cut short) go only once this old: a run still writing is
// never pulled from under itself.
const LEFTOVER_AGE_MS = 24 * 3600_000;
// A snapshot stamped later than now + this was not made by this laptop (stamps come from its own clock; a few minutes
// cover a clock correction): it is never listed, offered, restored, or counted by the calendar.
const FUTURE_SLACK_MS = 15 * 60_000;
// What a manifest may claim: this app's database is ~10 MB (20 times today's, at least 500 MB), its manifest ~20 KB.
// A bigger claim is not believed.
const maxDbBytes = () => Math.max(500e6, 20 * (fs.existsSync(paths.db) ? fs.statSync(paths.db).size : 0));
const MAX_MANIFEST_BYTES = 64e6;
// How many of the newest snapshots are looked at for the newest one this app made (status, staleness, the default).
const KNOWN_LOOKBACK = 5;
// Stored uploads re-hashed per run, the longest unchecked first (with "stream files" each one is downloaded).
const REHASH_PER_RUN = 2;
const CLEANUP = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
const INDEX = () => path.join(paths.data, 'cache', 'vault-index.json');
const CHECKED = () => path.join(paths.data, 'cache', 'vault-checked.json');
// The manifests this app wrote (only on this laptop, never in a backup): a snapshot on it is one it made.
const KNOWN = () => path.join(paths.data, 'vault-known.json');

const rootOf = (dir) => path.join(dir, VAULT_DIR);
const snapsOf = (root) => path.join(root, 'snapshots');
const blobPath = (root, sha) => path.join(root, 'blobs', sha.slice(0, 2), sha);
const gb = (n) => (n / 1e9).toFixed(2);
const firstLine = (err) => String(err?.message ?? err).split('\n')[0].slice(0, 300);
const plural = (n, one, many) => (n === 1 ? one : many);
const sha256Of = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const stampTime = (s) => Date.parse(`${s.slice(0, 10)}T${s.slice(11, 13)}:${s.slice(14, 16)}:${s.slice(17, 19)}.${s.slice(20, 23)}Z`);
const notFuture = (now) => (s) => SNAPSHOT_NAME.test(s) && stampTime(s) <= now + FUTURE_SLACK_MS;

/** The backup folder as it must be before anything opens it: a full path on a drive letter, never a network share. */
function assertLocalFolder(dir) {
  const s = String(dir ?? '');
  if (!/^[a-zA-Z]:[\\/]/.test(s) || /^[\\/]{2}/.test(s)) throw invalid('The backup folder must be a full path on a drive letter (e.g. G:\\My Drive), not a network share');
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function sizeOf(p) {
  try {
    return (await fsp.stat(p)).size;
  } catch {
    return -1;
  }
}

function freeBytes(statfs, dir) {
  try {
    const s = statfs(dir);
    const n = Number(s.bavail) * Number(s.bsize);
    return Number.isFinite(n) ? n : Infinity;
  } catch {
    return Infinity; // this system cannot say: a write to a full disk still fails, and nothing half-written counts
  }
}

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) ?? fallback;
  } catch {
    return fallback;
  }
}

/** A stream that refuses more than `max` bytes (what the manifest said): a planted file cannot fill the disk. */
const capped = (max, what) => {
  let seen = 0;
  return new Transform({
    transform(chunk, enc, done) {
      seen += chunk.length;
      done(seen > max ? invalid(`${what} is bigger than its manifest says`) : null, chunk);
    },
  });
};

/** Every file under a local `dir` (relative paths with /); `keep` filters on the full path. Links are never followed. */
function walk(dir, keep = () => true, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (!keep(p)) return [];
    if (e.isDirectory()) return walk(p, keep, base);
    return e.isFile() ? [path.relative(base, p).split(path.sep).join('/')] : [];
  });
}

/** The same in the vault, without blocking: a cloud drive's folder can be slow to answer. */
async function walkVault(dir, base = dir) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walkVault(p, base));
    else if (e.isFile()) out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

/** `n` items picked at random (Fisher-Yates on a copy). */
function pick(list, n) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.slice(0, Math.max(0, n));
}

/**
 * A manifest this app wrote for the folder it is in, or a refusal: it must name that folder's stamp and a time just
 * after it, and a path, hash or size this app would never write is not followed.
 */
function checkedManifest(m, stamp) {
  const t = stampTime(stamp);
  const made = Date.parse(m?.createdAt ?? '');
  if (m?.app !== 'ai-social-manager' || m.version !== 1 || m.stamp !== stamp || !(made >= t && made <= t + LEFTOVER_AGE_MS)
    || !Array.isArray(m.uploads) || !SHA256.test(m.db?.sha256 ?? '') || !Number.isSafeInteger(m.db?.bytes) || m.db.bytes <= 0 || m.db.bytes > maxDbBytes()) {
    throw invalid('That snapshot\'s manifest is not one this app wrote for it');
  }
  for (const u of m.uploads) {
    if (!validRelative(u?.rel) || !SHA256.test(u?.sha256 ?? '') || !Number.isSafeInteger(u?.bytes) || u.bytes < 0) {
      throw invalid('That snapshot names an upload this app would never write (a bad path, hash or size)');
    }
  }
  return m;
}

/** The checked manifest of a snapshot folder and the SHA-256 of its bytes (what data\vault-known.json lists). */
async function readManifest(snapDir, stamp) {
  const file = path.join(snapDir, 'manifest.json');
  if (await sizeOf(file) > MAX_MANIFEST_BYTES) throw invalid('That snapshot\'s manifest is far bigger than any this app writes');
  const bytes = await fsp.readFile(file);
  return { m: checkedManifest(JSON.parse(bytes.toString('utf8')), stamp), sha256: sha256Of(bytes) };
}

async function snapshotDir(dir, stamp) {
  assertLocalFolder(dir);
  const s = String(stamp ?? '');
  const snapDir = path.join(snapsOf(rootOf(dir)), s);
  if (!notFuture(Date.now())(s) || !await exists(path.join(snapDir, 'manifest.json'))) throw notFound('Snapshot');
  return snapDir;
}

const knownManifests = () => {
  const k = readJsonFile(KNOWN(), {});
  return new Set(Array.isArray(k.manifests) ? k.manifests.filter((h) => SHA256.test(h)) : []);
};

function rememberManifest(sha256) {
  const next = [...[...knownManifests()].filter((h) => h !== sha256), sha256].slice(-2000);
  fs.writeFileSync(KNOWN(), JSON.stringify({ about: 'Vault snapshots this app made (src/ops/vault.js). A restore of any other needs his explicit trust.', manifests: next }));
}

/** The snapshots in the vault, newest first (stamps); a folder stamped in the future is left out. */
export async function listVaultSnapshots(dir, now = Date.now()) {
  assertLocalFolder(dir);
  const snaps = snapsOf(rootOf(dir));
  if (!await exists(snaps)) return [];
  const names = (await fsp.readdir(snaps)).filter(notFuture(now)).sort().reverse();
  const complete = await Promise.all(names.map((n) => exists(path.join(snaps, n, 'manifest.json'))));
  return names.filter((n, i) => complete[i]);
}

/**
 * Which snapshots the calendar keeps: the newest `recent`, the newest of each of the newest `daily` days, and the
 * first of each of the newest `monthly` months (stamps are UTC).
 */
export function snapshotsToKeep(stamps, keep = KEEP) {
  const newest = stamps.filter((s) => SNAPSHOT_NAME.test(s)).sort().reverse();
  const lastOfDay = new Map();
  for (const s of newest) if (!lastOfDay.has(s.slice(0, 10))) lastOfDay.set(s.slice(0, 10), s);
  const firstOfMonth = new Map();
  for (const s of [...newest].reverse()) if (!firstOfMonth.has(s.slice(0, 7))) firstOfMonth.set(s.slice(0, 7), s);
  return new Set([
    ...newest.slice(0, keep.recent),
    ...[...lastOfDay.values()].slice(0, keep.daily),
    ...[...firstOfMonth.values()].sort().reverse().slice(0, keep.monthly),
  ]);
}

/** Hashes of files unchanged since the last run (same size and modified time) are reused: a run reads only what is new. */
async function hashed(rel, file, index) {
  const st = await fsp.stat(file);
  const known = index[rel];
  if (known && known.size === st.size && known.mtimeMs === st.mtimeMs && SHA256.test(known.sha256 ?? '')) return known;
  return { size: st.size, mtimeMs: st.mtimeMs, sha256: await sha256File(file) };
}

/** Copy one upload into the vault under its hash: written as a .part of its own, read back, checked, then renamed. */
async function putBlob(root, file, sha256) {
  const dest = blobPath(root, sha256);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.part`;
  try {
    await pipeline(fs.createReadStream(file), fs.createWriteStream(part));
    if (await sha256File(part) !== sha256) throw new Error(`the copy of ${path.basename(file)} read back differently (it changed while it was copied, or the drive wrote it wrong)`);
    await fsp.rename(part, dest);
  } catch (err) {
    await fsp.rm(part, { force: true });
    throw err;
  }
}

/**
 * Store the bytes of one hash from the first of its files still there. False when every one was removed while the
 * backup ran (then it is no longer an upload); any other failure, the vault's side included, is thrown.
 */
async function storeFromAny(root, sources, sha256) {
  for (const s of sources) {
    const file = path.join(paths.uploads, ...s.rel.split('/'));
    try {
      await putBlob(root, file, sha256);
      return true;
    } catch (err) {
      if (err?.code !== 'ENOENT' || await exists(file)) throw err;
    }
  }
  return false;
}

/**
 * Re-hash the stored uploads checked longest ago (never-checked first). A damaged one is stored again from the
 * laptop's copy; one that cannot be (the copy changed since) is counted as damaged.
 */
async function rehashOldest(root, candidates, found) {
  const checked = readJsonFile(CHECKED(), {});
  const distinct = [...new Map(candidates.map((u) => [u.sha256, u])).values()];
  const order = [...distinct].sort((a, b) => String(checked[a.sha256] ?? '').localeCompare(String(checked[b.sha256] ?? '')));
  const result = { rehashed: 0, repaired: 0, damaged: 0 };
  const next = { ...checked };
  for (const u of order.slice(0, REHASH_PER_RUN)) {
    if (await sha256File(blobPath(root, u.sha256)) !== u.sha256) {
      try {
        if (await storeFromAny(root, found.filter((f) => f.sha256 === u.sha256), u.sha256)) result.repaired += 1;
        else result.damaged += 1;
      } catch {
        result.damaged += 1;
      }
    }
    next[u.sha256] = nowIso();
    result.rehashed += 1;
  }
  const named = new Set(distinct.map((u) => u.sha256));
  fs.writeFileSync(CHECKED(), JSON.stringify(Object.fromEntries(Object.entries(next).filter(([sha]) => named.has(sha)))));
  return result;
}

/** The uploads the snapshot's database names, as backup.json has them: { [assetId]: { relative, cache, sha256 } }. */
function assetsOf(dbFile) {
  const snap = new DatabaseSync(dbFile, { readOnly: true });
  try {
    return Object.fromEntries(snap.prepare('SELECT id, path, origin, sha256 FROM assets').all().map((a) => {
      const relative = relativeUpload(a.path);
      return [a.id, { relative, cache: a.origin === 'pexels' && Boolean(relative?.startsWith('stock/')), sha256: a.sha256 || null }];
    }));
  } finally {
    snap.close();
  }
}

/**
 * Remove the snapshots the calendar no longer keeps, then the uploads no kept snapshot names (a day old or more). The
 * snapshot just written is always kept; a folder stamped in the future is neither counted nor touched.
 */
async function prune(root, keep, newStamp, now = Date.now()) {
  const snaps = snapsOf(root);
  const stamps = (await fsp.readdir(snaps)).filter(notFuture(now));
  const kept = new Set([...snapshotsToKeep(stamps, keep), newStamp]);
  // What every kept snapshot names is read BEFORE anything is removed; if one cannot be read, no upload is removed.
  const named = new Set();
  let known = true;
  for (const s of kept) {
    try {
      for (const u of (await readManifest(path.join(snaps, s), s)).m.uploads) named.add(u.sha256);
    } catch {
      known = false;
    }
  }
  const dropped = stamps.filter((s) => !kept.has(s));
  for (const s of dropped) await fsp.rm(path.join(snaps, s), CLEANUP);
  let removedUploads = 0;
  if (known) {
    const blobs = path.join(root, 'blobs');
    for (const rel of await walkVault(blobs)) {
      const name = path.basename(rel);
      if (!((SHA256.test(name) && !named.has(name)) || name.endsWith('.part'))) continue;
      const file = path.join(blobs, rel);
      if (now - (await fsp.stat(file)).mtimeMs < LEFTOVER_AGE_MS) continue;
      await fsp.rm(file, { force: true });
      removedUploads += 1;
    }
  }
  return { droppedSnapshots: dropped.length, removedUploads, ...(known ? {} : { note: 'unused uploads were not removed: a kept snapshot could not be read' }) };
}

/**
 * Check a snapshot without touching the live data: its manifest, its database (unpacked aside: size and hash as the
 * manifest says, no view or trigger, SQLite's integrity check, row counts), every upload it names present at its
 * size, and every upload its database names in it (what a restore needs). `known`: whether this app made it.
 * `sample`: also hash that many uploads picked at random; `deep`: hash them all (with Google Drive's "stream files"
 * each one hashed is downloaded).
 */
export async function verifyVaultSnapshot(dir, stamp, { sample = 0, deep = false, statfs = fs.statfsSync } = {}) {
  const root = rootOf(dir);
  const snapDir = await snapshotDir(dir, stamp);
  const { m, sha256 } = await readManifest(snapDir, stamp);
  const base = { stamp, createdAt: m.createdAt, checkedAt: nowIso(), known: knownManifests().has(sha256), uploads: m.uploads.length, bytes: m.uploads.reduce((t, u) => t + u.bytes, 0) };
  const free = freeBytes(statfs, paths.data);
  if (free < m.db.bytes + 500e6) throw new MissingRequirementError(`Not enough free disk to check this snapshot (${gb(free)} GB free, about ${gb(m.db.bytes + 500e6)} GB needed)`, 'Free some space first.');
  fs.mkdirSync(paths.tmp, { recursive: true });
  const work = fs.mkdtempSync(path.join(paths.tmp, 'vault-check-'));
  try {
    const dbFile = path.join(work, 'app.db');
    await pipeline(fs.createReadStream(path.join(snapDir, 'app.db.gz')), zlib.createGunzip(), capped(m.db.bytes, 'The database in that snapshot'), fs.createWriteStream(dbFile));
    if (await sha256File(dbFile) !== m.db.sha256) return { ...base, ok: false, problem: 'The database in this snapshot does not match its hash' };
    let integrity;
    let holds;
    const snap = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const foreign = foreignSchema(snap);
      if (foreign.length) return { ...base, ok: false, problem: `The database in this snapshot holds what this app never makes (${foreign.slice(0, 3).join(', ')})` };
      integrity = snap.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]).join('; ');
      const count = (t) => snap.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
      holds = { contentItems: count('content_items'), versions: count('content_versions'), assets: count('assets'), posts: count('posts') };
    } finally {
      snap.close();
    }
    if (integrity !== 'ok') return { ...base, ...holds, ok: false, problem: `The database in this snapshot is damaged (${integrity.slice(0, 160)})` };
    const rels = new Set(m.uploads.map((u) => u.rel));
    const unlisted = Object.values(m.assets ?? {}).filter((a) => !a?.cache && !(a?.relative && rels.has(a.relative))).length;
    const distinct = [...new Map(m.uploads.map((u) => [u.sha256, u])).values()];
    const sizes = await Promise.all(distinct.map((u) => sizeOf(blobPath(root, u.sha256))));
    const missing = distinct.filter((u, i) => sizes[i] !== u.bytes).length;
    const present = distinct.filter((u, i) => sizes[i] === u.bytes);
    const toHash = deep ? present : pick(present, sample);
    let changed = 0;
    for (const u of toHash) if (await sha256File(blobPath(root, u.sha256)) !== u.sha256) changed += 1;
    const problem = missing ? `${missing} ${plural(missing, 'upload it names is', 'uploads it names are')} missing from the vault or cut short`
      : unlisted ? `${unlisted} ${plural(unlisted, 'upload its database names is', 'uploads its database names are')} not in it (not on this laptop when it was taken)`
        : changed ? `${changed} ${plural(changed, 'upload', 'uploads')} failed the hash check` : null;
    return { ...base, ...holds, ok: !problem, hashed: toHash.length, ...(problem ? { problem } : {}) };
  } finally {
    fs.rmSync(work, CLEANUP);
  }
}

const README = `This folder is the AI Social Manager backup vault. The app writes it; never edit files here.
- snapshots/<time>/app.db.gz: the app's database at that time (gzip); manifest.json there names the uploads it needs.
- blobs/<ab>/<sha256>: each upload (takes, photos, pages) stored once, named by its SHA-256.
To restore: in the app, Operations -> Controls & backups -> Restore from the vault (applied when the app restarts).
By hand: gunzip app.db.gz to data\\app.db, and copy each upload in manifest.json from blobs\\<first 2 letters>\\<sha256>
to data\\uploads\\<rel>.
Old snapshots go by a calendar (the newest 3, the last of each of the newest 30 days, the first of each of the
newest 12 months); an upload no kept snapshot names goes with them.
`;

/**
 * A snapshot of the app into the vault in `dir` (the backup folder): the database (VACUUM INTO) first, so every
 * upload it names is on disk before the uploads are read; every kept upload stored once; then the database (gzip)
 * and the manifest; then old snapshots pruned, two stored uploads re-hashed, and the new snapshot checked.
 * Returns { stamp, uploads, bytes, newUploads, newBytes, dbBytes, pruned, rehash, check }.
 */
export async function createVaultSnapshot(db, { dir, keep = KEEP, statfs = fs.statfsSync, minFree = MIN_FREE_BYTES, signal = null, log = () => {}, getDriveType } = {}) {
  if (!dir) throw invalid('No backup folder is set (Setup → Advanced → backup folder)');
  assertLocalFolder(dir);
  // Checked at write time too, not only when saved: a value stored before the check, or restored from an older
  // backup, must not send his recordings to a network share.
  await validateCopyToDir(dir, getDriveType ? { getDriveType } : {});
  if (!await exists(dir)) throw invalid(`The backup folder ${dir} is not reachable: is Google Drive for desktop running and signed in?`);
  // A local folder can still be a link to a share (junction / symlink): judge where it really points, before
  // anything is written there.
  if (/^[/\\]{2}/.test(await fsp.realpath(dir))) throw invalid('The backup folder points to a network share (through a link). Use a real local folder.');
  const root = rootOf(dir);
  const snaps = snapsOf(root);
  await fsp.mkdir(snaps, { recursive: true });
  if (/^[/\\]{2}/.test(await fsp.realpath(root))) throw invalid('The vault folder points to a network share (through a link). Use a real local folder.');
  if (!await exists(path.join(root, 'README.txt'))) await fsp.writeFile(path.join(root, 'README.txt'), README);
  const now = Date.now();
  for (const n of (await fsp.readdir(snaps)).filter((x) => x.endsWith('.part'))) {
    const p = path.join(snaps, n);
    if (now - (await fsp.stat(p)).mtimeMs >= LEFTOVER_AGE_MS) await fsp.rm(p, CLEANUP);
  }
  const stamp = nowIso().replace(/[:.]/g, '-');
  const part = path.join(snaps, `${stamp}.part`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  const work = fs.mkdtempSync(path.join(paths.tmp, 'vault-'));
  try {
    const dbFile = path.join(work, 'app.db');
    await snapshotDatabase(db, dbFile);

    // Every kept upload: hashed (unchanged files reuse their hash), stored once. A file still being written (.part)
    // is not an upload yet; one removed while the backup runs is no longer one.
    const index = readJsonFile(INDEX(), {});
    const nextIndex = {};
    const found = [];
    for (const rel of walk(paths.uploads, (p) => keptUpload(p) && !IN_PROGRESS.test(p))) {
      signal?.throwIfAborted();
      try {
        const entry = await hashed(rel, path.join(paths.uploads, ...rel.split('/')), index);
        nextIndex[rel] = entry;
        found.push({ rel, sha256: entry.sha256, bytes: entry.size });
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
    }
    const distinct = [...new Map(found.map((u) => [u.sha256, u])).values()];
    const sizes = await Promise.all(distinct.map((u) => sizeOf(blobPath(root, u.sha256))));
    const toStore = distinct.filter((u, i) => sizes[i] !== u.bytes);
    const toStoreBytes = toStore.reduce((t, u) => t + u.bytes, 0);
    const lost = new Set();
    let newBytes = 0;
    for (const [i, u] of toStore.entries()) {
      signal?.throwIfAborted();
      // The lower of the two: a cloud drive keeps a new file in its cache on this laptop until it is uploaded.
      const free = Math.min(freeBytes(statfs, root), freeBytes(statfs, paths.data));
      if (free - u.bytes < minFree) {
        throw new MissingRequirementError(
          `Backup to ${dir} paused at ${gb(free)} GB free on this laptop (Google Drive keeps each new file here until it has uploaded it): ${i} of ${toStore.length} new uploads stored, ${gb(newBytes)} of ${gb(toStoreBytes)} GB`,
          'The next backup carries on from there. To finish sooner, free some space (Operations: old full backups, old renders), then Back up now.');
      }
      if (await storeFromAny(root, found.filter((f) => f.sha256 === u.sha256), u.sha256)) newBytes += u.bytes;
      else lost.add(u.sha256);
    }
    const uploads = found.filter((f) => !lost.has(f.sha256));
    fs.mkdirSync(path.dirname(INDEX()), { recursive: true });
    fs.writeFileSync(INDEX(), JSON.stringify(nextIndex));

    // The database and the manifest, in a .part folder renamed into place when complete.
    await fsp.mkdir(part, { recursive: true });
    const dbSha = await sha256File(dbFile);
    await pipeline(fs.createReadStream(dbFile), zlib.createGzip({ level: 9 }), fs.createWriteStream(path.join(part, 'app.db.gz')));
    const manifest = {
      version: 1, app: 'ai-social-manager', createdAt: nowIso(), stamp, uploadsRoot: paths.uploads,
      db: { file: 'app.db.gz', sha256: dbSha, bytes: fs.statSync(dbFile).size },
      uploads, assets: assetsOf(dbFile),
    };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 1)}\n`, 'utf8');
    await fsp.writeFile(path.join(part, 'manifest.json'), manifestBytes);
    await fsp.rename(part, path.join(snaps, stamp));
    rememberManifest(sha256Of(manifestBytes));
    const newUploads = toStore.length - lost.size;
    log(`vault: snapshot ${stamp}: ${newUploads} new upload(s) stored (${gb(newBytes)} GB), ${uploads.length} in all`);
    const pruned = await prune(root, keep, stamp, now);
    const stored = new Set(toStore.map((u) => u.sha256));
    const rehash = await rehashOldest(root, uploads.filter((u) => !stored.has(u.sha256)), uploads);
    const check = await verifyVaultSnapshot(dir, stamp, { statfs });
    return { stamp, uploads: uploads.length, bytes: uploads.reduce((t, u) => t + u.bytes, 0), newUploads, newBytes, dbBytes: manifest.db.bytes, pruned, rehash, check };
  } catch (err) {
    await fsp.rm(part, CLEANUP);
    throw err;
  } finally {
    fs.rmSync(work, CLEANUP);
  }
}

/** Lay a checked manifest's snapshot out as an unpacked backup in `staging`; sizes held to the manifest, hashes checked. */
async function unpackManifest(root, snapDir, m, stamp, staging, statfs) {
  const need = 3 * m.uploads.reduce((t, u) => t + u.bytes, 0) + 2 * m.db.bytes + 500e6;
  const free = freeBytes(statfs, paths.data);
  if (free < need) throw new MissingRequirementError(`Not enough free disk to restore this snapshot (${gb(free)} GB free, about ${gb(need)} GB needed)`, 'Free some space first; nothing was changed.');
  fs.mkdirSync(path.join(staging, 'uploads'), { recursive: true });
  const dbFile = path.join(staging, 'app.db');
  await pipeline(fs.createReadStream(path.join(snapDir, 'app.db.gz')), zlib.createGunzip(), capped(m.db.bytes, 'The database in that snapshot'), fs.createWriteStream(dbFile));
  if (await sha256File(dbFile) !== m.db.sha256) throw invalid('The database in that snapshot does not match its hash');
  for (const u of m.uploads) {
    const blob = blobPath(root, u.sha256);
    if (await sizeOf(blob) !== u.bytes) throw invalid(`The upload ${u.rel} is missing from the vault or cut short`);
    const dest = path.join(staging, 'uploads', ...u.rel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await pipeline(fs.createReadStream(blob), capped(u.bytes, `The upload ${u.rel}`), fs.createWriteStream(dest));
    if (await sha256File(dest) !== u.sha256) throw invalid(`The upload ${u.rel} in the vault failed its hash check`);
  }
  fs.writeFileSync(path.join(staging, 'backup.json'), JSON.stringify({ version: 2, uploadsRoot: m.uploadsRoot, assets: m.assets ?? {}, createdAt: m.createdAt, contains: ['app.db', 'uploads/'], from: `vault snapshot ${stamp}`, app: 'ai-social-manager' }, null, 2));
  return { stamp, uploads: m.uploads.length };
}

/**
 * Lay a vault snapshot out as an unpacked backup (app.db, uploads/, backup.json) in `staging`, each file held to the
 * size and hash its manifest says. Refused up front when this laptop cannot hold it three times over (Google Drive's
 * cache of what it downloads, the staged copy, the installed copy) with room to spare.
 */
export async function unpackVaultSnapshot(dir, stamp, staging, { statfs = fs.statfsSync } = {}) {
  const snapDir = await snapshotDir(dir, stamp);
  const { m } = await readManifest(snapDir, stamp);
  return unpackManifest(rootOf(dir), snapDir, m, stamp, staging, statfs);
}

/**
 * Stage a restore of a vault snapshot (database and uploads); it is applied when the app next starts. A snapshot this
 * app did not make is refused unless `trustUnknown` (his explicit "yes, it is mine"); the manifest read for that
 * decision is the one the restore is held to.
 */
export async function stageVaultRestore(dir, stamp, { statfs = fs.statfsSync, trustUnknown = false } = {}) {
  const snapDir = await snapshotDir(dir, stamp);
  const { m, sha256 } = await readManifest(snapDir, stamp);
  const known = knownManifests().has(sha256);
  if (!known && !trustUnknown) {
    throw new AppError('untrusted_snapshot', 'This snapshot was not made by the app on this laptop (or the app\'s list of its snapshots is gone: a new PC or a reinstall). Restore it only if you are sure it is yours: afterwards publishing stays stopped and Telegram must be paired again.', { status: 409 });
  }
  const staging = restoreStaging();
  fs.rmSync(staging, CLEANUP);
  fs.mkdirSync(staging, { recursive: true });
  try {
    await unpackManifest(rootOf(dir), snapDir, m, stamp, staging, statfs);
  } catch (err) {
    fs.rmSync(staging, CLEANUP);
    throw err;
  }
  return { ...await stageUnpacked(staging, `vault snapshot ${stamp}`, { trust: known ? 'known' : 'unknown' }), known };
}

/**
 * What Operations shows: is the folder there, the newest snapshot, how many are kept, and whether it is stale. The
 * staleness, and the snapshot Test vault and Restore start from, go by the newest one this app made (`newestKnown`,
 * among the newest few), so a folder someone put there cannot hide a backup that stopped.
 */
export async function vaultStatus(dir, now = Date.now()) {
  if (!dir) return { configured: false };
  try {
    assertLocalFolder(dir);
    if (!await exists(dir)) return { configured: true, dir, reachable: false, problem: `${dir} is not reachable: is Google Drive for desktop running and signed in?` };
    const stamps = await listVaultSnapshots(dir, now);
    if (!stamps.length) return { configured: true, dir, reachable: true, count: 0, stamps: [], stale: true };
    const known = knownManifests();
    const looked = [];
    for (const stamp of stamps.slice(0, KNOWN_LOOKBACK)) {
      try {
        const { m, sha256 } = await readManifest(path.join(snapsOf(rootOf(dir)), stamp), stamp);
        looked.push({ stamp, createdAt: m.createdAt, uploads: m.uploads.length, bytes: m.uploads.reduce((t, u) => t + u.bytes, 0), known: known.has(sha256) });
      } catch {
        looked.push({ stamp, unreadable: true, known: false });
      }
      if (looked.at(-1).known) break;
    }
    const newest = looked[0];
    const newestKnown = looked.find((s) => s.known) ?? null;
    const judged = newestKnown ?? (newest.unreadable ? null : newest);
    return { configured: true, dir, reachable: true, count: stamps.length, stamps, newest, newestKnown, stale: !(judged && now - Date.parse(judged.createdAt) < STALE_MS) };
  } catch (err) {
    return { configured: true, dir, reachable: false, problem: firstLine(err) };
  }
}
