// Full-AI reel render job (P3 / 155 H3, 29 Oct 2026).
// Takes a HyperFrames project folder the skill prepared (composition + voice + spec),
// renders it with the pinned HF version, finalises loudness, extracts a cover frame,
// and files the result as a new render/version of a content item — ready for his review.
// Nothing is published: the item lands in state 'rendered' and waits for QC → approval.
//
// Renderer is injectable so tests pass a fake renderer; production uses runHyperFrames.
// The job runs heavy (one at a time on the laptop worker) and is never scheduled automatically.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { behind } from '../core/priority.js';
import { paths } from '../config.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../core/util.js';
import { AppError, MissingRequirementError, conflict } from '../core/errors.js';
import { probe } from '../media/ffmpeg.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { finalizeHfAudio, DEFAULT_TARGET_LUFS } from '../media/hf-loudness.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { createContentItem, addVersion, getItem } from '../content/store.js';
import { transition } from '../content/states.js';
import { afterRenderFiledSafe } from '../content/after-render.js';
import { enqueue } from './queue.js';
import { withDelivery } from '../content/delivery.js';
import { validatePackage } from '../content/package-schema.js';
import { jobSignal } from '../core/job-context.js';
import { withDisclosures } from '../content/presenter.js';
import { verifyRenderReceipt } from '../content/timing-receipt.js';
import { nativeTimings } from '../reels/engine-timeline.js';

/** Slice 1A B2: the receipt + scene table fields of a native 3D render ({} without an engine timeline, or when it is not the picture's length). */
function nativeTimingsOrNone({ engineTimeline, pkg, videoSha, probed, renderId, log }) {
  if (!engineTimeline) return {};
  const video = probed?.streams?.find((s) => s.codec_type === 'video');
  const videoDurationS = Number(video?.duration ?? probed?.format?.duration);
  const { timings, problem } = nativeTimings({ timeline: engineTimeline, pkgScenes: pkg.scenes, videoSha256: videoSha, videoDurationS, renderId });
  if (problem) log(`reels.render: no timing receipt: ${problem}. The render is filed without scene times.`, null, 'warn');
  else if (timings.sceneMap.by === 'position') log('reels.render: scenes were matched by position only (the part ids are not the package scene ids); Review shows them as parts, the render keeps no scene times.', null, 'warn');
  else if (!timings.sceneMap.by) log(`reels.render: the reel's parts could not be matched to the package scenes (${timings.sceneMap.reason}); Review shows play times only.`, null, 'warn');
  return timings ?? {};
}

// States from which a new version cannot be imported (the item is mid-publish or already approved).
// 'approved' and 'scheduled' are refused because addVersion revokes approval.
export const NOT_IMPORTABLE = new Set(['published', 'uploading', 'cancelled', 'approved', 'scheduled']); // R3-PORT-4: exported so the engine route refuses such an item before a long render

// HyperFrames render output is always written to <projectDir>/out/render.mp4.
const HF_OUT_SUBPATH = path.join('out', 'render.mp4');

// Path to npm-cli.js relative to the current Node.js binary.
// Using process.execPath avoids ENOENT on Windows where 'npm' is not on PATH as an executable.
const npmCliPath = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

// Telemetry off + full network lockdown for HyperFrames child process.
// HYPERFRAMES_* env vars prevent update-checks, optional installs, and auto-installs.
// npm_config_offline=true is a belt-and-suspenders guard on top of --offline in the argv.
const HF_TELEMETRY_ENV = {
  DO_NOT_TRACK: '1',
  HYPERFRAMES_NO_TELEMETRY: '1',
  HYPERFRAMES_NO_UPDATE_CHECK: '1',
  HYPERFRAMES_NO_AUTO_INSTALL: '1',
  HYPERFRAMES_NO_OPTIONAL_INSTALL: '1',
  npm_config_offline: 'true',
};

/**
 * Returns true when the npm exec stderr/message indicates hyperframes is not in the local
 * cache (ENOTCACHED) or hyperframes specifically could not be found (E404 in --offline mode).
 * Generic E404 errors for other packages are NOT treated as renderer_missing.
 * @param {string} text  - combined stderr + any error message
 */
function isRendererMissing(text) {
  // ENOTCACHED is unambiguous — only the target package gives this in --offline mode.
  if (/ENOTCACHED|code ENOTCACHED/.test(text)) return true;
  // E404 can come from any package; only treat it as missing when it references hyperframes.
  if (/\bE404\b|404 Not Found/i.test(text)) {
    return /hyperframes/i.test(text);
  }
  return false;
}

// stripAbsPaths lives in src/core/strip-paths.js; re-exported so every existing import keeps working.
export { stripAbsPaths };

/**
 * Scan composition files for external URL references at fetch positions.
 *
 * LINT-ONLY: This is a static lint over the snapshot, not a sandbox. It catches
 * accidental external fetch references (src=, href=, url(), @import, fetch(), etc.)
 * that would cause the renderer to phone home, defeating offline rendering.
 * His review of every video is the real control.
 *
 * Allowlisted (NOT flagged):
 *   - xmlns and xmlns:ns attributes (XML namespace declarations, never fetched)
 *   - http://www.w3.org/... URIs in any string context (W3C namespace URIs)
 *   - Top-level JSON "$schema" key values (JSON Schema refs, never fetched)
 *   - URL strings in JS variable assignments / code comments (not fetch positions)
 *
 * @param {string} projectDir
 */
export function checkCompositionUrls(projectDir) {
  // M5: .svg (SVG files may have <image href="https://..."/>) and .htm added alongside .html.
  const SCAN_EXTS = new Set(['.html', '.htm', '.svg', '.js', '.css', '.json', '.mjs']);

  function scanDir(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'out') continue;
        scanDir(path.join(dir, entry.name));
      } else if (entry.isFile() && SCAN_EXTS.has(path.extname(entry.name).toLowerCase()) && entry.name !== 'spec.json') {
        const filePath = path.join(dir, entry.name);
        let raw;
        try { raw = fs.readFileSync(filePath, 'utf8'); } catch { continue; }

        // Strip allowed patterns before checking:
        // 1. xmlns attributes: xmlns="..." or xmlns:ns="..."  (XML namespace declarations)
        // 2. W3C namespace URIs in string literals (never fetched by a browser/renderer)
        // 3. Top-level "$schema" key values in JSON (JSON Schema refs, never fetched)
        const stripped = raw
          .replace(/\bxmlns(?::\w+)?\s*=\s*"[^"]*"/g, 'xmlns=""')
          .replace(/(['"])https?:\/\/(?:www\.)?w3\.org\/[^'"]*\1/g, '""')
          .replace(/"(?:\$schema)"\s*:\s*"[^"]*"/g, '"$schema":""');

        // Check for external URLs only at real fetch positions.
        // Patterns (M5 additions marked):
        //   src=/href= — quoted or unquoted https, or protocol-relative //host (M5: unquoted + prel)
        //   url() — CSS, https or protocol-relative //host (M5: prel)
        //   "url": "http..." — JSON asset URL key (HyperFrames fetches at render time)
        //   @import, fetch(), dynamic import(), new URL() — existing patterns
        //   import...from "https://..." — static ES module import (M5)
        //   sendBeacon(), XHR .open("METHOD","https://"), new WebSocket("wss://") — exfiltration (M5)
        const FETCH_POS = /(?:(?:src|href)\s*=\s*["']?https?:\/\/|(?:src|href)\s*=\s*["']?\/\/[^/\s"'>]|url\s*\(\s*["']?https?:\/\/|url\s*\(\s*["']?\/\/[^/\s"')\n]|"url"\s*:\s*"https?:\/\/|@import\s+["']https?:\/\/|fetch\s*\(\s*["']https?:\/\/|import\s*\(\s*["']https?:\/\/|\bimport\s+[^'";\n]*from\s+["']https?:\/\/|new\s+URL\s*\(\s*["']https?:\/\/|\bsendBeacon\s*\(\s*["']https?:\/\/|\.open\s*\(\s*["'][A-Za-z]{3,7}["']\s*,\s*["']https?:\/\/|\bnew\s+WebSocket\s*\(\s*["'](?:wss?|https?):\/\/)/i;

        if (FETCH_POS.test(stripped)) {
          throw new AppError('reels_http_ref',
            `Composition "${entry.name}" has an external URL at a fetch position — composition must be fully local`,
            { retryable: false }
          );
        }
      }
    }
  }

  scanDir(projectDir);
}

// Cap values for snapshotProject.
const SNAPSHOT_SIZE_CAP = 500 * 1024 * 1024; // 500 MB
const SNAPSHOT_FILE_CAP = 10_000;
// Directories to skip when snapshotting (output artefacts, installed packages).
const SNAPSHOT_SKIP_DIRS = new Set(['out', 'node_modules']);

/**
 * Copy a HyperFrames project into a fresh staging directory under destBase.
 * Refuses symlinks, junctions, reparse points, hardlinks (nlink > 1),
 * device files and any other entry that is not a plain regular file or directory.
 * Skips out/ and node_modules/.
 * Caps total size at 500 MB and file count at 10 000.
 *
 * Returns the path of the staging directory.
 *
 * A: Snapshot before any fs read on spec/voice/srt so TOCTOU swaps (e.g. junction
 * swapped in after enqueue) are caught.
 *
 * @param {string} resolvedProjectDir  - real absolute path to the project
 * @param {string} destBase            - parent dir for the staging copy (data/tmp)
 * @returns {string} snapDir
 */
/**
 * @param {string} resolvedProjectDir
 * @param {string} destBase
 * @param {{ _lstat?: Function }} [opts]
 *   _lstat: injectable lstat for TOCTOU testing (default = fs.lstatSync).
 */
export function snapshotProject(resolvedProjectDir, destBase, { _lstat = fs.lstatSync } = {}) {
  let totalSize = 0;
  let fileCount = 0;

  const snapDir = path.join(destBase, `snap-${newId('snap')}`);
  fs.mkdirSync(snapDir, { recursive: true });

  function walk(src, dst) {
    // withFileTypes: true — Dirent.isSymbolicLink() catches both symlinks AND junctions
    // on Node.js 20+ Windows (junctions are a Windows-only reparse point that the
    // POSIX layer maps to symlinks in the Dirent API).
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const srcPath = path.join(src, entry.name);
      const dstPath = path.join(dst, entry.name);

      if (entry.isSymbolicLink()) {
        throw new AppError('reels_unsafe_project',
          `Project contains a symbolic link or junction: ${entry.name}`,
          { retryable: false });
      }

      if (entry.isDirectory()) {
        if (SNAPSHOT_SKIP_DIRS.has(entry.name)) continue;
        // T2: lstat the directory before AND after recursing so a swap is caught.
        const dirStat1 = _lstat(srcPath);
        fs.mkdirSync(dstPath, { recursive: true });
        walk(srcPath, dstPath);
        const dirStat2 = _lstat(srcPath);
        if (dirStat2.ino !== dirStat1.ino || dirStat2.dev !== dirStat1.dev) {
          throw new AppError('reels_unsafe_project',
            `Directory changed during snapshot (possible TOCTOU swap): ${entry.name}`,
            { retryable: false });
        }
        continue;
      }

      if (!entry.isFile()) {
        // Reject device files, named pipes, sockets, etc.
        throw new AppError('reels_unsafe_project',
          `Project contains an unsafe entry (not a regular file or directory): ${entry.name}`,
          { retryable: false });
      }

      // T2: lstat before copy (stat1) — check for hardlinks and capture baseline identity.
      const stat1 = _lstat(srcPath);
      // Check for hardlinks: nlink > 1 means multiple directory entries share the same inode.
      // On NTFS, normal files have nlink === 1; hardlinks raise it to 2+.
      if (stat1.nlink > 1) {
        throw new AppError('reels_unsafe_project',
          `Project contains a hardlinked file: ${entry.name}`,
          { retryable: false });
      }

      totalSize += stat1.size;
      fileCount += 1;

      if (totalSize > SNAPSHOT_SIZE_CAP) {
        throw new AppError('reels_project_too_large',
          `Project exceeds the 500 MB snapshot size cap`,
          { retryable: false });
      }
      if (fileCount > SNAPSHOT_FILE_CAP) {
        throw new AppError('reels_project_too_large',
          `Project exceeds the ${SNAPSHOT_FILE_CAP} file count cap`,
          { retryable: false });
      }

      fs.copyFileSync(srcPath, dstPath);

      // T2: lstat after copy (stat2) — detect a TOCTOU swap between readdir and copy.
      // If ino, dev, or size changed, or if the path is now a symlink, the project is unsafe.
      const stat2 = _lstat(srcPath);
      if (stat2.ino !== stat1.ino || stat2.dev !== stat1.dev || stat2.size !== stat1.size || stat2.isSymbolicLink()) {
        throw new AppError('reels_unsafe_project',
          `File changed during snapshot (possible TOCTOU swap): ${entry.name}`,
          { retryable: false });
      }
    }
  }

  // T1d: self-clean the partial snapshot on any error so disk is not littered.
  try {
    walk(resolvedProjectDir, snapDir);
  } catch (err) {
    try { fs.rmSync(snapDir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
    throw err;
  }
  return snapDir;
}

/**
 * Production HyperFrames renderer.
 * Runs `node <npm-cli.js> exec --offline --yes -- hyperframes@0.8.210 render <projectDir> --workers 2`
 * without shell:true. `--offline` prevents any network fetch; if the package is not in the
 * local npm cache the job fails immediately with AppError('renderer_missing') so the
 * creator can warm the cache before retrying.
 *
 * @param {string} projectDir
 * @param {{ signal?: AbortSignal, log?: function, _spawn?: function }} [opts]
 *   _spawn is injectable for unit tests (default = node:child_process spawn).
 * @returns {Promise<{ outFile: string }>}
 */
/**
 * Where npm keeps its cache: his user .npmrc puts it on the USB drive D:. Asked only after a render could not find HyperFrames,
 * so a normal render pays nothing. null when npm cannot say.
 */
function npmCacheDir() {
  try {
    return execFileSync(process.execPath, [npmCliPath, 'config', 'get', 'cache'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 }).trim() || null;
  } catch {
    return null;
  }
}

export function runHyperFrames(projectDir, { signal, log = () => {}, _spawn = spawn, _npmCacheDir = npmCacheDir } = {}) {
  const outFile = path.join(projectDir, HF_OUT_SUBPATH);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    // M5: Check composition files for external URLs inside the Promise so the error becomes
    // a proper rejection that assert.rejects can match (sync throws bypass the validator).
    try { checkCompositionUrls(projectDir); } catch (err) { return reject(err); }

    // Never shell:true; structured args only via process.execPath + npm-cli.js.
    // M4: Using process.execPath ensures we never get ENOENT on Windows where 'npm'
    // is a .cmd wrapper that does not work without shell:true.
    // --offline: no network — fails fast with ENOTCACHED if not in local cache.
    // --yes:     skip interactive install prompt (redundant with --offline, but defensive).
    // --:        separator so npm exec does not parse HF flags as its own.
    const child = behind(_spawn(
      process.execPath,
      [npmCliPath, 'exec', '--offline', '--yes', '--', 'hyperframes@0.8.210', 'render', projectDir, '--workers', '2'],
      // L1: cwd is NOT projectDir — planted scripts in the project dir must not run.
      { env: { ...process.env, ...HF_TELEMETRY_ENV }, windowsHide: true }
    ));
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let stderr = '';
    let aborted = false;
    // L6: On win32 kill the whole process tree (taskkill /T /F) so HyperFrames sub-processes
    // don't continue rendering in the background after cancellation.
    // Reject the Promise immediately after sending the kill so callers are not blocked
    // waiting for the OS to fully reap the process (the 'close' event may lag).
    // G: Use an absolute path for taskkill so it works even when System32 is not on PATH.
    const taskkillExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const abort = () => {
      aborted = true;
      if (process.platform === 'win32' && child.pid) {
        _spawn(taskkillExe, ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
      } else {
        child.kill('SIGKILL');
      }
      reject(signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (d) => log(d.trim()));
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-20000); });
    child.on('error', (e) => {
      signal?.removeEventListener('abort', abort);
      if (child.pid) { stderr = `${stderr}\n${e.message}`.slice(-20000); return; }
      // npm/node binary not reachable.
      reject(new MissingRequirementError(
        `Could not start npm exec for HyperFrames: ${stripAbsPaths(e.message)}`,
        'Make sure Node.js is installed, then run `npm exec -- hyperframes@0.8.210 --version` once to warm the local cache.'
      ));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (aborted) { reject(signal.reason); return; }
      if (code !== 0) {
        // Package not in the local npm cache (--offline mode prevents download).
        if (isRendererMissing(stderr)) {
          // The cache lives on a drive that is not connected (the USB drive D:): say that, not "warm the cache".
          const cacheDir = _npmCacheDir();
          const drive = cacheDir ? path.parse(cacheDir).root.replace(/[\\/]+$/, '') : '';
          if (drive && !fs.existsSync(`${drive}${path.sep}`)) {
            reject(new AppError('renderer_missing',
              `HyperFrames is kept in the npm cache on drive ${drive}, which is not connected`,
              { retryable: true, hint: `Plug in the drive ${drive} (the USB drive with the npm cache), wait a few seconds, then press Retry.` }
            ));
            return;
          }
          reject(new AppError('renderer_missing',
            `hyperframes@0.8.210 is not in the local npm cache. Run once on the laptop: npm exec -- hyperframes@0.8.210 --version`,
            // M5: hint must say to warm npx cache, never install globally.
            { retryable: false, hint: 'Run `npm exec -- hyperframes@0.8.210 --version` on the laptop once to warm the local npm cache, then retry the job.' }
          ));
          return;
        }
        // L3: Strip absolute paths before including stderr in the error message.
        reject(new AppError('hf_render_failed',
          `hyperframes@0.8.210 exited ${code}: ${stripAbsPaths(stderr.slice(-600))}`,
          { retryable: false }
        ));
        return;
      }
      if (!fs.existsSync(outFile)) {
        reject(new AppError('hf_render_failed', `hyperframes@0.8.210 succeeded but ${HF_OUT_SUBPATH} was not written`, { retryable: false }));
        return;
      }
      resolve({ outFile });
    });
  });
}

/**
 * Run the full-AI reel render job.
 *
 * @param {object} opts
 * @param {object}   opts.db          - App database
 * @param {object}   opts.settings    - App settings (from getSettings())
 * @param {string}   opts.projectDir  - Path to the prepared HF project (index.html, assets/, vo.wav)
 * @param {string}   opts.voiceFile   - Path to the mono WAV voice for the finalize step
 * @param {string}   opts.specFile    - Path to the JSON import spec (package + metadata)
 * @param {string}   [opts.contentId] - M1: Content item to target (from POST body, NEVER from spec)
 * @param {Function} [opts.renderer]  - Renderer fn: async (projectDir, opts) => { outFile }; default = runHyperFrames
 * @param {Function} [opts.log]       - Job log fn (message, data?, level?)
 * @param {AbortSignal} [opts.signal] - Cancellation signal (from the job worker)
 * @param {Function} [opts._renameSync] - Injectable for EXDEV fallback test
 * @param {Function} [opts._validatePaths] - M3/A: Injectable path re-validator.
 *   FAILS CLOSED: default throws — jobs must always be dispatched via the route handler
 *   which injects validateReelsPaths. Tests inject a passthrough.
 *   Must return { projectDir, voiceFile, specFile } with resolved absolute paths.
 * @param {Function} [opts._snapshotProject] - A: Injectable project snapshot fn.
 *   Default = real snapshotProject (copy + safety checks). Tests inject a passthrough.
 * @param {string|null} [opts.jobId] - F: Job's own DB id (to exclude self from duplicate check).
 * @returns {Promise<{ contentId, versionId, renderId }>}
 */
export async function reelsRenderJob({
  db,
  settings,
  projectDir,
  voiceFile,
  specFile,
  contentId,            // M1: from POST body only — spec.contentId is always ignored
  /**
   * M3 security: disclosureProfile must come from the job payload (set server-side by
   * enqueueAnimatedRender), never from spec.json.  spec.json is an untrusted artifact — an
   * attacker who tampers with it could suppress AI disclosures by setting all flags to false.
   * When null/undefined (legacy reels.render jobs, not animated), the safe default is used.
   */
  disclosureProfile: jobDisclosureProfile = null,
  renderer = runHyperFrames,
  log = () => {},
  signal = jobSignal(),
  /** Injectable for tests: throw EXDEV to exercise the cpSync fallback. */
  _renameSync = fs.renameSync,
  /**
   * Injectable path re-validator (M3/A). FAILS CLOSED: no default → throws.
   * Production handlers.js passes validateReelsPaths(d, v, s, reelsProjectsRoot()).
   * Must return { projectDir, voiceFile, specFile } with resolved absolute paths.
   */
  _validatePaths = () => {
    throw new AppError('reels_no_validator',
      '_validatePaths is required: this job must be dispatched via the route handler which injects validateReelsPaths',
      { retryable: false });
  },
  /**
   * Injectable project snapshot fn (A). Default = real snapshotProject.
   * Tests inject a passthrough: (src) => src.
   */
  _snapshotProject = snapshotProject,
  /** F: Job's own DB id (excluded from duplicate-running check). */
  jobId = null,
  /**
   * C3 (3 Nov 2026): OPTIONAL original score + SFX under the narration. Default null = OFF, and the job then
   * behaves exactly as before. Shape: { music?: 'audio/music.wav', sfx?: 'audio/sfx_events.json',
   * duckDb?: 9, musicDb?: 0, targetLufs?: -14, alreadyDucked?: false } — paths relative to the project folder
   * (read from the snapshot). alreadyDucked: true = the stems (audio_reel.py) are already ducked under the speech,
   * so the app applies no duck of its own. Validated in reels-audio-mix.js. Comes from the job payload only,
   * never from spec.json.
   */
  audioMix = null,
  /** Injectable for tests: the mixer (default = mixReelAudio, loaded only when audioMix is set). */
  _mixAudio = null,
  /** Injectable for tests: the loudness finalizer (default = finalizeHfAudio). */
  _finalize = finalizeHfAudio,
  /** R3-PORT: true = voiceFile is already the finished mix (the reel engine's mix.wav holds the voice): finalize it as it is. Payload only. */
  premixedAudio = false,
  /** R3 fix: with premixedAudio, the copy of the mix the engine job mastered in its own snapshot (engine-audio.js). Never from a payload. */
  premixedAudioFile = null,
  /**
   * Slice 1A B2: the exact timeline of a native 3D render (src/reels/engine-timeline.js engineTimeline, from the engine job's own
   * sanitised spec). Never from a payload. Given: the render is filed with a timing receipt and the segment -> scene table. Absent: as before.
   */
  engineTimeline = null,
} = {}) {
  signal?.throwIfAborted();
  // R3-PORT: the voice is already in the mix, so a second mix (audioMix) would add it twice.
  if (premixedAudio && audioMix) throw new AppError('reels_premixed_conflict', 'premixedAudio and audioMix cannot be used together: the voice would be mixed in twice', { retryable: false });

  // ── 0a. Validate paths (M3/A: re-validate inside the job, fail-closed) ──────
  // Default FAILS CLOSED — no injected validator throws.
  // Returns resolved absolute paths used for all subsequent reads.
  const validated = _validatePaths(projectDir, voiceFile, specFile);
  const resolvedProject = validated.projectDir;
  const resolvedVoice   = validated.voiceFile;
  const resolvedSpec    = validated.specFile;

  // ── 0b. Duplicate job guard — BEFORE snapshot so a refused job copies nothing ─
  // T1e: This check runs BEFORE _snapshotProject so a 409-rejected job never creates a snapDir.
  // Belt-and-suspenders: route already checks before enqueue; this catches races.
  if (jobId) {
    const dupe = db.get(
      "SELECT id FROM jobs WHERE type = 'reels.render' AND status IN ('queued', 'running') AND json_extract(payload_json, '$.projectDir') = ? AND id != ?",
      resolvedProject, jobId
    );
    if (dupe) {
      throw conflict(`A reels.render job for this project is already running (job ${dupe.id}) — wait for it to finish or cancel it first`);
    }
  }

  // ── 0c. Snapshot (A: safe copy, refuses symlinks/junctions/hardlinks/oversized) ─
  // snapshotProject self-cleans on throw (T1d). The snapDir is our sandbox from here.
  const snapDir = _snapshotProject(resolvedProject, paths.tmp);
  // snapIsNew: false when _snapshotProject is a passthrough returning resolvedProject itself.
  // We only clean up when we created a real new directory (avoid deleting the original project).
  const snapIsNew = snapDir !== resolvedProject;

  // Map validated paths to their snapshot equivalents.
  // PASSTHROUGH_SNAP returns the original dir so path.relative still works even when
  // specFile or voiceFile are outside projectDir (test-only scenario).
  const snapSpec  = path.join(snapDir, path.relative(resolvedProject, resolvedSpec));
  const snapVoice = path.join(snapDir, path.relative(resolvedProject, resolvedVoice));

  try {
  // ── 1. Read + validate spec ─────────────────────────────────────────────────
  if (!fs.existsSync(snapSpec)) {
    throw new AppError('reels_spec_missing', `Spec file not found: ${path.basename(snapSpec)}`, { retryable: false });
  }
  // L7: Reject oversized spec files before parsing (1 MB cap).
  const specBytes = fs.statSync(snapSpec).size;
  if (specBytes > 1_048_576) {
    throw new AppError('reels_spec_too_large',
      `Spec file exceeds 1 MB (${specBytes} bytes) — reduce the package size`,
      { retryable: false }
    );
  }
  // A: Wrap JSON.parse so a malformed spec never leaks its content into the error message.
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(snapSpec, 'utf8'));
  } catch {
    throw new AppError('reels_spec_invalid', 'spec is not valid JSON', { retryable: false });
  }
  // spec.contentId is intentionally ignored (M1) — contentId comes from the POST body only
  const pkg = { ...spec.package, generation: { ...spec.package?.generation, at: spec.package?.generation?.at ?? nowIso() } };
  const deliveredPkg = withDelivery(pkg);
  const check = validatePackage(deliveredPkg);
  if (!check.ok) {
    throw new AppError('reels_spec_invalid', `Import spec package is invalid: ${check.issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')}`, { retryable: false });
  }
  // M3 security: disclosureProfile comes ONLY from the job payload (jobDisclosureProfile),
  // never from spec.json.  spec.disclosureProfile is deliberately ignored here:
  //   - spec.json is an untrusted artifact written to disk; an attacker who can write to it
  //     could set all flags to false and suppress AI disclosures.
  //   - The job payload is written server-side by enqueueAnimatedRender before the job is
  //     enqueued, and is stored in the jobs table which only the server can write to.
  //
  // Fields in disclosureProfile:
  //   syntheticPresenter — animated/avatar presenter (sets youtube.containsSyntheticMedia)
  //   aiTwin            — true only when the avatar is the creator's own recorded face
  //   syntheticVoice    — true for TTS/cloned voice, false for a real uploaded recording
  //   animated          — internal flag; marks this as an animated rig render
  //
  // Safe default (null payload = legacy reels.render, not animated): syntheticPresenter + syntheticVoice.
  // aiTwin is NOT the default because the Muse rig is not the creator's real face.
  const disclosureProfile = jobDisclosureProfile ?? { syntheticPresenter: true, syntheticVoice: true, animated: true };
  const disclosedPkg = withDisclosures(deliveredPkg, disclosureProfile);
  signal?.throwIfAborted();

  // M1: Guard using contentId from job payload (spec.contentId is never trusted).
  if (contentId) {
    const row = db.get('SELECT id, state FROM content_items WHERE id = ?', contentId);
    if (!row) throw new AppError('not_found', `Content item not found`, { status: 404, retryable: false });
    if (NOT_IMPORTABLE.has(row.state)) {
      throw new AppError('conflict', `Cannot import: the item is ${row.state}`, { status: 409, retryable: false });
    }
  }

  // ── 2. Render ───────────────────────────────────────────────────────────────
  // A: Pass snapDir to the renderer — it works on the snapshot copy, not the original.
  log(premixedAudio
    ? `reels.render: running the 3D reel engine on ${path.basename(snapDir)}`
    : `reels.render: running HyperFrames renderer on ${path.basename(snapDir)}`);
  const { outFile: rawRender } = await renderer(snapDir, { signal, log });
  signal?.throwIfAborted();
  log(`reels.render: raw render → ${path.basename(rawRender)}`);

  // ── 3. Finalize loudness (HF mono → stereo pan -3.01 dB, AAC) ───────────────
  const stagingDir = path.join(paths.tmp, `reels-render-${newId('rnd')}`);
  fs.mkdirSync(stagingDir, { recursive: true });
  const finalMp4 = path.join(stagingDir, 'final.mp4');
  try {
    // A: Use snapVoice (the snapshot copy of the voice file) for loudness finalization.
    let finalizeSource = snapVoice;
    let finalizeOpts = { signal };
    let mixedWav = null;
    if (audioMix) {
      // C3: score under the voice + SFX at their times, mastered to the target. Inputs are read from the
      // snapshot (snapDir), so they were already checked for links/junctions by snapshotProject.
      const mixAudio = _mixAudio ?? (await import('./reels-audio-mix.js')).mixReelAudio;
      mixedWav = path.join(stagingDir, 'audio-mix.wav');
      log('reels.render: mixing score + SFX under the narration');
      const mixed = await mixAudio({
        projectDir: snapDir, voiceFile: snapVoice, videoFile: rawRender, audioMix, outWav: mixedWav, signal,
      });
      signal?.throwIfAborted();
      if (mixed?.plan?.heldDb) log(`reels.render: music held ${mixed.plan.heldDb} dB under the level set, so the voice stays above it`);
      finalizeSource = mixedWav;
      finalizeOpts = { signal, premixed: true, targetLufs: mixed?.targetLufs ?? audioMix.targetLufs ?? DEFAULT_TARGET_LUFS };
    } else if (premixedAudio) {
      // R3-PORT: the snapshot copy of the engine's mix is used as it is (stereo, no pan, no second mix); the default -14 LUFS target applies.
      // R3 fix: or the copy the engine job mastered before the render, when the mix was outside the target.
      if (premixedAudioFile) finalizeSource = premixedAudioFile;
      finalizeOpts = { signal, premixed: true, engineMix: true };
      log(premixedAudioFile ? 'reels.render: using the premixed audio mastered in this job' : 'reels.render: using the premixed audio of the 3D reel engine as it is');
    } else {
      log('reels.render: finalizing loudness (HF mono → stereo -3.01 dB pan)');
    }
    const { lufs } = await _finalize(rawRender, finalizeSource, finalMp4, finalizeOpts);
    // The mix WAV is a working file: it must not travel into the media folder with final.mp4.
    if (mixedWav) { try { fs.rmSync(mixedWav, { force: true }); } catch { /* best effort */ } }
    log(`reels.render: finalized loudness = ${lufs} LUFS`);
    signal?.throwIfAborted();

    // ── 4. Cover frame ───────────────────────────────────────────────────────────
    const coverAt = Number(spec.coverAt ?? 1);
    const coverPng = path.join(stagingDir, 'cover.png');
    await ffmpeg(['-y', '-v', 'error', '-ss', String(coverAt), '-i', finalMp4,
      '-frames:v', '1', coverPng], { timeoutMs: 60_000, signal });
    if (!fs.existsSync(coverPng)) throw new AppError('reels_cover_failed', 'Cover frame extraction wrote nothing', { retryable: false });
    signal?.throwIfAborted();

    // ── 5. Probe final MP4 ───────────────────────────────────────────────────────
    const probed = await probe(finalMp4);
    const durationS = Number(probed?.format?.duration);
    if (!Number.isFinite(durationS) || durationS <= 0) {
      throw new AppError('reels_probe_failed', 'Could not determine duration of the finalized MP4', { retryable: false });
    }
    const videoSha = await sha256File(finalMp4);
    const probeJson = JSON.stringify(probed);
    signal?.throwIfAborted();

    // ── 6. Copy SRT if present in snapDir (H1: fixed path, spec.srt is ignored) ──
    // The only safe SRT is one that HyperFrames wrote alongside the composition;
    // spec.srt is an arbitrary caller-supplied path and is never used.
    // A: Check in the snapshot dir (not the original) so TOCTOU is closed.
    let hasSrt = false;
    const fixedSrtPath = path.join(snapDir, 'captions.srt');
    if (fs.existsSync(fixedSrtPath)) {
      fs.copyFileSync(fixedSrtPath, path.join(stagingDir, 'captions.srt'));
      hasSrt = true;
    }

    // ── 7. File render (one transaction) ─────────────────────────────────────────
    const renderId = newId('rnd');
    const assets = Array.isArray(spec.assets) ? spec.assets : [];
    const timings = {
      imported: {
        from: path.basename(rawRender),
        sha256: videoSha,
        at: nowIso(),
        by: 'reels.render',
        how: spec.how ?? 'Full-AI reel rendered in-app by reels.render job',
      },
      scenes: [],
      lane: 'A', // V-P1: a full-AI engine reel: the quality numbers judge it by the engine bar
      captionCues: spec.captionCues ?? 0,
      slideIssues: [],
      captionIssues: [],
      timingMethod: 'estimated_from_word_count',
      timingNote: spec.timingNote ?? 'Captions burned in by HyperFrames; timings from voice unit data',
      unheardScenes: [],
      unspokenScenes: [],
      captionSource: 'script',
      ...nativeTimingsOrNone({ engineTimeline, pkg: disclosedPkg, videoSha, probed, renderId, log }),
    };
    // Verified at filing: the receipt must bind THIS file and this timeline (a legacy render has none and files as before).
    const receiptCheck = verifyRenderReceipt(timings, videoSha);
    if (!receiptCheck.ok) throw new AppError('reels_receipt_failed', `The timing receipt does not match the finished video (${receiptCheck.why})`, { retryable: false });
    const fingerprint = sha256(canonicalJson({ imported: true, video: videoSha }));

    let filedContentId;
    let versionId;
    const filed = db.tx(() => {
      // M1: contentId comes from payload; spec.contentId is ignored.
      const item = contentId
        ? getItem(db, contentId)
        : createContentItem(db, {
          title: pkg.topic.title,
          series: pkg.topic.series,
          pillar: pkg.topic.pillar,
          language: spec.language ?? pkg.language ?? 'hinglish',
          platforms: settings.publishing.platforms,
          state: 'idea',
        });
      filedContentId = item.id;

      // Guard again inside the transaction (state may have changed since the pre-check).
      if (NOT_IMPORTABLE.has(item.state)) {
        throw new AppError('conflict', `Cannot import: the item is now ${item.state}`, { status: 409 });
      }

      // M2: addVersion receives the disclosed package so stored package always has
      // syntheticVoice:true, instagram.isAiGenerated:true, and rewritten disclosure text.
      const version = addVersion(db, item.id, disclosedPkg, {
        createdBy: 'reels.render',
        note: spec.note ?? 'Full-AI reel filed by reels.render job',
        actor: 'reels.render',
      });
      versionId = version.id;
      signal?.throwIfAborted();

      const dir = path.join(paths.media, item.id, renderId);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      // Move staging folder to its final location.
      // On Windows: EXDEV = cross-device move (different drives); EPERM/EBUSY/EACCES = antivirus
      // or the search indexer holding a file handle.  All fall back to copy + verify + delete.
      // Retry EPERM/EBUSY/EACCES up to 3 times with a short synchronous backoff first.
      // (The rename is inside a synchronous db.tx(); Atomics.wait provides the backoff.)
      const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
      const MAX_RENAME_RETRIES = 3;
      const _sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      let renameErr = null;
      for (let attempt = 0; attempt < MAX_RENAME_RETRIES; attempt++) {
        try {
          _renameSync(stagingDir, dir);
          renameErr = null;
          break; // rename succeeded
        } catch (err) {
          if (!RENAME_RETRY_CODES.has(err.code) && err.code !== 'EXDEV') throw err; // unknown
          renameErr = err;
          if (err.code === 'EXDEV') break; // cross-device — no point retrying
          if (attempt < MAX_RENAME_RETRIES - 1) {
            _sleepSync(100 * (attempt + 1)); // 100 ms, 200 ms before last attempt
          }
        }
      }
      if (renameErr) {
        // Copy + verify + delete fallback for EXDEV, EPERM, EBUSY, EACCES
        fs.cpSync(stagingDir, dir, { recursive: true, force: false });
        // Verify the copy succeeded by comparing total sizes.
        const sizeOf = (d) => fs.readdirSync(d, { recursive: true })
          .reduce((sum, f) => {
            try { return sum + fs.statSync(path.join(d, f)).size; } catch { return sum; }
          }, 0);
        const srcSize = sizeOf(stagingDir);
        const dstSize = sizeOf(dir);
        if (dstSize !== srcSize) {
          throw new AppError('reels_file_failed',
            `Copy verification failed (${renameErr.code}): src ${srcSize} bytes, dst ${dstSize} bytes`,
            { retryable: false });
        }
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }

      const at = nowIso();
      db.run(
        `INSERT INTO renders
          (id, content_id, version_id, status, fingerprint, dir,
           video_path, video_sha256, cover_path, srt_path, vtt_path, ass_path,
           duration_s, probe_json, timings_json, tts_provider, assets_json, cost_usd,
           created_at, finished_at)
         VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, ?, NULL, NULL,
                 ?, ?, ?, ?, ?, ?, ?, ?)`,
        renderId, item.id, version.id, fingerprint, dir,
        path.join(dir, 'final.mp4'), videoSha,
        path.join(dir, 'cover.png'),
        hasSrt ? path.join(dir, 'captions.srt') : null,
        durationS, probeJson, JSON.stringify(timings),
        spec.ttsProvider ?? 'indicf5-clone',
        JSON.stringify(assets),
        Number(spec.costUsd ?? 0),
        at, at
      );

      // Transition: addVersion left the item at 'scripted'; move to 'rendered'.
      transition(db, item.id, 'rendered', {
        reason: 'Full-AI reel rendered in-app (reels.render job)',
        actor: 'reels.render',
      });

      db.audit('reels.render', 'content.import_finished', item.id, {
        renderId, video: videoSha, how: 'reels.render job',
      });
      return { contentId: item.id, versionId: version.id, renderId };
    });

    // ── 8. Post-render hooks (outside transaction, same as content.render handler) ──
    // afterRenderFiledSafe enqueues the FB-version job for long videos; never propagates.
    await afterRenderFiledSafe(db, renderId, { settings, log });

    // Enqueue QC (same idempotency key pattern as content.render handler).
    enqueue(db, { type: 'content.qc', payload: { contentId: filedContentId }, idempotencyKey: `qc:${renderId}`, maxAttempts: 2 });
    log(`reels.render: filed render ${renderId} on ${filedContentId}, QC enqueued`);
    return filed;
  } catch (err) {
    // Clean up staging dir if the transaction never moved it into place.
    try { if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true }); } catch { /* best effort */ }
    throw err;
  }
  } finally {
    // T1a/T1b/T1c: Always clean the snapshot directory after the job completes.
    // This runs on success, failure, and abort — preventing disk leaks from abandoned snapshots.
    // snapIsNew is false when _snapshotProject is a passthrough returning resolvedProject itself;
    // in that case we must NOT delete the original project directory.
    if (snapIsNew) {
      try { fs.rmSync(snapDir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
    }
  }
}
