// Path safety for POST /api/reels/render (P3/155, Fix 2, 29 Oct 2026).
// All three incoming paths are resolved with realpathSync so symlinks that escape
// the allowed root are caught, and no full system paths are echoed back to callers.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../config.js';
import { invalid } from '../core/errors.js';

// L4: On win32 use realpathSync.native for case-insensitive path comparison.
// On other platforms fall back to the portable realpathSync.
const nativeRealpath = process.platform === 'win32' ? fs.realpathSync.native : fs.realpathSync;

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
 * Reject UNC (\\server\share) and Windows extended (\\?\) path prefixes before
 * any filesystem call.  These bypass drive-letter canonicalisation and can escape
 * path-prefix checks entirely.
 *
 * D: Also reject any path where path.win32.resolve(p) starts with '\\' (UNC prefix).
 * This catches mixed-slash variants that bypass the literal string check — e.g.
 * a path submitted with mixed separators that Windows resolves as a UNC share,
 * or a relative path in a UNC working directory.
 *
 * @param {string} p - raw path from caller
 */
function rejectSpecialPaths(p) {
  if (typeof p !== 'string') return;
  if (p.startsWith('\\\\') || p.startsWith('//')) {
    throw invalid('UNC and extended (\\\\?\\) paths are not allowed');
  }
  // D: Catch mixed-slash or relative UNC paths by resolving with win32 rules.
  // path.win32.resolve is always available regardless of the OS (it is a pure function).
  if (path.win32.resolve(p).startsWith('\\\\')) {
    throw invalid('UNC paths are not allowed (mixed-slash form detected)');
  }
}

/**
 * Validate the three paths that come in from POST /api/reels/render.
 * Returns immutable resolved paths or throws invalid() (AppError status 400).
 *
 * Rules:
 *  - projectsRoot must be non-empty (empty = route disabled on this instance).
 *  - UNC and \\?\ paths are rejected before any fs call.
 *  - projectDir must exist and resolve to a real path strictly under projectsRoot (not equal to it).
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

  // L4: Reject UNC and extended paths before any realpathSync call.
  rejectSpecialPaths(projectDir);
  rejectSpecialPaths(voiceFile);
  rejectSpecialPaths(specFile);
  rejectSpecialPaths(projectsRoot);

  // Resolve root itself (it may be a symlink on some setups; resolve it so comparisons work).
  // If the root doesn't exist that is also an operator error — fail with a safe message.
  let resolvedRoot;
  try {
    resolvedRoot = nativeRealpath(projectsRoot);
  } catch {
    throw invalid('Reel render root is not accessible on this instance');
  }

  // Ensure the separator at the end so a prefix like /root-extra would not pass.
  const rootPrefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : resolvedRoot + path.sep;

  /**
   * Resolve `p` with nativeRealpath.  Throws invalid() with a safe message on any failure.
   * @param {string} p      - raw path from the caller
   * @param {string} label  - human label for error messages ("projectDir", "voiceFile", etc.)
   */
  function safeRealpath(p, label) {
    try {
      return nativeRealpath(p);
    } catch (err) {
      if (err.code === 'ENOENT') throw invalid(`${label} does not exist`);
      throw invalid(`${label} is not accessible`);
    }
  }

  /**
   * Assert resolved path is a strict child of parent (not equal to parent).
   * Prevents projectDir === root from passing the check.
   */
  function assertUnder(resolved, parentPrefix, parentLabel, childLabel) {
    if (!resolved.startsWith(parentPrefix)) {
      throw invalid(`${childLabel} must be inside ${parentLabel}`);
    }
  }

  // ── validate projectDir ─────────────────────────────────────────────────────
  const resolvedProject = safeRealpath(projectDir, 'projectDir');
  // L4: strict child check — projectDir must not be the root itself.
  assertUnder(resolvedProject, rootPrefix, 'the allowed root', 'projectDir');

  // ── validate voiceFile ──────────────────────────────────────────────────────
  if (path.extname(voiceFile).toLowerCase() !== '.wav') {
    throw invalid('voiceFile must have a .wav extension');
  }
  const resolvedVoice = safeRealpath(voiceFile, 'voiceFile');
  const projectPrefix = resolvedProject.endsWith(path.sep) ? resolvedProject : resolvedProject + path.sep;
  assertUnder(resolvedVoice, projectPrefix, 'projectDir', 'voiceFile');

  // ── validate specFile ───────────────────────────────────────────────────────
  if (path.extname(specFile).toLowerCase() !== '.json') {
    throw invalid('specFile must have a .json extension');
  }
  const resolvedSpec = safeRealpath(specFile, 'specFile');
  assertUnder(resolvedSpec, projectPrefix, 'projectDir', 'specFile');

  return Object.freeze({ projectDir: resolvedProject, voiceFile: resolvedVoice, specFile: resolvedSpec });
}
