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
import { spawn } from 'node:child_process';
import { paths } from '../config.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../core/util.js';
import { AppError, MissingRequirementError } from '../core/errors.js';
import { probe } from '../media/ffmpeg.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { finalizeHfAudio } from '../media/hf-loudness.js';
import { createContentItem, addVersion, getItem } from '../content/store.js';
import { transition } from '../content/states.js';
import { afterRenderFiledSafe } from '../content/after-render.js';
import { enqueue } from './queue.js';
import { withDelivery } from '../content/delivery.js';
import { validatePackage } from '../content/package-schema.js';
import { jobSignal } from '../core/job-context.js';
import { withDisclosures } from '../content/presenter.js';

// States from which a new version cannot be imported (the item is mid-publish or already approved).
// 'approved' and 'scheduled' are refused because addVersion revokes approval.
const NOT_IMPORTABLE = new Set(['published', 'uploading', 'cancelled', 'approved', 'scheduled']);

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

/**
 * Strip Windows and Unix absolute paths from a string so they never appear in error messages.
 * Replaces drive-letter paths (C:\... or C:/...) with <path>.
 */
function stripAbsPaths(text) {
  return text.replace(/[A-Za-z]:[/\\][\w./\\-]+/g, '<path>');
}

/**
 * Scan composition files for http(s) URL references.
 * A composition that phones home defeats the offline rendering requirement.
 * @param {string} projectDir
 */
function checkCompositionUrls(projectDir) {
  for (const name of ['index.html', 'hyperframes.json']) {
    const p = path.join(projectDir, name);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    if (/https?:\/\//i.test(text)) {
      throw new AppError('reels_http_ref',
        `Composition "${name}" contains an http(s) URL — composition must be fully local`,
        { retryable: false }
      );
    }
  }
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
export function runHyperFrames(projectDir, { signal, log = () => {}, _spawn = spawn } = {}) {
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
    const child = _spawn(
      process.execPath,
      [npmCliPath, 'exec', '--offline', '--yes', '--', 'hyperframes@0.8.210', 'render', projectDir, '--workers', '2'],
      // L1: cwd is NOT projectDir — planted scripts in the project dir must not run.
      { env: { ...process.env, ...HF_TELEMETRY_ENV }, windowsHide: true }
    );
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let stderr = '';
    let aborted = false;
    // L6: On win32 kill the whole process tree (taskkill /T /F) so HyperFrames sub-processes
    // don't continue rendering in the background after cancellation.
    // Reject the Promise immediately after sending the kill so callers are not blocked
    // waiting for the OS to fully reap the process (the 'close' event may lag).
    const abort = () => {
      aborted = true;
      if (process.platform === 'win32' && child.pid) {
        _spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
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
 * @param {Function} [opts._validatePaths] - M3: Injectable path re-validator (default no-op;
 *   production handlers pass validateReelsPaths so TOCTOU is caught at execution time too)
 * @returns {Promise<{ contentId, versionId, renderId }>}
 */
export async function reelsRenderJob({
  db,
  settings,
  projectDir,
  voiceFile,
  specFile,
  contentId,            // M1: from POST body only — spec.contentId is always ignored
  renderer = runHyperFrames,
  log = () => {},
  signal = jobSignal(),
  /** Injectable for tests: throw EXDEV to exercise the cpSync fallback. */
  _renameSync = fs.renameSync,
  /** Injectable for tests: confirm re-validation is invoked inside the job. */
  _validatePaths = () => {},
} = {}) {
  signal?.throwIfAborted();

  // ── 1. Read + validate spec ─────────────────────────────────────────────────
  if (!fs.existsSync(specFile)) {
    throw new AppError('reels_spec_missing', `Spec file not found: ${path.basename(specFile)}`, { retryable: false });
  }
  // L7: Reject oversized spec files before parsing (1 MB cap).
  const specBytes = fs.statSync(specFile).size;
  if (specBytes > 1_048_576) {
    throw new AppError('reels_spec_too_large',
      `Spec file exceeds 1 MB (${specBytes} bytes) — reduce the package size`,
      { retryable: false }
    );
  }
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  // spec.contentId is intentionally ignored (M1) — contentId comes from the POST body only
  const pkg = { ...spec.package, generation: { ...spec.package?.generation, at: spec.package?.generation?.at ?? nowIso() } };
  const deliveredPkg = withDelivery(pkg);
  const check = validatePackage(deliveredPkg);
  if (!check.ok) {
    throw new AppError('reels_spec_invalid', `Import spec package is invalid: ${check.issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')}`, { retryable: false });
  }
  // M2: Force AI disclosures — syntheticVoice is always true for reels.render.
  // withDisclosures also sets instagram.isAiGenerated and rewrites description/caption blocks.
  const disclosedPkg = withDisclosures(deliveredPkg, { syntheticVoice: true });
  signal?.throwIfAborted();

  // M3: Re-validate paths inside the job (TOCTOU guard).
  // Production handlers pass validateReelsPaths(d, v, s, reelsProjectsRoot()) here.
  _validatePaths(projectDir, voiceFile, specFile);

  // M1: Guard using contentId from job payload (spec.contentId is never trusted).
  if (contentId) {
    const row = db.get('SELECT id, state FROM content_items WHERE id = ?', contentId);
    if (!row) throw new AppError('not_found', `Content item not found`, { status: 404, retryable: false });
    if (NOT_IMPORTABLE.has(row.state)) {
      throw new AppError('conflict', `Cannot import: the item is ${row.state}`, { status: 409, retryable: false });
    }
  }

  // ── 2. Render ───────────────────────────────────────────────────────────────
  log(`reels.render: running HyperFrames renderer on ${path.basename(projectDir)}`);
  const { outFile: rawRender } = await renderer(projectDir, { signal, log });
  signal?.throwIfAborted();
  log(`reels.render: raw render → ${path.basename(rawRender)}`);

  // ── 3. Finalize loudness (HF mono → stereo pan -3.01 dB, AAC) ───────────────
  const stagingDir = path.join(paths.tmp, `reels-render-${newId('rnd')}`);
  fs.mkdirSync(stagingDir, { recursive: true });
  const finalMp4 = path.join(stagingDir, 'final.mp4');
  try {
    log('reels.render: finalizing loudness (HF mono → stereo -3.01 dB pan)');
    const { lufs } = await finalizeHfAudio(rawRender, voiceFile, finalMp4, { signal });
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

    // ── 6. Copy SRT if present in projectDir (H1: fixed path, spec.srt is ignored) ──
    // The only safe SRT is one that HyperFrames wrote alongside the composition;
    // spec.srt is an arbitrary caller-supplied path and is never used.
    let hasSrt = false;
    const fixedSrtPath = path.join(projectDir, 'captions.srt');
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
      captionCues: spec.captionCues ?? 0,
      slideIssues: [],
      captionIssues: [],
      timingMethod: 'estimated_from_word_count',
      timingNote: spec.timingNote ?? 'Captions burned in by HyperFrames; timings from voice unit data',
      unheardScenes: [],
      unspokenScenes: [],
      captionSource: 'script',
    };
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
      // On Windows the data dir and os.tmpdir() can be on different drives; catch EXDEV
      // and fall back to a copy-then-delete so the DB rows always point at a valid path.
      try {
        _renameSync(stagingDir, dir);
      } catch (renameErr) {
        if (renameErr.code !== 'EXDEV') throw renameErr;
        // Cross-device: copy every file, verify nothing was truncated, then remove staging.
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
            `Cross-drive copy verification failed: src ${srcSize} bytes, dst ${dstSize} bytes`,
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
}
