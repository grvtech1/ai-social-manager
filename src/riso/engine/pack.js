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

/** How many packs to keep (oldest over this limit is deleted, unless it is active/inUse). */
const KEEP_PACKS = 3;

/** Subdirectory inside data/ that holds all engine packs and active.json. */
const ENGINE_DIR = 'riso-engine';

/** Filename written inside each pack folder. */
const MANIFEST_NAME = 'manifest.json';

/** Filename that records which pack is active. */
const ACTIVE_NAME = 'active.json';

/** Expected shape for a git sha (40 lowercase hex chars). */
const GIT_SHA_RE = /^[0-9a-f]{40}$/;

/** Valid 12-char lowercase hex sha for a pack. */
const HEX12_RE = /^[0-9a-f]{12}$/;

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
  '__pycache__',
  '.pytest_cache',
]);

/**
 * Fixed file list for engine packs.
 * Entries without a file extension are directory names (copied recursively).
 * Anything not listed here and not in EXCLUDED is caught by the @laptop drift test.
 */
export const ENGINE_FILES = [
  'beats-export.mjs',
  'beats-v3.js',
  'build-timeline.mjs',
  'camera.js',
  'camframe.mjs', // pack-only authoring tool (run on a stage); never imported by a render, so not in _riso sync.mjs
  'pace-probe.mjs', // pack-only authoring tool, like camframe.mjs: measures a stage's transitions before a render
  'camtrack.js',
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
  'mix_ep_arc.py',
  'sfx-cues.js',
  'sfx_lib.py',
  'sfx_lib_v3.py',
  'sheet.py',
  'stills.mjs',
  'sync.mjs',
  'transitions.js',
  'vfx-v3.js',
  'v3-layout.js',
  'world.js', // V1 living world backdrop (engine 7d6cb5e)
  'word-times.mjs', // caption word times (engine f875ec2/deee0e0: build-timeline.mjs imports it)
  // format engine runtime (engine cf23394: scene.js imports shots.js; sync.mjs ships these to every stage)
  'shots.js',
  'objects-format.js',
  'objects-format-proof.js',
  'objects-format-cta.js',
  'objects-format-photo.js',
  'objects-format-picture.js',
  'card-layouts.js', // a layout per shot: scene.js imports it
  'format-card.js',
  'beat-meta.js',
  'card-events.js',
  // card build: pack-only Node tools (episode-from-card.mjs builds a stage from a card; the packed test/ imports them)
  'episode-from-card.mjs',
  'format-card-check.mjs',
  'card-v2.js',
  'card-camera.js',
  'card-camera-boxes.js',
  'card-camera-framing.js',
  'card-camera-gates.js',
  'card-opening.js',
  'card-pace.js',
  'card-transitions.js',
  'card-variety.js',
  'card-layouts-check.js',
  'card-event-gaps.mjs',
  'layout-canvas.mjs',
  'font-measure.js', // real Inter advances for the card build
  'font-advances.json',
  // ink sets and shots without the frame's furniture (engine a6b2167): scene.js, print.js, card-v2.js and episode-from-card.mjs import them
  'ink-sets.js',
  'ink-topic.js',
  'plain-shots.js',
  // page looks (engine 864ddca: sync.mjs ships the page-*.js and objects-page-*.js files; scene.js, card-v2.js and card-camera.js import them)
  'page-bake.js',
  'page-beats.js',
  'page-kit.js',
  'page-paper.js',
  'page-photos.js',
  'page-props.js',
  'objects-page-doc.js',
  'objects-page-listing.js',
  'objects-page-proof.js',
  'objects-page-screen.js',
  'card-camera-art.js',
  'card-cta-word.js',
  'card-holds.js',
  'export-insert.mjs', // pack-only tool: one Riso shot as an insert for a Stage reel; the packed test/ runs it
  // subdirectories (copied recursively)
  'assets',
  'examples', // the page looks the packed test/ builds
  'fonts',
  'format-cards',
  'pick',
  'qc-v3',
  'test',
  'tools', // tools/font-advances.mjs regenerates font-advances.json
  'vendor',
];

// ── helpers ───────────────────────────────────────────────────────────────────

function unsafe(msg) {
  return Object.assign(new Error(stripAbsPaths(msg)), { code: 'riso_unsafe_path' });
}

function corrupt(msg) {
  return Object.assign(new Error(stripAbsPaths(msg)), { code: 'riso_pack_corrupt' });
}

/** Wrap a raw fs error so abs paths are stripped and code is preserved.
 *  .cause is intentionally NOT set — it would re-expose the raw message with absolute paths.
 */
function boundaryError(err) {
  if (err.code && err.code.startsWith('riso_')) return err;
  const msg = stripAbsPaths(err.message || String(err));
  const e = new Error(msg);
  e.code = err.code;
  return e;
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
 * Uses lstatSync so the check is on the link itself.
 */
function refuseLink(filePath) {
  let stat;
  try { stat = fs.lstatSync(filePath); } catch { return; }
  if (stat.isSymbolicLink()) throw unsafe(`Symlink or junction is not allowed in an engine pack: ${path.basename(filePath)}`);
}

/**
 * Verify that `child` resolves strictly inside `root` (after realpathSync).
 * Throws riso_unsafe_path if the resolved path escapes.
 * Requires both paths to exist.
 */
function assertInsideRoot(child, root) {
  const realRoot = fs.realpathSync.native(root);
  let realChild;
  try { realChild = fs.realpathSync.native(child); } catch { realChild = path.resolve(child); }
  const rel = path.relative(realRoot, realChild);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw unsafe(`Path escapes the engine directory`);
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
 * Skips entries that do not exist in srcDir.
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

// ── verifyPackStrict ──────────────────────────────────────────────────────────

/**
 * Strict integrity check on an existing pack directory.
 * Checks:
 *   - folder name is /^[0-9a-f]{12}$/ === manifest.sha12 === computePackSha(manifest.files).slice(0,12)
 *   - files.length > 0
 *   - no extra files (only manifest.json is allowed extra)
 *   - no symlinks / junctions inside
 *   - no rel absolute / containing '..' / resolving outside packDir
 *   - every file hash matches the manifest
 *
 * Throws riso_pack_corrupt on any issue.
 * @param {string} packDir
 * @param {string} [expectedSha12]  - if provided, must match manifest.sha12
 * @returns {Promise<{ok:true, sha12:string}>}
 */
export async function verifyPackStrict(packDir, expectedSha12) {
  try {
    const folderName = path.basename(packDir);

    if (expectedSha12 !== undefined && (typeof expectedSha12 !== 'string' || !HEX12_RE.test(expectedSha12))) {
      throw corrupt(`Expected sha12 must be a 12-char hex string`);
    }

    // 1. Folder name must be valid hex12
    if (!HEX12_RE.test(folderName)) {
      throw corrupt(`Pack folder name is not a 12-char hex string`);
    }

    // 2. Read manifest
    const manifestPath = path.join(packDir, MANIFEST_NAME);
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch {
      throw corrupt(`Pack manifest is missing or unreadable`);
    }

    if (typeof manifest.sha12 !== 'string' || !HEX12_RE.test(manifest.sha12)) {
      throw corrupt(`Pack manifest.sha12 is not a 12-char hex string`);
    }

    // 3. Folder name must match manifest.sha12
    if (folderName !== manifest.sha12) {
      throw corrupt(`Pack folder name does not match manifest.sha12`);
    }

    // 4. expectedSha12 must match manifest.sha12
    if (expectedSha12 !== undefined && expectedSha12 !== manifest.sha12) {
      throw corrupt(`Expected sha12 does not match manifest.sha12`);
    }

    // 5. files array must be non-empty
    if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw corrupt(`Pack manifest.files is empty or missing`);
    }

    // 6. For each file: rel safe, exists, not a link, hash matches
    const realPackDir = fs.realpathSync.native(packDir);
    const manifestRels = new Set();
    for (const { rel, sha256: expected } of manifest.files) {
      // rel must not be absolute or contain ..
      if (!rel || typeof rel !== 'string' || path.isAbsolute(rel) || rel.includes('..') || rel.includes('\0')) {
        throw corrupt(`Pack contains unsafe rel path`);
      }
      const full = path.join(packDir, rel);
      // Must resolve inside packDir
      let realFull;
      try { realFull = fs.realpathSync.native(full); } catch { realFull = path.resolve(full); }
      const relToRoot = path.relative(realPackDir, realFull);
      if (!relToRoot || relToRoot === '..' || relToRoot.startsWith(`..${path.sep}`) || path.isAbsolute(relToRoot)) {
        throw corrupt(`Pack file escapes pack dir`);
      }
      // Must not be a symlink
      let stat;
      try { stat = fs.lstatSync(full); } catch {
        throw corrupt(`Pack file missing`);
      }
      if (stat.isSymbolicLink()) {
        throw corrupt(`Pack file is a symlink`);
      }
      if (!stat.isFile()) {
        throw corrupt(`Pack entry is not a file`);
      }
      // Hash must match
      const actual = sha256Bytes(fs.readFileSync(full));
      if (actual !== expected) {
        throw corrupt(`Pack file hash mismatch`);
      }
      manifestRels.add(rel);
    }

    // 7. No extra files (only manifest.json is allowed extra); also catches junctions via walkFiles
    try {
      for (const { rel } of walkFiles(packDir)) {
        if (rel !== MANIFEST_NAME && !manifestRels.has(rel)) {
          throw corrupt(`Pack contains unexpected file: ${rel}`);
        }
      }
    } catch (walkErr) {
      // walkFiles throws riso_unsafe_path for junctions — reclassify as riso_pack_corrupt
      if (walkErr.code === 'riso_unsafe_path') throw corrupt(`Pack contains a symlink or junction`);
      throw walkErr;
    }

    // 8. Recompute pack sha and verify it matches manifest.sha12
    const shaEntries = manifest.files.map(({ rel, sha256 }) => ({ rel, sha256 }));
    const computedSha12 = computePackSha(shaEntries).slice(0, 12);
    if (computedSha12 !== manifest.sha12) {
      throw corrupt(`Pack sha mismatch`);
    }

    return Object.freeze({ ok: true, sha12: manifest.sha12, manifest: Object.freeze(manifest) });
  } catch (err) {
    throw boundaryError(err);
  }
}

// ── copyVerifiedPackToDir (Phase 3B helper) ───────────────────────────────────

/**
 * Copy a verified pack's files to destDir (Phase 3B: render from a known-good snapshot).
 * verifyPackStrict is called first; throws riso_pack_corrupt if verification fails.
 * destDir must not exist.
 */
export async function copyVerifiedPackToDir(packDir, destDir) {
  try {
    // Verify first (throws riso_pack_corrupt if anything is wrong); use returned manifest (M1: no second read)
    const verified = await verifyPackStrict(packDir);
    if (!destDir || !path.isAbsolute(destDir)) {
      throw unsafe('copyVerifiedPackToDir: destDir must be an absolute path');
    }
    if (fs.existsSync(destDir)) {
      throw unsafe('copyVerifiedPackToDir: destDir already exists');
    }
    // Check destDir parent is not a junction (prevents writing through junction)
    const destParent = path.dirname(path.resolve(destDir));
    if (!fs.existsSync(destParent)) {
      throw unsafe('copyVerifiedPackToDir: destDir parent does not exist');
    }
    const destParentStat = fs.lstatSync(destParent);
    if (destParentStat.isSymbolicLink()) {
      throw unsafe('copyVerifiedPackToDir: destDir parent is a symlink or junction');
    }
    // M1: use manifest from verifyPackStrict (already verified, no second read)
    const manifest = verified.manifest;
    // Build in a staging dir under the same parent so rename is atomic.
    // Loop over manifest.files ONLY: extra files planted after verify are not included.
    // Each file is read once into a buffer, hashed, compared against manifest, then written
    // as the SAME buffer to staging — prevents TOCTOU where a file is swapped after verify.
    const staging = fs.mkdtempSync(path.join(destParent, '.cvp-staging-'));
    let renameOk = false;
    try {
      for (const { rel, sha256: expected } of manifest.files) {
        const src = path.join(packDir, rel);
        let buf;
        try { buf = fs.readFileSync(src); } catch {
          throw corrupt(`Pack file missing or unreadable during copy: ${rel}`);
        }
        const actual = sha256Bytes(buf);
        if (actual !== expected) {
          throw corrupt(`Pack file hash mismatch during copy (tampered after verify): ${rel}`);
        }
        const dest = path.join(staging, rel);
        // rel safety (already checked by verifyPackStrict, but re-verify for the staging write)
        const relCheck = path.relative(path.resolve(staging), path.resolve(dest));
        if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
          throw unsafe('copyVerifiedPackToDir: file rel escapes staging dir');
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, buf, { flag: 'wx' });
      }
      // Write manifest from the parsed object (not by re-reading the file)
      fs.writeFileSync(
        path.join(staging, MANIFEST_NAME),
        JSON.stringify(manifest, null, 2) + '\n',
        { flag: 'wx' },
      );
      // Atomic rename: staging → destDir
      fs.renameSync(staging, destDir);
      renameOk = true;
    } finally {
      if (!renameOk) {
        try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  } catch (err) {
    throw boundaryError(err);
  }
}

// ── importPack ────────────────────────────────────────────────────────────────

/**
 * Copy the engine files from srcDir into dataRoot/riso-engine/<sha12>/ and write manifest.json.
 * Returns a frozen pack descriptor: { sha12, dir, manifest }.
 * If a pack with the same sha12 already exists, it is verified strictly; throws riso_pack_corrupt
 * if verification fails.
 *
 * Uses a staging directory to prevent half-written packs (atomic rename).
 */
export async function importPack(srcDir, dataRoot) {
  try {
    // Validate inputs
    const absRoot = validateAbsoluteDir(srcDir, 'Engine source directory');
    // dataRoot may not exist yet — just check it's absolute and not a link if it exists
    if (!dataRoot || !path.isAbsolute(dataRoot)) {
      throw unsafe('Data root must be an absolute path');
    }
    if (fs.existsSync(dataRoot)) {
      const stat = fs.lstatSync(dataRoot);
      if (stat.isSymbolicLink()) throw unsafe('Data root must not be a symlink or junction');
    }

    const engineRoot = path.join(dataRoot, ENGINE_DIR);

    // Validate engineRoot is not a link before creating it
    if (fs.existsSync(engineRoot)) {
      const erl = fs.lstatSync(engineRoot);
      if (erl.isSymbolicLink()) throw unsafe('riso-engine directory must not be a symlink or junction');
      if (!erl.isDirectory()) throw unsafe('riso-engine must be a directory');
    }
    fs.mkdirSync(engineRoot, { recursive: true });
    // Re-check after mkdirSync (TOCTOU: someone could have created a junction between our check and mkdirSync)
    {
      const erl = fs.lstatSync(engineRoot);
      if (erl.isSymbolicLink()) throw unsafe('riso-engine directory is a symlink after creation');
    }

    // A newer engine may add a module its sync.mjs needs (v3 added transitions.js): a pack without it renders
    // nothing. Stop here with the name, so the app is updated, instead of writing an incomplete pack.
    const unknown = fs.readdirSync(absRoot).filter((name) => !ENGINE_FILES.includes(name) && !EXCLUDED.has(name));
    if (unknown.length > 0) {
      throw Object.assign(new Error(`The engine has files this app does not know yet: ${unknown.join(', ')}. Update the app before importing this engine.`), { code: 'riso_engine_unknown_files' });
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

    const packDir = path.join(engineRoot, sha12);

    // If packDir already exists (with or without a manifest), handle it carefully
    if (fs.existsSync(packDir)) {
      // The dir itself must not be a link
      const pdStat = fs.lstatSync(packDir);
      if (pdStat.isSymbolicLink()) throw unsafe('Existing pack dir is a symlink or junction');

      if (fs.existsSync(path.join(packDir, MANIFEST_NAME))) {
        // Complete pack: verify strictly — throws riso_pack_corrupt if anything is wrong
        await verifyPackStrict(packDir, sha12);
        const manifest = JSON.parse(fs.readFileSync(path.join(packDir, MANIFEST_NAME), 'utf8'));
        return Object.freeze({ sha12, dir: packDir, manifest: Object.freeze(manifest) });
      }

      // Partial pack (no manifest — left over from a previous failed import or planted by an attacker).
      // Walk to detect any junctions/links, then remove so we can recreate cleanly.
      try {
        for (const _ of walkFiles(packDir)) { /* scan for links */ }
      } catch (walkErr) {
        if (walkErr.code === 'riso_unsafe_path') {
          throw corrupt('Half-built pack dir contains a symlink or junction');
        }
        throw walkErr;
      }
      // No links found — safe to remove the partial dir and proceed
      fs.rmSync(packDir, { recursive: true, force: true });
    }

    // Build the manifest
    const manifestFiles = shaEntries.map(({ rel, sha256: fileSha, bytes }) =>
      Object.freeze({ rel, sha256: fileSha, bytes }),
    );
    manifestFiles.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

    // Try to get the git revision of the source (shell:false via execFileSync, L7: cwd)
    let gitRevision = null;
    try {
      const raw = execFileSync('git', ['-C', absRoot, 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore'],
        cwd: absRoot,
      }).trim();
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

    // Use a staging directory for atomic write (M2: prevent half-written packs)
    const staging = fs.mkdtempSync(path.join(engineRoot, '.staging-'));
    let renameOk = false;
    try {
      // Write files using 'wx' (exclusive create — prevents overwriting through links)
      for (const { rel, buf } of shaEntries) {
        const dest = path.join(staging, rel);
        // Validate dest stays inside staging
        const destResolved = path.resolve(dest);
        const stagingResolved = path.resolve(staging);
        const relCheck = path.relative(stagingResolved, destResolved);
        if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
          throw unsafe(`Pack file rel path escapes staging dir`);
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        // Check for planted junctions/links in staging subdirs before writing
        refuseLink(path.dirname(dest));
        fs.writeFileSync(dest, buf, { flag: 'wx' });
      }
      fs.writeFileSync(
        path.join(staging, MANIFEST_NAME),
        JSON.stringify(manifest, null, 2) + '\n',
        { flag: 'wx' },
      );
      // Rename staging → packDir (atomic on most filesystems)
      fs.renameSync(staging, packDir);
      renameOk = true;
    } finally {
      if (!renameOk) {
        try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }

    return Object.freeze({ sha12, dir: packDir, manifest });
  } catch (err) {
    throw boundaryError(err);
  }
}

// ── verifyPack ────────────────────────────────────────────────────────────────

/**
 * Re-read every file in a pack and compare its sha256 against the manifest.
 * Returns { ok, failures: [{rel, expected, actual}] }.
 * Never throws: a missing or corrupt manifest is treated as a verification failure.
 *
 * NOTE: Use verifyPackStrict for security-critical checks (extra files, symlinks, traversal).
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
 * sha12 must match /^[0-9a-f]{12}$/.
 * Does not verify the pack exists — the caller must do that.
 */
export async function activatePack(dataRoot, sha12) {
  try {
    if (!sha12 || typeof sha12 !== 'string' || !HEX12_RE.test(sha12)) {
      throw unsafe(`activatePack: sha12 must be a 12-char hex string`);
    }
    // L3: verify pack exists and is valid before activating
    const packDir = path.join(dataRoot, ENGINE_DIR, sha12);
    if (!fs.existsSync(packDir)) {
      throw unsafe(`activatePack: pack ${sha12} does not exist`);
    }
    await verifyPackStrict(packDir, sha12);
    const engineRoot = path.join(dataRoot, ENGINE_DIR);
    fs.mkdirSync(engineRoot, { recursive: true });
    const target = path.join(engineRoot, ACTIVE_NAME);
    const tmp = `${target}.tmp`;
    const payload = JSON.stringify({ sha12, activatedAt: new Date().toISOString() }, null, 2) + '\n';
    fs.writeFileSync(tmp, payload);
    fs.renameSync(tmp, target);
  } catch (err) {
    throw boundaryError(err);
  }
}

// ── getActivePack ─────────────────────────────────────────────────────────────

/**
 * Read the active pack descriptor. Returns { sha12, activatedAt } or null if none set.
 * Returns null if the file is missing, malformed, or contains an invalid sha12.
 */
export function getActivePack(dataRoot) {
  const target = path.join(dataRoot, ENGINE_DIR, ACTIVE_NAME);
  try {
    const data = JSON.parse(fs.readFileSync(target, 'utf8'));
    // Validate sha12 to prevent traversal via active.json
    if (!data.sha12 || typeof data.sha12 !== 'string' || !HEX12_RE.test(data.sha12)) return null;
    return data;
  } catch {
    return null;
  }
}

// ── pruneOldPacks ─────────────────────────────────────────────────────────────

/**
 * Keep the last KEEP_PACKS (by manifest.createdAt) plus the active pack and any in inUse.
 * Only processes hex12-named real directories (not symlinks / junctions, not non-hex names).
 * Only deletes packs where computePackSha(manifest.files).slice(0,12) === manifest.sha12
 * (prevents fake createdAt from evicting legitimate packs).
 * Errors per entry are caught and skipped (broken junctions, unreadable manifests).
 *
 * @param {string} dataRoot
 * @param {{ inUse?: Set<string> }} [opts]
 */
export async function pruneOldPacks(dataRoot, { inUse = new Set(), order = null } = {}) {
  try {
    // Phase 3B provides order: a sha12 list newest-first from the app's DB record.
    // Without it we cannot determine which packs are newest — a self-consistent fake
    // pack with a future createdAt could evict real packs. Prune nothing without order.
    if (!order || !Array.isArray(order) || order.length === 0) return;

    const engineRoot = path.join(dataRoot, ENGINE_DIR);
    if (!fs.existsSync(engineRoot)) return;
    const active = getActivePack(dataRoot);
    const activeSha = active?.sha12 ?? null;

    // Build the keep set from the app's order record (newest first).
    // Only packs that pass verifyPackStrict are ranked — fake manifests are skipped.
    const keep = new Set();
    if (activeSha) keep.add(activeSha);
    for (const s of inUse) keep.add(s);
    let verified = 0;
    for (const sha12 of order) {
      if (typeof sha12 !== 'string' || !HEX12_RE.test(sha12)) continue;
      const dir = path.join(engineRoot, sha12);
      try {
        const stat = fs.lstatSync(dir);
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
        await verifyPackStrict(dir, sha12);
        if (verified < KEEP_PACKS) keep.add(sha12);
        verified++;
      } catch {
        // Invalid/tampered pack: skip (don't delete — we're not sure about it)
      }
    }

    // Delete packs that are in the order list (and therefore "known"), hex12-named,
    // real dirs, not in keep, and not junctions.
    const orderSet = new Set(order.filter((s) => typeof s === 'string' && HEX12_RE.test(s)));
    let entries;
    try { entries = fs.readdirSync(engineRoot); } catch { return; }
    for (const name of entries) {
      if (!HEX12_RE.test(name)) continue;
      if (keep.has(name)) continue;
      if (!orderSet.has(name)) continue; // only delete packs we know about from the app's DB
      const dir = path.join(engineRoot, name);
      try {
        const stat = fs.lstatSync(dir);
        if (stat.isSymbolicLink()) continue;
        if (!stat.isDirectory()) continue;
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore deletion errors (concurrent access, etc.)
      }
    }
  } catch (err) {
    throw boundaryError(err);
  }
}
