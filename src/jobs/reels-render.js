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

// States from which a new version cannot be imported (the item is mid-publish).
const NOT_IMPORTABLE = new Set(['published', 'uploading', 'cancelled']);

// HyperFrames render output is always written to <projectDir>/out/render.mp4.
const HF_OUT_SUBPATH = path.join('out', 'render.mp4');

// Telemetry off: standard DO_NOT_TRACK + HF-specific flag (confirmed in proj/AGENTS.md notes).
const HF_TELEMETRY_ENV = { DO_NOT_TRACK: '1', HYPERFRAMES_NO_TELEMETRY: '1' };

/**
 * Returns true when the npm exec stderr/message indicates the package is not in the local
 * cache (ENOTCACHED) or could not be found (E404 in --offline mode).
 * @param {string} text  - combined stderr + any error message
 */
function isRendererMissing(text) {
  // npm exec --offline exits with ENOTCACHED when the package is absent from the local cache.
  // Some npm versions also emit E404 for a missing package (which in --offline mode means the
  // same thing: not cached).  We only ever reach this function when --offline was passed, so
  // any E404 or ENOTCACHED for a registry fetch is a "not installed" signal.
  return /ENOTCACHED|code ENOTCACHED/.test(text)
    || /\bE404\b|404 Not Found/i.test(text);
}

/**
 * Production HyperFrames renderer.
 * Runs `npm exec --offline --yes -- hyperframes@0.8.210 render <projectDir> --workers 2`
 * without shell:true. `--offline` prevents any network fetch; if the package is not in the
 * local npm cache the job fails immediately with AppError('renderer_missing') so the
 * creator can install the package manually before retrying.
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
    // Never shell:true; structured args only.
    // --offline: no network — fails fast with ENOTCACHED if not in local cache.
    // --yes:     skip interactive install prompt (redundant with --offline, but defensive).
    // --:        separator so npm exec does not parse HF flags as its own.
    const child = _spawn(
      'npm',
      ['exec', '--offline', '--yes', '--', 'hyperframes@0.8.210', 'render', projectDir, '--workers', '2'],
      { env: { ...process.env, ...HF_TELEMETRY_ENV }, windowsHide: true }
    );
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let stderr = '';
    let aborted = false;
    const abort = () => { aborted = true; child.kill('SIGKILL'); };
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (d) => log(d.trim()));
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-20000); });
    child.on('error', (e) => {
      signal?.removeEventListener('abort', abort);
      if (child.pid) { stderr = `${stderr}\n${e.message}`.slice(-20000); return; }
      // npm/npx binary not on PATH.
      reject(new MissingRequirementError(
        `Could not start npm exec for HyperFrames: ${e.message}`,
        'Make sure Node.js / npm is on PATH, then run `npm exec -- hyperframes@0.8.210 --version` once to cache the package.'
      ));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (aborted) { reject(signal.reason); return; }
      if (code !== 0) {
        // Package not in the local npm cache (--offline mode prevents download).
        if (isRendererMissing(stderr)) {
          reject(new AppError('renderer_missing',
            `hyperframes@0.8.210 is not in the local npm cache. Run once on the laptop: npm install --global hyperframes@0.8.210`,
            { retryable: false, hint: 'Run `npm install --global hyperframes@0.8.210` on the laptop to cache the package, then retry the job.' }
          ));
          return;
        }
        reject(new AppError('hf_render_failed', `hyperframes@0.8.210 exited ${code}: ${stderr.slice(-600)}`, { retryable: false }));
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
 * @param {Function} [opts.renderer]  - Renderer fn: async (projectDir, opts) => { outFile }; default = runHyperFrames
 * @param {Function} [opts.log]       - Job log fn (message, data?, level?)
 * @param {AbortSignal} [opts.signal] - Cancellation signal (from the job worker)
 * @returns {Promise<{ contentId, versionId, renderId }>}
 */
export async function reelsRenderJob({
  db,
  settings,
  projectDir,
  voiceFile,
  specFile,
  renderer = runHyperFrames,
  log = () => {},
  signal = jobSignal(),
  /** Injectable for tests: throw EXDEV to exercise the cpSync fallback. */
  _renameSync = fs.renameSync,
} = {}) {
  signal?.throwIfAborted();

  // ── 1. Read + validate spec ─────────────────────────────────────────────────
  if (!fs.existsSync(specFile)) {
    throw new AppError('reels_spec_missing', `Spec file not found: ${specFile}`, { retryable: false });
  }
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  const pkg = { ...spec.package, generation: { ...spec.package?.generation, at: spec.package?.generation?.at ?? nowIso() } };
  const check = validatePackage(withDelivery(pkg));
  if (!check.ok) {
    throw new AppError('reels_spec_invalid', `Import spec package is invalid: ${check.issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ')}`, { retryable: false });
  }
  signal?.throwIfAborted();

  // Guard: if a contentId is given, the item must be importable.
  if (spec.contentId) {
    const row = db.get('SELECT id, state FROM content_items WHERE id = ?', spec.contentId);
    if (!row) throw new AppError('not_found', `Content item ${spec.contentId} not found`, { status: 404, retryable: false });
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

    // ── 6. Copy SRT if provided ───────────────────────────────────────────────────
    let hasSrt = false;
    if (spec.srt && fs.existsSync(spec.srt)) {
      fs.copyFileSync(spec.srt, path.join(stagingDir, 'captions.srt'));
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

    let contentId;
    let versionId;
    const filed = db.tx(() => {
      const item = spec.contentId
        ? getItem(db, spec.contentId)
        : createContentItem(db, {
          title: pkg.topic.title,
          series: pkg.topic.series,
          pillar: pkg.topic.pillar,
          language: spec.language ?? pkg.language ?? 'hinglish',
          platforms: settings.publishing.platforms,
          state: 'idea',
        });
      contentId = item.id;

      // Guard again inside the transaction (state may have changed since the pre-check).
      if (NOT_IMPORTABLE.has(item.state)) {
        throw new AppError('conflict', `Cannot import: the item is now ${item.state}`, { status: 409 });
      }

      // addVersion validates the package and transitions to 'scripted'.
      const version = addVersion(db, item.id, pkg, {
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
    enqueue(db, { type: 'content.qc', payload: { contentId }, idempotencyKey: `qc:${renderId}`, maxAttempts: 2 });
    log(`reels.render: filed render ${renderId} on ${contentId}, QC enqueued`);
    return filed;
  } catch (err) {
    // Clean up staging dir if the transaction never moved it into place.
    try { if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true }); } catch { /* best effort */ }
    throw err;
  }
}
