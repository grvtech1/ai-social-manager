// Path safety for POST /api/reels/render (P3/155, Fix 2, 29 Oct 2026).
// All three incoming paths are resolved with realpathSync so symlinks that escape
// the allowed root are caught, and no full system paths are echoed back to callers.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.js';
import { invalid } from '../core/errors.js';

/**
 * Default allowed root for reel projects.
 * Can be overridden with the ASM_REELS_PROJECTS_ROOT env var (empty string = disabled).
 * This is the sibling AI-PopUp-work/reels folder next to the app root.
 */
export function reelsProjectsRoot() {
  const fromEnv = process.env.ASM_REELS_PROJECTS_ROOT;
  // Explicit env var (even empty string) takes full precedence.
  if (fromEnv !== undefined) return fromEnv;
  return path.resolve(ROOT, '..', 'AI-PopUp-work', 'reels');
}

/**
 * Validate the three paths that come in from POST /api/reels/render.
 * Returns immutable resolved paths or throws invalid() (AppError status 400).
 *
 * Rules:
 *  - projectsRoot must be non-empty (empty = route disabled on this instance).
 *  - projectDir must exist and resolve to a real path under projectsRoot.
 *  - voiceFile must exist, be under projectDir, and end in .wav.
 *  - specFile  must exist, be under projectDir, and end in .json.
 *  - No full filesystem paths are ever included in error messages.
 *
 * @param {string} projectDir
 * @param {string} voiceFile
 * @param {string} specFile
 * @param {string} projectsRoot  Allowed root (pass reelsProjectsRoot() in production; use a temp dir in tests).
 * @returns {{ projectDir: string, voiceFile: string, specFile: string }}
 */
export function validateReelsPaths(projectDir, voiceFile, specFile, projectsRoot) {
  if (!projectsRoot) {
    throw invalid('Reel render is not enabled on this instance');
  }

  // Resolve root itself (it may be a symlink on some setups; resolve it so comparisons work).
  // If the root doesn't exist that is also an operator error — fail with a safe message.
  let resolvedRoot;
  try {
    resolvedRoot = fs.realpathSync(projectsRoot);
  } catch {
    throw invalid('Reel render root is not accessible on this instance');
  }

  // Ensure the separator at the end so a prefix like /root-extra would not pass.
  const rootPrefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : resolvedRoot + path.sep;

  /**
   * Resolve `p` with realpathSync.  Throws invalid() with a safe message on any failure.
   * @param {string} p      - raw path from the caller
   * @param {string} label  - human label for error messages ("projectDir", "voiceFile", etc.)
   */
  function safeRealpath(p, label) {
    try {
      return fs.realpathSync(p);
    } catch (err) {
      if (err.code === 'ENOENT') throw invalid(`${label} does not exist`);
      throw invalid(`${label} is not accessible`);
    }
  }

  /** Assert resolved path is under `parent` (which must already be a resolved realpath). */
  function assertUnder(resolved, parent, parentLabel, childLabel) {
    const parentPrefix = parent.endsWith(path.sep) ? parent : parent + path.sep;
    if (!resolved.startsWith(parentPrefix) && resolved !== parent) {
      throw invalid(`${childLabel} must be inside ${parentLabel}`);
    }
  }

  // ── validate projectDir ─────────────────────────────────────────────────────
  const resolvedProject = safeRealpath(projectDir, 'projectDir');
  assertUnder(resolvedProject, resolvedRoot, 'the allowed root', 'projectDir');

  // ── validate voiceFile ──────────────────────────────────────────────────────
  if (path.extname(voiceFile).toLowerCase() !== '.wav') {
    throw invalid('voiceFile must have a .wav extension');
  }
  const resolvedVoice = safeRealpath(voiceFile, 'voiceFile');
  assertUnder(resolvedVoice, resolvedProject, 'projectDir', 'voiceFile');

  // ── validate specFile ───────────────────────────────────────────────────────
  if (path.extname(specFile).toLowerCase() !== '.json') {
    throw invalid('specFile must have a .json extension');
  }
  const resolvedSpec = safeRealpath(specFile, 'specFile');
  assertUnder(resolvedSpec, resolvedProject, 'projectDir', 'specFile');

  return Object.freeze({ projectDir: resolvedProject, voiceFile: resolvedVoice, specFile: resolvedSpec });
}
