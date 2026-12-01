// Discovers reel folders under <risoWorkDir>/reels that have episode.json.
// Safety guards (following engine-reels.js:99-118):
//   - Only direct children of root are listed (no recursion)
//   - Each entry must resolve inside root after realpath (no symlinks/junctions escaping)
//   - Entry names that contain path separators or start with "." are skipped
//   - episode.json must parse as valid JSON and pass the Zod schema
//   - On Windows, real paths are compared case-insensitively to dedup
// Returns an array of { reel_rel, manifest, manifest_sha } frozen objects.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeParseEpisodeManifest } from './manifest-schema.js';

const fold = process.platform === 'win32' ? (p) => p.toLowerCase() : (p) => p;

/** Maximum episode.json file size to read (256 KB). Larger files are skipped (DoS guard). */
const EPISODE_JSON_SIZE_CAP = 256 * 1024;

/** Maximum number of directory entries to scan per call (DoS guard). */
const MAX_ENTRIES = 500;

/** Returns true when `child` is strictly inside `parent` (not equal, not escaping). */
function strictlyInside(parent, child) {
  const rel = path.relative(fold(parent), fold(child));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * List reel folders under `root` that have a valid episode.json.
 * Returns [] when root does not exist.
 * @param {string} root  Absolute path to the reels folder.
 * @returns {Promise<Array<{reel_rel: string, manifest: object, manifest_sha: string}>>}
 */
export async function discoverEpisodes(root) {
  if (!root || !path.isAbsolute(root)) return [];
  let realRoot;
  try {
    realRoot = fs.realpathSync.native(root);
  } catch {
    return []; // root does not exist
  }

  let entries;
  try {
    entries = fs.readdirSync(realRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const seen = new Set(); // dedup by real path (case-insensitive on Windows)
  const results = [];
  let scanned = 0;

  for (const entry of entries) {
    if (scanned >= MAX_ENTRIES) break;
    scanned++;
    const name = entry.name;

    // Skip hidden entries and anything with a path separator in its name
    if (name.startsWith('.') || name.includes('/') || name.includes('\\')) continue;

    // Must be a directory (or a symlink to one — we resolve below and check it stays inside)
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

    const candidatePath = path.join(realRoot, name);
    let realCandidate;
    try {
      realCandidate = fs.realpathSync.native(candidatePath);
    } catch {
      continue; // broken symlink or access denied
    }

    // Must resolve strictly inside root (guards against junctions and symlinks pointing outside)
    if (!strictlyInside(realRoot, realCandidate)) continue;

    // Must be a directory after resolving links
    try {
      if (!fs.statSync(realCandidate).isDirectory()) continue;
    } catch {
      continue;
    }

    // Dedup by real path (Windows case-insensitive)
    const key = fold(realCandidate);
    if (seen.has(key)) continue;
    seen.add(key);

    // Must have episode.json and it must be within the size cap
    const episodeFile = path.join(realCandidate, 'episode.json');
    let raw;
    try {
      const stat = fs.statSync(episodeFile);
      if (stat.size > EPISODE_JSON_SIZE_CAP) continue; // too large — skip
      raw = fs.readFileSync(episodeFile, 'utf8');
    } catch {
      continue; // no episode.json or access denied
    }

    // Must parse as valid JSON
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue; // invalid JSON
    }

    // Must pass the Zod schema
    const result = safeParseEpisodeManifest(parsed);
    if (!result.success) continue;

    // The reel_rel must be a single path component (direct child of root)
    // We use the entry name (not the real path), so the identifier matches the folder name
    const reel_rel = name;

    // sha256 of the raw JSON bytes for drift detection
    const manifest_sha = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);

    results.push(Object.freeze({ reel_rel, manifest: result.data, manifest_sha }));
  }

  return results;
}
