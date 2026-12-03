// Phase 3A: snapshot an episode's input files into a scratch job folder.
// Copies exactly what the render needs; skips synced engine outputs so they
// come from the pack instead.  Never follows symlinks or junctions.
//
// Copies:
//   stage/**          (all files, except the exclusions below)
//   research/script_* (files matching script_* at the top of research/)
//   voice/job-inputs/ (all files)
//   voice/<acceptedVoiceDir>/ (all files; acceptedVoiceDir is a relative path like 'vo_v2')
//
// Skips inside stage/:
//   timeline.json, mouth.json, ENGINE.json, rig/
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';

// Files and directories inside stage/ that come from the engine pack, not the episode.
const STAGE_SKIP_FILES = new Set(['timeline.json', 'mouth.json', 'ENGINE.json']);
const STAGE_SKIP_DIRS  = new Set(['rig']);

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
 * skip: a Set of base names to skip at any level.
 * skipDirs: a Set of directory names to skip entirely.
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
 * @param {string} destDir  - scratch job folder to copy into
 * @param {{ acceptedVoiceDir?: string }} [opts]
 *   acceptedVoiceDir: relative path inside voice/ for the accepted narration (e.g. 'vo_v2')
 */
export async function snapshotEpisode(reelDir, destDir, { acceptedVoiceDir } = {}) {
  const reel = path.resolve(reelDir);
  const dest = path.resolve(destDir);

  if (!fs.existsSync(reel)) {
    throw Object.assign(
      new Error(`Episode folder not found`),
      { code: 'riso_missing_reel' },
    );
  }

  // 1. stage/ — all files, skipping engine-synced outputs
  copyDir(
    path.join(reel, 'stage'),
    path.join(dest, 'stage'),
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
      copyFile(srcPath, path.join(dest, 'research', name));
    }
  }

  // 3. voice/job-inputs/ — all files
  copyDir(
    path.join(reel, 'voice', 'job-inputs'),
    path.join(dest, 'voice', 'job-inputs'),
  );

  // 4. accepted voice dir (e.g. 'voice/vo_v2' — relative to the reel root)
  if (acceptedVoiceDir) {
    const voSrc = path.join(reel, acceptedVoiceDir);
    const voDest = path.join(dest, acceptedVoiceDir);
    copyDir(voSrc, voDest);
  }
}
