// Phase 3A: snapshot an episode's input files into a scratch job folder.
// Copies exactly what the render needs; skips synced engine outputs so they
// come from the pack instead.  Never follows symlinks or junctions.
//
// Copies:
//   stage/**          (all files, except the exclusions below)
//   research/script_* (files matching script_* at the top of research/)
//   voice/job-inputs/ (all files)
//   voice/<acceptedVoiceDir>/ (acceptedVoiceDir is a BASENAME like 'vo_v2',
//                              validated against /^vo_[A-Za-z0-9_-]{1,40}$/)
//
// Skips inside stage/:
//   timeline.json, mouth.json, ENGINE.json, rig/
//
// M3 security:
//   - destDir must NOT exist (created fresh by this function)
//   - destDir must not be inside reelDir and reelDir must not be inside destDir
//   - all copies use COPYFILE_EXCL (never overwrite)
//   - source is re-lstatted after copy to detect swap attacks (dev/ino check)
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';

// Files and directories inside stage/ that come from the engine pack, not the episode.
const STAGE_SKIP_FILES = new Set(['timeline.json', 'mouth.json', 'ENGINE.json', 'package.json']);
const STAGE_SKIP_DIRS  = new Set(['rig', 'node_modules']);

/**
 * Accepted basename pattern for the voice narration directory.
 * Must be a simple name under voice/ (no slashes, no path traversal).
 */
const VOICE_DIR_RE = /^vo_[A-Za-z0-9_-]{1,40}$/;

function unsafe(msg) {
  return Object.assign(new Error(stripAbsPaths(msg)), { code: 'riso_unsafe_path' });
}

/** Wrap a raw fs error so abs paths are stripped and code is preserved. */
function boundaryError(err) {
  if (err.code && err.code.startsWith('riso_')) return err;
  const msg = stripAbsPaths(err.message || String(err));
  const e = new Error(msg);
  e.code = err.code;
  return e;
}

/** Refuse symlinks/junctions and hard links. Uses lstatSync so the check is on the link itself. */
function refuseLink(p) {
  let stat;
  try { stat = fs.lstatSync(p); } catch { return; }
  if (stat.isSymbolicLink()) {
    throw unsafe(`Symlink or junction is not allowed: ${path.basename(p)}`);
  }
  // L2: refuse hard links (nlink > 1 on a regular file)
  if (stat.isFile() && stat.nlink > 1) {
    throw unsafe(`Hard link is not allowed: ${path.basename(p)}`);
  }
}

/**
 * Validate that `dir` is an absolute path, exists, and is not a symlink.
 * Returns the resolved real path.
 */
function validateAbsoluteDir(dir, label) {
  if (!dir || !path.isAbsolute(dir)) {
    throw unsafe(`${label} must be an absolute path`);
  }
  let stat;
  try { stat = fs.lstatSync(dir); } catch {
    throw unsafe(`${label} does not exist`);
  }
  if (stat.isSymbolicLink()) throw unsafe(`${label} must not be a symlink or junction`);
  if (!stat.isDirectory()) throw unsafe(`${label} must be a directory`);
  return fs.realpathSync.native(dir);
}

/**
 * Validate acceptedVoiceDir:
 * - must match /^vo_[A-Za-z0-9_-]{1,40}$/ (no slashes, no traversal, no absolute paths)
 * - the resolved source must stay inside reel/voice/
 * - the resolved destination must stay inside dest/voice/
 */
function validateVoiceDirName(name, reelVoiceDir, destVoiceDir) {
  if (!name || typeof name !== 'string') {
    throw unsafe('acceptedVoiceDir must be provided');
  }
  // Absolute paths are always refused
  if (path.isAbsolute(name)) {
    throw unsafe('acceptedVoiceDir must not be an absolute path');
  }
  // Must match the strict basename pattern
  if (!VOICE_DIR_RE.test(name)) {
    throw Object.assign(
      new Error(stripAbsPaths(`acceptedVoiceDir must be a simple name matching vo_[A-Za-z0-9_-]{1,40}`)),
      { code: 'riso_unsafe_path' },
    );
  }
  // Check resolved source stays inside reel/voice/
  const srcResolved = path.resolve(reelVoiceDir, name);
  const srcRel = path.relative(reelVoiceDir, srcResolved);
  if (srcRel === '' || srcRel === '..' || srcRel.startsWith(`..${path.sep}`) || path.isAbsolute(srcRel)) {
    throw unsafe('acceptedVoiceDir resolves outside the voice folder (source)');
  }
  // Check resolved dest stays inside dest/voice/
  const destResolved = path.resolve(destVoiceDir, name);
  const destRel = path.relative(destVoiceDir, destResolved);
  if (destRel === '' || destRel === '..' || destRel.startsWith(`..${path.sep}`) || path.isAbsolute(destRel)) {
    throw unsafe('acceptedVoiceDir resolves outside the voice folder (dest)');
  }
}

/**
 * Copy src to dest using fd-based read + write.
 * Opens source first, then fstats the fd; if lstat and fstat disagree (ABA swap between
 * stat and open), the copy is refused. Reads from the fd so the buffer is from the
 * file we opened — not from whatever name might point to after a rename. Uses wx to
 * refuse overwriting an existing destination. Refuses symlinks at source and dest parent.
 *
 * exFAT/FAT: ino=0 for all files; we fall back to comparing size and mtime.
 */
function copyFile(src, dest) {
  // lstatBefore MUST be first — the ABA check compares this against fstat after open.
  // Calling refuseLink before this would let an injected swap fire inside refuseLink's
  // lstatSync, causing lstatBefore to capture the swapped file (no mismatch detected).
  let lstatBefore;
  try { lstatBefore = fs.lstatSync(src); } catch {
    throw unsafe(`Source file not accessible: ${path.basename(src)}`);
  }
  // Check for symlink/junction using the already-captured stat (avoids a second lstatSync race)
  if (lstatBefore.isSymbolicLink()) {
    throw unsafe(`Symlink or junction is not allowed as copy source: ${path.basename(src)}`);
  }
  // Open the file — gives us a stable fd even if the name is later replaced
  let fd;
  try { fd = fs.openSync(src, 'r'); } catch {
    throw unsafe(`Source file could not be opened: ${path.basename(src)}`);
  }
  try {
    // fstat the fd and compare with the earlier lstat
    let fdStat;
    try { fdStat = fs.fstatSync(fd); } catch {
      throw unsafe(`Source file fstat failed: ${path.basename(src)}`);
    }
    // On exFAT ino=0, so check size+mtime regardless; on other FS also check dev/ino
    const inoZero = lstatBefore.ino === 0;
    const devInoOk = inoZero ||
      (lstatBefore.dev === fdStat.dev && lstatBefore.ino === fdStat.ino);
    const sizeOk = lstatBefore.size === fdStat.size;
    const mtimeOk = lstatBefore.mtimeMs === fdStat.mtimeMs;
    if (!devInoOk || !sizeOk || !mtimeOk) {
      throw unsafe(`Source file was replaced between stat and open: ${path.basename(src)}`);
    }
    // Read the file from the fd
    const size = fdStat.size;
    const buf = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const n = fs.readSync(fd, buf, offset, size - offset, offset);
      if (n === 0) break;
      offset += n;
    }
    // Write to dest with wx (never overwrite)
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    refuseLink(path.dirname(dest));
    fs.writeFileSync(dest, offset === size ? buf : buf.slice(0, offset), { flag: 'wx' });
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * Copy all regular files from srcDir into destDir recursively.
 * skipFiles: Set of base names to skip at the top level only.
 * skipDirs: Set of directory names to skip entirely.
 * Also refuses any symlinks/junctions encountered during the walk.
 */
function copyDir(srcDir, destDir, { skipFiles = new Set(), skipDirs = new Set(), topLevel = true } = {}) {
  refuseLink(srcDir);
  if (!fs.existsSync(srcDir)) return;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    refuseLink(srcPath);
    if (entry.isDirectory()) {
      if (topLevel && skipDirs.has(entry.name)) continue;
      copyDir(srcPath, path.join(destDir, entry.name), { skipFiles, skipDirs, topLevel: false });
    } else if (entry.isFile()) {
      if (entry.name.endsWith('.py')) continue; // never copy Python scripts at any depth
      if (topLevel && skipFiles.has(entry.name)) continue;
      copyFile(srcPath, path.join(destDir, entry.name));
    }
  }
}

/**
 * Snapshot the episode inputs into destDir.
 *
 * @param {string} reelDir  - absolute path to the reel folder (e.g. reels/ai-moe-ep4)
 * @param {string} destDir  - scratch job folder to copy into (absolute path, must NOT exist)
 * @param {{ acceptedVoiceDir?: string }} [opts]
 *   acceptedVoiceDir: BASENAME of the accepted narration dir under voice/
 *   (e.g. 'vo_v2'). Must match /^vo_[A-Za-z0-9_-]{1,40}$/. Must not be an
 *   absolute path or contain path separators.
 */
export async function snapshotEpisode(reelDir, destDir, { acceptedVoiceDir } = {}) {
  try {
  const reel = validateAbsoluteDir(reelDir, 'Reel directory');

  // M3: destDir must be an absolute path
  if (!destDir || !path.isAbsolute(destDir)) {
    throw unsafe('Snapshot destination must be an absolute path');
  }

  // M3: destDir must NOT exist — we create it fresh
  if (fs.existsSync(destDir)) {
    throw unsafe('Snapshot destination already exists; provide a path that does not exist yet');
  }

  // M3: refuse destDir inside reelDir or reelDir inside destDir
  // A path is "outside" only if rel === '..' exactly, starts with '..' + sep, or is absolute.
  // '..snap' starts with '..' but is INSIDE the parent — the old startsWith check was wrong.
  const absDestDir = path.resolve(destDir);
  const relDestInReel = path.relative(reel, absDestDir);
  const relReelInDest = path.relative(absDestDir, reel);
  const isOutside = (rel) => rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
  if (!isOutside(relDestInReel)) {
    throw unsafe('Snapshot destination is inside the reel directory');
  }
  if (!isOutside(relReelInDest)) {
    throw unsafe('Reel directory is inside the snapshot destination');
  }

  // Check destDir parent is not a junction (prevents writing through junction planted after existsSync)
  const absDestParent = path.dirname(absDestDir);
  if (fs.existsSync(absDestParent)) {
    const parentStat = fs.lstatSync(absDestParent);
    if (parentStat.isSymbolicLink()) {
      throw unsafe('Snapshot destination parent is a symlink or junction');
    }
  }
  // L1: also refuse if grandparent is a junction (2 levels up)
  const absDestGrandparent = path.dirname(absDestParent);
  if (fs.existsSync(absDestGrandparent)) {
    const gpStat = fs.lstatSync(absDestGrandparent);
    if (gpStat.isSymbolicLink()) {
      throw unsafe('Snapshot destination grandparent is a symlink or junction');
    }
  }

  // Create destDir without recursive (parent must already exist and be real)
  fs.mkdirSync(destDir);

  // 1. stage/ — all files, skipping engine-synced outputs
  copyDir(
    path.join(reel, 'stage'),
    path.join(destDir, 'stage'),
    { skipFiles: STAGE_SKIP_FILES, skipDirs: STAGE_SKIP_DIRS },
  );

  // 2. research/script_* — only files whose name starts with 'script_'
  const researchSrc = path.join(reel, 'research');
  if (fs.existsSync(researchSrc)) {
    refuseLink(researchSrc);
    for (const name of fs.readdirSync(researchSrc)) {
      if (!name.startsWith('script_')) continue;
      const srcPath = path.join(researchSrc, name);
      refuseLink(srcPath);
      const stat = fs.statSync(srcPath);
      if (!stat.isFile()) continue;
      copyFile(srcPath, path.join(destDir, 'research', name));
    }
  }

  // 3. voice/job-inputs/ — all files
  copyDir(
    path.join(reel, 'voice', 'job-inputs'),
    path.join(destDir, 'voice', 'job-inputs'),
  );

  // 4. accepted voice dir (basename under voice/)
  if (acceptedVoiceDir !== undefined) {
    const reelVoiceDir = path.join(reel, 'voice');
    const destVoiceDir = path.join(destDir, 'voice');
    validateVoiceDirName(acceptedVoiceDir, reelVoiceDir, destVoiceDir);
    copyDir(
      path.join(reelVoiceDir, acceptedVoiceDir),
      path.join(destVoiceDir, acceptedVoiceDir),
    );
  }
  } catch (err) {
    throw boundaryError(err);
  }
}
