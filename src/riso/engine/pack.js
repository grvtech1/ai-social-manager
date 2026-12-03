// Phase 3A: engine pack import, verify, activate and pruning.
// An "engine pack" is a versioned copy of the _riso engine files stored in
// data/riso-engine/<sha12>/ so every render can prove which engine made it.
// The sha12 is the first 12 hex chars of sha256 over sorted (relPath, fileSha256) pairs.
// Keeps the last 3 packs; deletes older ones only if they have a valid manifest.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { stripAbsPaths } from '../../core/strip-paths.js';

// ── constants ─────────────────────────────────────────────────────────────────

/** How many packs to keep (oldest over this limit is deleted, unless it is active). */
const KEEP_PACKS = 3;

/** Subdirectory inside data/ that holds all engine packs and active.json. */
const ENGINE_DIR = 'riso-engine';

/** Filename written inside each pack folder. */
const MANIFEST_NAME = 'manifest.json';

/** Filename that records which pack is active. */
const ACTIVE_NAME = 'active.json';

/** Expected shape for a git sha (40 lowercase hex chars). */
const GIT_SHA_RE = /^[0-9a-f]{40}$/;

/**
 * Top-level items explicitly excluded from engine packs.
 * Any _riso root entry that is NOT in ENGINE_FILES must appear here.
 * The drift test asserts that every entry falls into one of the two sets.
 */
export const EXCLUDED = new Set([
  'docs',
  '_parity-ep3',
  'README.md',
  'LICENSE',
  '.gitattributes',
  '.gitignore',
  '.git',
]);

/**
 * Fixed file list for engine packs.
 * Entries without a file extension are directory names (copied recursively).
 * Anything not listed here and not in EXCLUDED is caught by the @laptop drift test.
 */
export const ENGINE_FILES = [
  'beats-export.mjs',
  'build-timeline.mjs',
  'camera.js',
  'captions.js',
  'carry.js',
  'frame0.mjs',
  'helpers.js',
  'index.html',
  'kit-look-draw.js',
  'kit-look.js',
  'kit.js',
  'motion-probe.mjs',
  'motion.js',
  'mux.mjs',
  'objects-base.js',
  'objects-icons.js',
  'objects-paper.js',
  'objects-people.js',
  'objects-props.js',
  'objects-tech.js',
  'objects-v3.js',
  'objects.js',
  'overlay.mjs',
  'presenter.js',
  'print.js',
  'props.js',
  'render-lock.mjs',
  'render.mjs',
  'scene.js',
  'scheduler.mjs',
  'score.py',
  'seg-reuse.mjs',
  'sfx-cues.js',
  'sfx_lib.py',
  'sheet.py',
  'stills.mjs',
  'sync.mjs',
  'v3-layout.js',
  // subdirectories (copied recursively)
  'fonts',
  'pick',
  'qc-v3',
  'test',
  'vendor',
];

// ── helpers ───────────────────────────────────────────────────────────────────

function unsafe(msg) {
  return Object.assign(new Error(stripAbsPaths(msg)), { code: 'riso_unsafe_path' });
}

function sha256Bytes(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256String(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

/**
 * Validate that `dir` is an absolute path, exists on disk, and is not a symlink/junction.
 * Returns the resolved real path.
 * Throws riso_unsafe_path with stripped message if any check fails.
 */
function validateAbsoluteDir(dir, label) {
  if (!dir || typeof dir !== 'string') {
    throw Object.assign(new Error(`${label} must be provided`), { code: 'riso_unsafe_path' });
  }
  if (!path.isAbsolute(dir)) {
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
 * Check a file for symlinks / junctions.
 * Uses lstatSync so the check is on the link itself, not its target.
 * Throws riso_unsafe_path if it is a symlink.
 */
function refuseLink(filePath) {
  let stat;
  try { stat = fs.lstatSync(filePath); } catch { return; } // does not exist — caller handles that
  if (stat.isSymbolicLink()) throw unsafe(`Symlink or junction is not allowed in an engine pack: ${filePath}`);
}

/**
 * Verify that `child` resolves strictly inside `root` (after realpathSync).
 * Throws riso_unsafe_path if the resolved path escapes.
 */
function assertInsideRoot(child, root) {
  const realRoot = fs.realpathSync.native(root);
  let realChild;
  try { realChild = fs.realpathSync.native(child); } catch { realChild = path.resolve(child); }
  const rel = path.relative(realRoot, realChild);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw unsafe(`Path escapes the engine directory: ${child}`);
  }
}

/**
 * Walk a directory recursively, yielding {full, rel} for every regular file.
 * Refuses symlinks at every level.
 */
function* walkFiles(dir, base = dir) {
  refuseLink(dir);
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    refuseLink(full);
    if (entry.isDirectory()) {
      yield* walkFiles(full, base);
    } else if (entry.isFile()) {
      yield { full, rel: path.relative(base, full).replace(/\\/g, '/') };
    }
  }
}

// ── computePackSha ────────────────────────────────────────────────────────────

/**
 * Compute the pack sha from an array of {rel, sha256} entries.
 * Sorted by rel so copy order does not matter. Returns the full 64-char hex sha.
 */
export function computePackSha(entries) {
  const sorted = [...entries].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const payload = sorted.map((e) => `${e.sha256}  ${e.rel}\n`).join('');
  return sha256String(payload);
}

// ── collectEngineFiles ────────────────────────────────────────────────────────

/**
 * Walk ENGINE_FILES from srcDir, return [{full, rel}] for every regular file found.
 * Skips entries that do not exist in srcDir (not every install has every file).
 * Refuses symlinks at every level.
 */
function collectEngineFiles(srcDir) {
  const collected = [];
  for (const entry of ENGINE_FILES) {
    const full = path.join(srcDir, entry);
    if (!fs.existsSync(full)) continue;
    refuseLink(full);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      for (const f of walkFiles(full, srcDir)) collected.push(f);
    } else if (stat.isFile()) {
      collected.push({ full, rel: entry });
    }
  }
  return collected;
}

// ── importPack ────────────────────────────────────────────────────────────────

/**
 * Copy the engine files from srcDir into dataRoot/riso-engine/<sha12>/ and write manifest.json.
 * Returns a frozen pack descriptor: { sha12, dir, manifest }.
 * If a pack with the same sha12 already exists, returns it without overwriting.
 *
 * srcDir must be absolute, exist, and not be a symlink.
 */
export async function importPack(srcDir, dataRoot) {
  // Validate inputs
  const absRoot = validateAbsoluteDir(srcDir, 'Engine source directory');
  // dataRoot may not exist yet — we just need a valid absolute path that is not a link if it exists
  if (!dataRoot || !path.isAbsolute(dataRoot)) {
    throw unsafe('Data root must be an absolute path');
  }
  if (fs.existsSync(dataRoot)) {
    let stat;
    try { stat = fs.lstatSync(dataRoot); } catch { /* will be caught below */ }
    if (stat && stat.isSymbolicLink()) throw unsafe('Data root must not be a symlink or junction');
  }

  const files = collectEngineFiles(absRoot);
  if (files.length === 0) {
    throw Object.assign(new Error('No engine files found in source directory'), { code: 'riso_no_engine_files' });
  }

  // Compute sha12 from file contents
  const shaEntries = files.map((f) => {
    const buf = fs.readFileSync(f.full);
    return { rel: f.rel, sha256: sha256Bytes(buf), bytes: buf.length, buf };
  });
  const fullSha = computePackSha(shaEntries);
  const sha12 = fullSha.slice(0, 12);

  const engineRoot = path.join(dataRoot, ENGINE_DIR);
  const packDir = path.join(engineRoot, sha12);

  // If this pack already exists, return it
  if (fs.existsSync(path.join(packDir, MANIFEST_NAME))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(packDir, MANIFEST_NAME), 'utf8'));
    return Object.freeze({ sha12, dir: packDir, manifest: Object.freeze(manifest) });
  }

  fs.mkdirSync(packDir, { recursive: true });

  // Copy files
  const manifestFiles = [];
  for (const { rel, buf, sha256: fileSha, bytes } of shaEntries) {
    const dest = path.join(packDir, rel);
    // Verify dest stays inside packDir
    assertInsideRoot(dest, packDir);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    manifestFiles.push(Object.freeze({ rel, sha256: fileSha, bytes }));
  }
  manifestFiles.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  // Try to get the git revision of the source (shell:false via execFileSync)
  let gitRevision = null;
  try {
    const raw = execFileSync('git', ['-C', absRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    // Only store the value if it looks like a real sha (40 hex chars)
    if (GIT_SHA_RE.test(raw)) gitRevision = raw;
  } catch {
    // not a git repo or git not available — that is fine
  }

  const manifest = Object.freeze({
    sha12,
    gitRevision,
    createdAt: new Date().toISOString(),
    files: Object.freeze(manifestFiles),
  });

  fs.writeFileSync(path.join(packDir, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n');
  return Object.freeze({ sha12, dir: packDir, manifest });
}

// ── verifyPack ────────────────────────────────────────────────────────────────

/**
 * Re-read every file in a pack and compare its sha256 against the manifest.
 * Returns { ok, failures: [{rel, expected, actual}] }.
 * Never throws: a missing or corrupt manifest is treated as a verification failure.
 */
export async function verifyPack(packDir) {
  const manifestPath = path.join(packDir, MANIFEST_NAME);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return { ok: false, failures: [{ rel: MANIFEST_NAME, expected: 'readable json', actual: 'missing or unreadable' }] };
  }
  if (!Array.isArray(manifest.files)) {
    return { ok: false, failures: [{ rel: MANIFEST_NAME, expected: 'files array', actual: 'missing' }] };
  }

  const failures = [];
  for (const { rel, sha256: expected } of manifest.files) {
    const full = path.join(packDir, rel);
    let actual;
    try {
      actual = sha256Bytes(fs.readFileSync(full));
    } catch {
      actual = 'missing';
    }
    if (actual !== expected) failures.push({ rel, expected, actual });
  }
  return { ok: failures.length === 0, failures };
}

// ── activatePack ─────────────────────────────────────────────────────────────

/**
 * Record sha12 as the active pack. Write to a temp file, then rename (atomic on most FS).
 * Does not verify the pack exists — the caller must do that.
 */
export async function activatePack(dataRoot, sha12) {
  const engineRoot = path.join(dataRoot, ENGINE_DIR);
  fs.mkdirSync(engineRoot, { recursive: true });
  const target = path.join(engineRoot, ACTIVE_NAME);
  const tmp = `${target}.tmp`;
  const payload = JSON.stringify({ sha12, activatedAt: new Date().toISOString() }, null, 2) + '\n';
  fs.writeFileSync(tmp, payload);
  fs.renameSync(tmp, target);
}

// ── getActivePack ─────────────────────────────────────────────────────────────

/**
 * Read the active pack descriptor. Returns { sha12, activatedAt } or null if none set.
 */
export function getActivePack(dataRoot) {
  const target = path.join(dataRoot, ENGINE_DIR, ACTIVE_NAME);
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

// ── pruneOldPacks ─────────────────────────────────────────────────────────────

/**
 * Keep the last KEEP_PACKS (by manifest.createdAt) plus the active pack.
 * Deletes only folders that have a valid manifest.json.
 * Never deletes the active pack even if it is old.
 */
export async function pruneOldPacks(dataRoot) {
  const engineRoot = path.join(dataRoot, ENGINE_DIR);
  if (!fs.existsSync(engineRoot)) return;

  const active = getActivePack(dataRoot);
  const activeSha = active?.sha12 ?? null;

  // Collect valid pack dirs (those with a readable manifest)
  const packs = [];
  for (const name of fs.readdirSync(engineRoot)) {
    const dir = path.join(engineRoot, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const mPath = path.join(dir, MANIFEST_NAME);
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(mPath, 'utf8')); } catch { continue; }
    if (!manifest.sha12 || !manifest.createdAt) continue;
    packs.push({ sha12: manifest.sha12, createdAt: manifest.createdAt, dir });
  }

  // Sort newest-first
  packs.sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0));

  // Keep newest KEEP_PACKS, plus active regardless of its position
  const keep = new Set(packs.slice(0, KEEP_PACKS).map((p) => p.sha12));
  if (activeSha) keep.add(activeSha);

  for (const { sha12, dir } of packs) {
    if (!keep.has(sha12)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}
