// Phase 3A: stable sha key over a snapshot's input files plus the engine sha.
// Used to tie a still sheet to a render: if any input or the engine changes,
// the key changes and a new render is required.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Walk a directory recursively, yielding {rel, sha256} for every regular file.
 * rel is relative to `base`, using forward slashes.
 */
function* walkFileShas(dir, base = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walkFileShas(full, base);
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      const buf = fs.readFileSync(full);
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      yield { rel, sha256: sha };
    }
  }
}

/**
 * Compute a stable sha over all files in snapshotDir plus the engine sha.
 * Returns a 64-char hex string (sha256).
 *
 * @param {string} snapshotDir  - path to the episode snapshot folder
 * @param {string} engineSha    - the active engine pack sha12 (or full sha)
 * @returns {Promise<string>}
 */
export async function computeInputKey(snapshotDir, engineSha) {
  const entries = [];
  if (fs.existsSync(snapshotDir)) {
    for (const f of walkFileShas(snapshotDir)) {
      entries.push(f);
    }
  }
  // Sort by rel path for determinism (walkFileShas already sorts per-directory,
  // but cross-directory order depends on directory enumeration; full sort ensures stability)
  entries.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  // Build the payload: sorted file entries then the engine sha
  const lines = entries.map((e) => `${e.sha256}  ${e.rel}\n`).join('');
  const payload = `${lines}engine:${engineSha}\n`;
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}
