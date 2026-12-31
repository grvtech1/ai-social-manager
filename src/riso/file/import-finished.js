// Port of tools/app/import-finished.mjs into the app as a reusable module.
// All or nothing: prepare files first, then ONE transaction. A failure after
// preparation leaves no rows and no stray files.
// A second save with the same inputs returns the same IDs (fingerprint idempotency).
// Refuses items in NOT_IMPORTABLE states.
//
// Usage:
//   import { runImport } from './import-finished.js';
//   const result = await runImport(spec, { db, paths, appModules, mode: 'dry' | 'save', log });
//
// The riso.file job calls this with mode 'dry' or 'save'.
// Tests inject appModules to avoid loading the whole app.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runAllGuards } from './guards.js';
import { filmIsHere } from '../../media/film-gone.js';

// States from which a new version cannot bring the item back to review.
// Must match src/content/reels-render.js NOT_IMPORTABLE and import-finished.mjs.
export const NOT_IMPORTABLE = new Set(['published', 'uploading', 'cancelled']);

/** Human-readable refusal for a not-importable state. */
export function refusalMessage(state) {
  return `the item is ${state}: a new version cannot bring it back to review. Make a new item instead (leave out contentId).`;
}

/**
 * Run a dry-run or save import of a finished video.
 *
 * @param {object}  spec          - The import spec (same shape as import_spec.json)
 * @param {object}  opts
 * @param {object}  opts.db       - App database (from openDatabase)
 * @param {object}  opts.paths    - App paths (from src/config.js)
 * @param {object}  opts.appMods  - Injected app module functions (see below)
 * @param {'dry'|'save'} opts.mode
 * @param {Function} opts.log     - Log function (default: no-op)
 * @returns {Promise<object>}     - { contentId, versionId, renderId, replayed?, dryRun? }
 */
export async function runImport(spec, { db, paths, appMods, mode = 'dry', log = () => {} }) {
  const {
    getSettings,
    createContentItem,
    addVersion,
    getItem,
    validatePackage,
    withDelivery,
    transition,
    probe,
    toSrt,
    toVtt,
    canonicalJson,
    newId,
    nowIso,
    sha256,
    sha256File,
    runQc,
    afterRenderFiledSafe,
    createBackup,
    validateImportTimeline,
  } = appMods;

  // 1. Validate the package
  const pkg = {
    ...spec.package,
    generation: { ...spec.package.generation, at: spec.package.generation?.at ?? nowIso() },
  };
  const check = validatePackage(withDelivery(pkg));
  if (!check.ok) {
    throw new Error(`package invalid:\n${check.issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
  }
  log(`package ok: "${pkg.topic.title}", ${pkg.scenes.length} scenes, ${pkg.claims.length} claims`);

  // 2. The video — must exist
  if (!fs.existsSync(spec.video)) throw new Error(`no video at ${spec.video}`);
  const sourceVideoSha = await sha256File(spec.video);
  const probed = await probe(spec.video);
  const v = probed.streams.find((s) => s.codec_type === 'video') ?? {};
  const a = probed.streams.find((s) => s.codec_type === 'audio') ?? {};
  const seconds = Number(probed.format?.duration);
  if (!(Number.isFinite(seconds) && seconds > 0)) throw new Error('could not measure video duration');
  const fmtOk = [
    v.codec_name === 'h264', v.width === 1080, v.height === 1920,
    v.pix_fmt === 'yuv420p', v.r_frame_rate === '30/1',
    a.codec_name === 'aac', Number(a.sample_rate) === 48000,
  ];
  if (fmtOk.includes(false)) {
    throw new Error(
      `video format ${v.codec_name} ${v.width}x${v.height} ${v.pix_fmt} ${v.r_frame_rate} / ` +
      `${a.codec_name} ${a.sample_rate}: need H.264 1080x1920 yuv420p 30 fps, AAC 48 kHz`,
    );
  }
  log(`video ok: ${seconds.toFixed(2)} s`);

  // Page screenshots exist
  for (const p of spec.pages ?? []) {
    if (p.assetId && !spec.contentId) throw new Error('reusing a page screenshot requires contentId');
    if (!p.assetId && !fs.existsSync(p.file)) throw new Error(`no page screenshot at ${p.file}`);
  }

  // 2a. Validate edit timeline
  let timeline;
  try {
    timeline = validateImportTimeline(spec.timeline, {
      videoSha: sourceVideoSha,
      videoDuration: Number(v.duration ?? seconds),
      pkg,
    });
  } catch (err) {
    throw new Error(err.message);
  }
  if (timeline?.receipt) log(`timing receipt ok: render ${timeline.receipt.renderId}`);
  const cues = timeline?.captions.map(({ start, end, words }) => ({
    start, end, text: words.map((w) => w.text).join(' '),
  }));

  // 2b. Pre-import guards
  const { checks, failures } = runAllGuards(spec.video, probed, spec, seconds);
  for (const { name, result } of checks) {
    if (result.ok === 'warn') log(`[guard:warn] ${name}: ${result.detail}`);
    else if (!result.ok) log(`[guard:fail] ${name}: ${result.detail}`);
    else log(`[guard:ok]   ${name}: ${result.detail}`);
  }
  // 2c. Check contentId exists and is importable (dry run uses read-only db)
  if (spec.contentId) {
    const row = db.get('SELECT id, title, state FROM content_items WHERE id = ?', spec.contentId);
    if (!row) throw new Error(`no content item ${spec.contentId}`);
    if (NOT_IMPORTABLE.has(row.state)) throw new Error(refusalMessage(row.state));
    log(`new version of ${row.id} ("${row.title}", now ${row.state})`);
  }

  // Dry mode: always return the full guard list — never throw on guard failures so the UI
  // can show exactly which checks passed and which failed (item 8).
  if (mode === 'dry') {
    if (failures.length > 0) {
      log(`dry run: ${failures.length} guard(s) failed`);
    } else {
      log('dry run complete: no data written');
    }
    return { dryRun: true, guards: checks.map(({ name, result }) => ({ name, ...result })) };
  }

  // Save mode: guard failures refuse the save.
  if (failures.length > 0) {
    throw new Error(`pre-import guard(s) failed:\n  ${failures.join('\n  ')}`);
  }

  // --- SAVE MODE ---

  // 3a. Disk guard: need video×2 + 100 MB free
  {
    const videoBytes = fs.statSync(spec.video).size;
    const needed = videoBytes * 2 + 100 * 1024 * 1024;
    let freeBytes = Infinity;
    try {
      const stat = fs.statfsSync(path.resolve(paths.tmp ?? paths.data ?? 'C:/'));
      freeBytes = stat.bsize * stat.bfree;
    } catch { /* statfsSync not available on Node < 19 — allow */ }
    if (freeBytes < needed) {
      const gb = (n) => (n / 1_073_741_824).toFixed(2);
      throw new Error(
        `not enough disk to file: need ${gb(needed)} GB (video×2 + 100 MB), only ${gb(freeBytes)} GB free`,
      );
    }
  }

  // Note: DB snapshot is now taken by the caller (riso-file-job.js) before runImport is called,
  // so that a backup failure can refuse the save. No duplicate snapshot here.

  // 4. Prepare files in a staging folder, then one transaction.
  const { ensureDataDirs } = appMods;
  ensureDataDirs?.();
  const renderId = newId('rnd');
  const staging = path.join(paths.tmp, `import-${renderId}`);
  const newPageFiles = [];
  let filedDir = null;

  function cleanPreparedFiles() {
    for (const f of [filedDir, staging, ...newPageFiles]) {
      if (f) {
        try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* best effort */ }
      }
    }
  }

  // Build fingerprint for idempotency
  const { at: _at, ...generation } = pkg.generation;
  const srtSha = spec.srt ? await sha256File(spec.srt) : null;
  const sourcePageHashes = new Map();
  const pageInputs = [];
  for (const p of spec.pages ?? []) {
    if (p.assetId) {
      pageInputs.push({ assetId: p.assetId });
    } else {
      const sha256val = await sha256File(p.file);
      sourcePageHashes.set(p, sha256val);
      pageInputs.push({ sha256: sha256val, url: p.url, publisher: p.publisher, capturedAt: p.capturedAt });
    }
  }
  const fingerprint = sha256(canonicalJson({
    finishedImportVersion: 1, target: spec.contentId ?? null, videoSha: sourceVideoSha,
    package: withDelivery({ ...pkg, generation }), timeline, srt: srtSha,
    coverAt: spec.coverAt ?? 1, assets: spec.assets ?? [], pages: pageInputs,
    ttsProvider: spec.ttsProvider, captionCues: spec.captionCues, timingNote: spec.timingNote,
    costUsd: Number(spec.costUsd ?? 0),
  }));

  const findSaved = () => {
    // A film he deleted from this computer (src/ops/films.js) is no answer: the same video is then filed again.
    const saved = db.all(
      "SELECT id, content_id, version_id, video_path FROM renders WHERE fingerprint = ? AND status = 'succeeded'",
      fingerprint,
    ).find((r) => filmIsHere(r.video_path));
    return saved ? { contentId: saved.content_id, versionId: saved.version_id, renderId: saved.id, replayed: true } : null;
  };

  async function fileImport() {
    fs.mkdirSync(staging, { recursive: true });
    const stagedVideo = path.join(staging, 'final.mp4');
    fs.copyFileSync(spec.video, stagedVideo);
    const videoSha = await sha256File(stagedVideo);
    if (videoSha !== sourceVideoSha) throw new Error('video changed during import; run preflight again');

    // Cover frame
    const cv = spawnSync(
      'ffmpeg',
      ['-v', 'error', '-y', '-ss', String(spec.coverAt ?? 1), '-i', stagedVideo, '-frames:v', '1', path.join(staging, 'cover.png')],
      { encoding: 'utf8' },
    );
    if (cv.status !== 0 || !fs.existsSync(path.join(staging, 'cover.png'))) {
      throw new Error(`cover frame: ${(cv.stderr || 'no frame written').trim().slice(0, 300)}`);
    }

    // Captions
    if (spec.srt) {
      const srt = path.join(staging, 'captions.srt');
      fs.copyFileSync(spec.srt, srt);
      if (await sha256File(srt) !== srtSha) throw new Error('captions changed during import');
    } else if (cues) {
      fs.writeFileSync(path.join(staging, 'captions.srt'), toSrt(cues), 'utf8');
    }
    if (cues) {
      const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
      const vttCues = cues.map((cue) => ({ ...cue, text: cue.text.replace(/[&<>]/g, (c) => entities[c]) }));
      fs.writeFileSync(path.join(staging, 'captions.vtt'), toVtt(vttCues), 'utf8');
    }

    // New page screenshots
    const newPages = [];
    for (const p of (spec.pages ?? []).filter((x) => !x.assetId)) {
      const id = newId('ast');
      const dir = path.join(paths.uploads, 'pages');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${id}.png`);
      fs.copyFileSync(p.file, file);
      newPageFiles.push(file);
      const sha256val = await sha256File(file);
      if (sha256val !== sourcePageHashes.get(p)) throw new Error('page screenshot changed during import');
      newPages.push({
        p, id, file, sha256val,
        name: `${p.publisher} (screenshot, ${p.capturedAt}).png`.slice(0, 120),
      });
    }

    // Single IMMEDIATE transaction
    const settings = getSettings(db);
    return db.tx(() => {
      const saved = findSaved();
      if (saved) return saved;
      spec.assertTarget?.();

      if (spec.contentId) {
        const now = db.get('SELECT state FROM content_items WHERE id = ?', spec.contentId);
        if (!now) throw new Error(`no content item ${spec.contentId}`);
        if (NOT_IMPORTABLE.has(now.state)) throw new Error(refusalMessage(now.state));
      }

      const item = spec.contentId
        ? getItem(db, spec.contentId)
        : createContentItem(db, {
            title: pkg.topic.title,
            series: pkg.topic.series,
            pillar: pkg.topic.pillar,
            language: pkg.language,
            platforms: settings.publishing.platforms,
            state: 'idea',
          });
      const version = addVersion(db, item.id, pkg, { createdBy: 'import', note: spec.note, actor: 'claude-code' });

      // Page assets
      const pageAssets = [];
      for (const p of spec.pages ?? []) {
        if (p.assetId) {
          const row = db.get(
            "SELECT original_name, privacy_checked FROM assets WHERE id = ? AND kind = 'page_still' AND content_id = ?",
            p.assetId, spec.contentId,
          );
          if (!row) throw new Error(`asset ${p.assetId} is not a page screenshot of ${spec.contentId}`);
          pageAssets.push({ kind: 'page_still', name: row.original_name, assetId: p.assetId, usage_rights: 'quoted', privacy_checked: Boolean(row.privacy_checked) });
          continue;
        }
        const np = newPages.find((x) => x.p === p);
        const RIGHTS_NOTE = 'Screenshot of a public web page, shown briefly as a cited source (news reporting and commentary). The source is named on screen and linked in the description.';
        db.run(
          `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
           VALUES (?, 'page_still', ?, ?, ?, 'web_capture', '', ?, 'quoted', ?, '["youtube","instagram","facebook"]', 0, 0, 0, ?, ?, ?)`,
          np.id, np.file, np.name, np.sha256val, `${p.publisher} — ${p.url}`.slice(0, 200), RIGHTS_NOTE, item.id, nowIso(),
          JSON.stringify({ finalUrl: p.url, capturedAt: p.capturedAt, importedFrom: p.file }),
        );
        pageAssets.push({ kind: 'page_still', name: np.name, assetId: np.id, usage_rights: 'quoted', privacy_checked: false });
      }

      // Move staging dir into place inside the transaction
      const dir = path.join(paths.media, item.id, renderId);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.renameSync(staging, dir);
      filedDir = dir;

      const assets = [...(spec.assets ?? []), ...pageAssets];
      const timings = {
        imported: { from: spec.video, sha256: videoSha, at: nowIso(), by: 'claude-code', how: spec.how },
        scenes: timeline?.scenes ?? [], captionCues: cues?.length ?? spec.captionCues ?? 0,
        slideIssues: [], captionIssues: [],
        timingMethod: timeline ? 'external_edit_timeline' : 'estimated_from_word_count',
        timingNote: spec.timingNote, unheardScenes: [], unspokenScenes: [], captionSource: 'script',
        ...(timeline && {
          importTimeline: { schemaVersion: timeline.schemaVersion, fps: timeline.fps, durationS: timeline.durationS, captions: timeline.captions },
          transcriptProvenance: { heard: false, method: 'external edit timeline', source: 'external edit' },
        }),
        ...(timeline?.receipt && { timingReceipt: timeline.receipt }),
      };
      const at = nowIso();
      db.run(
        `INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, video_path, video_sha256, cover_path, srt_path, vtt_path, ass_path, duration_s, probe_json, timings_json, tts_provider, assets_json, cost_usd, created_at, finished_at)
         VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        renderId, item.id, version.id, fingerprint, dir, path.join(dir, 'final.mp4'), videoSha,
        path.join(dir, 'cover.png'),
        spec.srt || cues ? path.join(dir, 'captions.srt') : null,
        cues ? path.join(dir, 'captions.vtt') : null,
        seconds, JSON.stringify(probed), JSON.stringify(timings),
        spec.ttsProvider, JSON.stringify(assets), Number(spec.costUsd ?? 0), at, at,
      );
      transition(db, item.id, 'rendered', { reason: 'Finished video imported (riso.file)', actor: 'claude-code' });
      db.audit('claude-code', 'content.import_finished', item.id, { renderId, video: videoSha, from: spec.video });
      return { contentId: item.id, versionId: version.id, renderId, replayed: false };
    });
  }

  let filed;
  try {
    filed = findSaved() ?? await fileImport();
  } catch (err) {
    cleanPreparedFiles();
    throw new Error(`nothing was filed: ${err.message}`);
  }

  const isCurrent = () =>
    db.get('SELECT current_version_id FROM content_items WHERE id = ?', filed.contentId)
      ?.current_version_id === filed.versionId;

  if (filed.replayed) {
    cleanPreparedFiles();
    log('already filed: returning original IDs');
    return filed;
  }

  // Post-filing: QC
  try {
    const settings = getSettings(db);
    if (afterRenderFiledSafe) await afterRenderFiledSafe(db, filed.renderId, { settings, log });
    if (!isCurrent()) {
      log('superseded by a newer version; QC skipped');
      return { ...filed, qc: 'superseded' };
    }
    const qc = await runQc({ db, settings, contentId: filed.contentId, recheck: false, log });
    return { ...filed, qc: qc.stale ? 'superseded' : qc.result, counts: qc.counts };
  } catch (err) {
    log(`[warn] QC could not finish (${err.message}); open the video to run it again`);
    return { ...filed, qc: 'failed' };
  }
}
