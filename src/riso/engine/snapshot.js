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
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';

// Files and directories inside stage/ that come from the engine pack, not the episode.
const STAGE_SKIP_FILES = new Set(['timeline.json', 'mouth.json', 'ENGINE.json']);
const STAGE_SKIP_DIRS  = new Set(['rig']);

/**
 * Accepted basename pattern for the voice narration directory.
 * Must be a simple name under voice/ (no slashes, no path traversal).
 */
const VOICE_DIR_RE = /^vo_[A-Za-z0-9_-]{1,40}$/;

function unsafe(msg) {
  return Object.assign(new Error(stripAbsPaths(msg)), { code: 'riso_unsafe_path' });
}

/** Refuse symlinks/junctions. Uses lstatSync so the check is on the link itself. */
function refuseLink(p) {
  let stat;
  try { stat = fs.lstatSync(p); } catch { return; }
  if (stat.isSymbolicLink()) {
    throw unsafe(`Symlink or junction is not allowed in an episode snapshot: ${p}`);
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
      new Error(stripAbsPaths(`acceptedVoiceDir must be a simple name matching vo_[A-Za-z0-9_-]{1,40} (got: ${name})`)),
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
 * Copy src to dest, refusing symlinks.
 * Creates parent directories as needed.
 */
function copyFile(src, dest) {
  refuseLink(src);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/**
 * Copy all regular files from srcDir into destDir recursively.
 * skipFiles: Set of base names to skip at the top level.
 * skipDirs: Set of directory names to skip entirely.
 */
function copyDir(srcDir, destDir, { skipFiles = new Set(), skipDirs = new Set() } = {}) {
  refuseLink(srcDir);
  if (!fs.existsSync(srcDir)) return;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    refuseLink(srcPath);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      copyDir(srcPath, path.join(destDir, entry.name), { skipFiles, skipDirs });
    } else if (entry.isFile()) {
      if (skipFiles.has(entry.name)) continue;
      copyFile(srcPath, path.join(destDir, entry.name));
    }
  }
}

/**
 * Snapshot the episode inputs into destDir.
 *
 * @param {string} reelDir  - absolute path to the reel folder (e.g. reels/ai-moe-ep4)
 * @param {string} destDir  - scratch job folder to copy into (absolute path)
 * @param {{ acceptedVoiceDir?: string }} [opts]
 *   acceptedVoiceDir: BASENAME of the accepted narration dir under voice/
 *   (e.g. 'vo_v2'). Must match /^vo_[A-Za-z0-9_-]{1,40}$/. Must not be an
 *   absolute path or contain path separators.
 */
export async function snapshotEpisode(reelDir, destDir, { acceptedVoiceDir } = {}) {
  const reel = validateAbsoluteDir(reelDir, 'Reel directory');
  // destDir may not exist yet — validate that it is absolute and not a link if it exists
  if (!destDir || !path.isAbsolute(destDir)) {
    throw unsafe('Snapshot destination must be an absolute path');
  }
  if (fs.existsSync(destDir)) {
    let stat;
    try { stat = fs.lstatSync(destDir); } catch { /* ok */ }
    if (stat && stat.isSymbolicLink()) throw unsafe('Snapshot destination must not be a symlink or junction');
  }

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
}
