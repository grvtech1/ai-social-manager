// Move frame cache: stores rendered PNG sequences in data/cache/moves/<hash>/
// and HARD-LINKS them into the render dir (never a symlink or junction; Windows-safe).
//
// The hash includes move id, version, params, size, fps, and style tokens — so
// a version bump or param change invalidates the cache entry automatically.
// When cacheHit(hash) is true, no frames are re-rendered.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { canonicalJson, sha256 } from '../core/util.js';

/** Disk budget for all move caches combined (500 MB). */
const BUDGET_BYTES = 500e6;

/**
 * The unique hash for a set of move render inputs.
 * When the move version, params, or duration changes, the hash changes, invalidating the cache.
 * L4: duration is included because count-up spans depend on overlay length
 * (mod.spans(duration, params) → different span frames for different durations).
 * The duration argument is optional for backward compatibility with old call sites.
 */
export function moveHash(moveId, version, params, size, fps, style, duration) {
  return sha256(canonicalJson({ moveId, version, params, size, fps, style, ...(duration != null ? { duration } : {}) })).slice(0, 40);
}

/** The canonical cache directory for a given hash. */
export function moveCacheDir(hash) {
  return path.join(paths.data, 'cache', 'moves', hash);
}

/**
 * True when a previous render has stored frames for this hash AND meta.json is present.
 * L1: require meta.json (written by storeFrames after all frames are copied) so a partial
 * write (crash mid-way) is never treated as a valid cache entry.
 */
export function cacheHit(hash) {
  const dir = moveCacheDir(hash);
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
    // meta.json is written last by storeFrames — its presence proves the write completed.
    if (!fs.existsSync(path.join(dir, 'meta.json'))) return false;
    return fs.readdirSync(dir).some((n) => n.endsWith('.png'));
  } catch {
    return false;
  }
}

/**
 * Copy rendered frames from renderDir into the cache directory.
 * Idempotent: skips files that are already there.
 * Also records a meta.json sentinel for debugging.
 */
export function storeFrames(hash, renderDir, pattern) {
  const cacheDir = moveCacheDir(hash);
  fs.mkdirSync(cacheDir, { recursive: true });
  const rx = patternToRegex(pattern);
  const names = fs.readdirSync(renderDir).filter((n) => rx.test(n)).sort();
  for (const name of names) {
    const dest = path.join(cacheDir, name);
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(renderDir, name), dest);
  }
  fs.writeFileSync(
    path.join(cacheDir, 'meta.json'),
    JSON.stringify({ hash, count: names.length, at: new Date().toISOString() }),
  );
  _evictOverBudget();
}

/**
 * Hard-link all cached frames for `hash` into `renderDir`.
 * Uses fs.linkSync (hard link, not symlink) — Windows-safe when both paths are on the same NTFS volume.
 * L1: catches EXDEV (cross-device hard-link attempt) and falls back to fs.copyFileSync.
 * Returns the number of files linked/copied.
 */
export function hardLinkFrames(hash, renderDir, pattern) {
  const cacheDir = moveCacheDir(hash);
  const rx = patternToRegex(pattern);
  const names = fs.readdirSync(cacheDir).filter((n) => rx.test(n)).sort();
  for (const name of names) {
    const src = path.join(cacheDir, name);
    const dest = path.join(renderDir, name);
    if (fs.existsSync(dest)) continue;
    try {
      fs.linkSync(src, dest);
    } catch (err) {
      if (err.code === 'EXDEV') {
        // Cross-volume: hard links not allowed; copy instead.
        fs.copyFileSync(src, dest);
      } else {
        throw err;
      }
    }
  }
  return names.length;
}

// ── internals ────────────────────────────────────────────────────────────────

/** Convert a printf-style pattern (e.g. `mv_abc_%04d.png`) to a RegExp. */
function patternToRegex(pattern) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const normalized = escaped.replace(/%04d/g, '\\d{4}').replace(/%0(\d)d/g, '\\d{$1}').replace(/%d/g, '\\d+');
  return new RegExp(`^${normalized}$`);
}

function _dirBytes(dir) {
  try {
    return fs.readdirSync(dir).reduce((s, n) => {
      try { return s + fs.statSync(path.join(dir, n)).size; } catch { return s; }
    }, 0);
  } catch { return 0; }
}

function _evictOverBudget() {
  const base = path.join(paths.data, 'cache', 'moves');
  if (!fs.existsSync(base)) return;
  const entries = fs.readdirSync(base).map((name) => {
    const dir = path.join(base, name);
    try {
      // L1: use meta.json mtime as the canonical age signal — dir mtime is unreliable on
      // Windows (NTFS does not update the directory mtime when files inside change).
      const metaPath = path.join(dir, 'meta.json');
      const mtime = fs.existsSync(metaPath)
        ? fs.statSync(metaPath).mtimeMs
        : fs.statSync(dir).mtimeMs;
      return { dir, mtime };
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => a.mtime - b.mtime); // oldest first

  let total = entries.reduce((s, e) => s + _dirBytes(e.dir), 0);
  for (const e of entries) {
    if (total <= BUDGET_BYTES) break;
    const size = _dirBytes(e.dir);
    try { fs.rmSync(e.dir, { recursive: true, force: true }); } catch { /* best-effort */ }
    total -= size;
  }
}
