// Phase 3A: stable sha key over a snapshot's input files plus the engine sha.
// Used to tie a still sheet to a render: if any input or the engine changes,
// the key changes and a new render is required.
//
// L5 security:
//   - missing snapshot dir → throws (not a hash of nothing)
//   - symlink/junction inside → throws (not skip)
//   - files hashed with a stream (memory-safe for large WAV files)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';

/** Wrap a raw fs error so abs paths are stripped and code is preserved. */
function boundaryError(err) {
  if (err.code && err.code.startsWith('riso_')) return err;
  const msg = stripAbsPaths(err.message || String(err));
  const e = new Error(msg);
  e.code = err.code;
  return e;
}

/** Stream-hash a file. Returns 64-char hex sha256. */
function streamHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Walk a directory recursively, yielding {rel, sha256} for every regular file.
 * rel is relative to `base`, using forward slashes.
 * Throws riso_unsafe_path on any symlink or junction.
 */
async function* walkFileShas(dir, base = dir) {
  const dstat = fs.lstatSync(dir);
  if (dstat.isSymbolicLink()) {
    throw Object.assign(
      new Error(`Symlink or junction inside snapshot is not allowed: ${path.basename(dir)}`),
      { code: 'riso_unsafe_path' },
    );
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      throw Object.assign(
        new Error(`Symlink or junction inside snapshot is not allowed: ${entry.name}`),
        { code: 'riso_unsafe_path' },
      );
    }
    if (entry.isDirectory()) {
      yield* walkFileShas(full, base);
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      const sha256 = await streamHash(full);
      yield { rel, sha256 };
    }
  }
}

/**
 * Compute a stable sha over all files in snapshotDir plus the engine sha.
 * Returns a 64-char hex string (sha256).
 *
 * @param {string} snapshotDir  - path to the episode snapshot folder (must exist)
 * @param {string} engineSha    - the active engine pack sha12 (or full sha)
 * @returns {Promise<string>}
 */
export async function computeInputKey(snapshotDir, engineSha) {
  try {
    // L5: missing snapshot dir → throw, not a hash of nothing
    if (!snapshotDir || !fs.existsSync(snapshotDir)) {
      throw Object.assign(
        new Error('Snapshot directory does not exist'),
        { code: 'riso_missing_snapshot' },
      );
    }

    const entries = [];
    for await (const f of walkFileShas(snapshotDir)) {
      entries.push(f);
    }

    // Sort by rel path for determinism across platforms
    entries.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

    // Build the payload: sorted file entries then the engine sha
    const lines = entries.map((e) => `${e.sha256}  ${e.rel}\n`).join('');
    const payload = `${lines}engine:${engineSha}\n`;
    return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
  } catch (err) {
    throw boundaryError(err);
  }
}
