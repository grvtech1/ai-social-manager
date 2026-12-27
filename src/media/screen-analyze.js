// Screen tutorial analysis: OCR-based privacy scan, activity detection, optional stabilisation,
// and a clean encode that blurs private details. All heavy work runs on this PC only.
//
// Guardrails enforced here:
//   - Raw OCR text is NEVER written to the database, logs or job payloads.
//   - The always-blur words are NEVER written anywhere outside RAM.
//   - The opts hash captures what the words affect without storing the words.
//   - The original file is NEVER modified; derivatives use a new name.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { paths } from '../config.js';
import { parseJson, sha256File, nowIso } from '../core/util.js';
import { MissingRequirementError } from '../core/errors.js';
import { enqueue } from '../jobs/queue.js';
import { STEP } from './screen-frames.js';

export const SCREEN_ANALYSIS_VERSION = 1;

// Lazy real-module loaders — only called when a dep is not provided by the caller.
const real = {
  probe: () => import('./ffmpeg.js').then((m) => m.probe),
  cameraScore: () => import('./screen-stabilize.js').then((m) => m.cameraScore),
  stabilizeFile: () => import('./screen-stabilize.js').then((m) => m.stabilizeFile),
  activityOf: () => import('./screen-activity.js').then((m) => m.activityOf),
  activitySegments: () => import('./screen-activity.js').then((m) => m.activitySegments),
  ocrAvailable: () => import('./screen-ocr.js').then((m) => m.ocrAvailable),
  ocrFrames: () => import('./screen-ocr.js').then((m) => m.ocrFrames),
  scanPages: () => import('./screen-frames.js').then((m) => m.scanPages),
  privacyTracks: () => import('./screen-privacy.js').then((m) => m.privacyTracks),
  blurWindows: () => import('./screen-privacy.js').then((m) => m.blurWindows),
  blurGraph: () => import('./screen-privacy.js').then((m) => m.blurGraph),
  ffmpeg: () => import('./ffmpeg.js').then((m) => m.ffmpeg),
};

/** Resolve a dep: use the injected version if provided, otherwise load the real module. */
async function dep(deps, name) {
  if (deps[name] !== undefined) return deps[name];
  return real[name]();
}

// ---- opts hash (captures privacy settings, never the words themselves) -----

/**
 * A stable sha256 of the settings fields that affect the analysis output.
 * alwaysBlur words are sorted and lower-cased before hashing so word order does not force a
 * re-scan. The words themselves are never stored or logged outside this function's stack.
 */
export function optsHash(settings) {
  const st = settings.production?.screenTutorial ?? {};
  const sorted = [...(st.alwaysBlur ?? [])].map((w) => w.trim().toLowerCase()).sort();
  const payload = JSON.stringify({
    privacyBlur: Boolean(st.privacyBlur),
    alwaysBlur: sorted,
    stabilize: st.stabilize ?? 'auto',
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

// ---- validity check --------------------------------------------------------

/**
 * Return the stored meta.screen when it is valid for the current asset sha256, version and
 * settings opts hash, and when any clean file it references actually exists (or was shipped
 * to the cloud), and the copy is drawn as he last chose. Return null otherwise so the caller re-analyses.
 */
export function screenMeta(asset, settings) {
  const meta = parseJson(asset.meta_json, {});
  const sc = meta.screen;
  if (!sc) return null;
  if (sc.v !== SCREEN_ANALYSIS_VERSION) return null;
  if (sc.sha !== asset.sha256) return null;
  if (sc.opts !== optsHash(settings)) return null;
  // Clean file: null is fine; shipped means the cloud has it; otherwise the file must exist.
  if (sc.clean && !sc.clean.shipped) {
    if (!sc.clean.file || !fs.existsSync(sc.clean.file)) return null;
  }
  // A choice that was never drawn (the redraw failed, was cancelled or still waits), or a copy that was never written.
  if (!isDrawn(sc) || (!sc.packed && !sc.clean && sc.privacy?.blurs?.length)) return null;
  return sc;
}

/**
 * Whether the drawn copy (the items' `keep`) is what he chose (`keep`). A cloud bundle carries no choices: its copy was
 * checked here before it was packed.
 */
export const isDrawn = (sc) => Boolean(sc.packed) || (sc.privacy?.items ?? []).every((it) => Boolean(it.keep) === isKept(sc.keep ?? [], it));

/** The copy leaves visible something he wants hidden. */
const showsTooMuch = (sc) => !sc.packed && (sc.privacy?.items ?? []).some((it) => it.keep && !isKept(sc.keep ?? [], it));

const notReady = (asset) => new MissingRequirementError(
  `The hidden copy of "${asset.original_name ?? asset.id}" is not ready, so the video is not made with this recording.`,
  'Open the recording in Your files, press Look again, then make the video.',
);

// ---- source path -----------------------------------------------------------

/**
 * The file path the render uses: the clean (blurred/stabilised) copy, otherwise the original. When clean.shipped is
 * true the cloud already has the blurred file at asset.path.
 * A scan made with other settings (a new always-blur word) still has its clean copy played until the new scan is in:
 * the last blurred copy, never the unblurred original (security review, 24 Oct). Its record says it is out of date.
 * Throws when the record says something is hidden and there is no copy that hides it: neither the old copy nor the
 * original stands in.
 */
export function screenSourcePath(asset, settings) {
  const sc = screenMeta(asset, settings) ?? lastScan(asset);
  if (sc && showsTooMuch(sc)) throw notReady(asset);
  if (sc?.clean) {
    if (sc.clean.shipped) return asset.path;
    if (sc.clean.file && fs.existsSync(sc.clean.file)) return sc.clean.file;
  }
  // A record of this very file from an older version of the scan still says that something was hidden.
  const stored = sc ?? parseJson(asset.meta_json, {})?.screen;
  if (stored && stored.sha === asset.sha256 && (stored.clean?.blurred > 0 || stored.privacy?.blurs?.length)) throw notReady(asset);
  return asset.path;
}

/** The stored scan of this very file (version and sha match), whatever settings it was made with; or null. */
export function lastScan(asset) {
  const sc = parseJson(asset.meta_json, {})?.screen;
  return sc && sc.v === SCREEN_ANALYSIS_VERSION && sc.sha === asset.sha256 ? sc : null;
}

// ---- derivatives -----------------------------------------------------------

/** Delete the recording's copies (<assetId>.clean-*.mp4 and the steadied <assetId>.stab-*.mp4). The original is never touched. */
export function removeScreenDerivatives(asset) {
  const dir = path.dirname(asset.path);
  // Only ever inside the app's uploads (a stored path is not trusted on its own).
  if (path.relative(paths.uploads, dir) !== '') return;
  // The temp files of a scan cut short (a crash, a cancelled job) go too.
  for (const kind of ['clean', 'stab', 'tmp-clean', 'tmp-stab']) _removeCleanFiles(asset.id, dir, [], kind);
}

function _removeCleanFiles(assetId, dir, exclude = [], kind = 'clean') {
  const prefix = `${assetId}.${kind}-`;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(prefix) && name.endsWith('.mp4')) {
        const full = path.join(dir, name);
        if (!exclude.includes(full)) fs.rmSync(full, { force: true });
      }
    }
  } catch {
    // Directory gone or unreadable — nothing to do.
  }
}

// ---- idle seconds helper ---------------------------------------------------

/** His "Not private" choice covers this value only (kind + vk), never every value sharing its masked label. */
export const isKept = (keep, item) => Boolean(item.vk) && keep.some((k) => k.kind === item.kind && k.vk === item.vk);

/** Total seconds of idle/busy runs that are at least 1.2 s long. */
function idleSeconds(segments) {
  let total = 0;
  for (const [a, b, kind] of segments) {
    if ((kind === 'idle' || kind === 'busy') && (b - a) >= 1.2) total += b - a;
  }
  return Math.round(total * 100) / 100;
}

// ---- probe helpers ---------------------------------------------------------

function videoStream(info) {
  return info.streams?.find((s) => s.codec_type === 'video') ?? null;
}

function parseFps(rFrameRate) {
  const [num, den] = String(rFrameRate ?? '30/1').split('/').map(Number);
  return den ? num / den : num;
}

// ---- analysis steps --------------------------------------------------------

/**
 * Analyse a screen recording and persist meta.screen onto the asset row.
 * All deps default to the real modules; tests pass fakes so no real ffmpeg/OCR is needed.
 *
 * Options:
 *   force    — ignore any cached valid meta and re-analyse from scratch
 *   reblur   — re-run only steps 5–7 (blur + encode) using the stored items/keys; no OCR
 */
export async function analyzeScreenRecording({
  db, asset, settings, log, heartbeat, signal, deps = {}, force = false, reblur = false,
}) {
  const st = settings.production?.screenTutorial ?? {};
  const existingMeta = parseJson(asset.meta_json, {});
  const prior = existingMeta.screen ?? null;

  // reblur path: re-run only steps 5–7 (encode from stored items).
  if (reblur && prior) {
    const blurWindowsFn = await dep(deps, 'blurWindows');
    const blurGraphFn = await dep(deps, 'blurGraph');
    const ffmpegRun = await dep(deps, 'ffmpeg');
    return _reblur({ db, asset, settings, prior, blurWindowsFn, blurGraphFn, ffmpegRun, signal, heartbeat });
  }

  // Step 1: probe
  await heartbeat?.();
  const probeFn = await dep(deps, 'probe');
  const info = await probeFn(asset.path, { signal });
  const vs = videoStream(info);
  // A phone recording stored sideways plays turned (its rotation tag): FFmpeg turns every frame it decodes, so the
  // frames read and the boxes blurred are in the turned picture's size.
  const rotation = Math.abs(Number(vs?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? vs?.tags?.rotate ?? 0)) % 180;
  const [w, h] = rotation === 90 ? [vs?.height ?? 0, vs?.width ?? 0] : [vs?.width ?? 0, vs?.height ?? 0];
  const fps = parseFps(vs?.r_frame_rate);
  const duration = parseFloat(info.format?.duration ?? 0);

  // Step 2: camera score → stabilise if auto and camera footage
  await heartbeat?.();
  const cameraScoreFn = await dep(deps, 'cameraScore');
  let analysisPath = asset.path;
  let stabilized = false;
  const camResult = await cameraScoreFn(asset.path, { signal });
  let stab = null;
  if (st.stabilize === 'auto' && camResult.camera) {
    const stabilizeFileFn = await dep(deps, 'stabilizeFile');
    stab = await _keepSteadied(asset, (out) => stabilizeFileFn(asset.path, out, { signal, cwd: paths.tmp }));
    analysisPath = stab.file;
    stabilized = true;
  } else {
    _removeCleanFiles(asset.id, path.dirname(asset.path), [], 'stab');
  }

  // Step 3: activity
  await heartbeat?.();
  const activityOfFn = await dep(deps, 'activityOf');
  const activitySegmentsFn = await dep(deps, 'activitySegments');
  const actResult = await activityOfFn(analysisPath, { signal, dir: paths.tmp });
  const segs = activitySegmentsFn(actResult.samples, { duration });

  // Step 4: read the screen (Windows OCR on this PC) every STEP seconds, a frame only when it changed since the last
  // one read (screen-frames.js). With the blur switched off it is still read and listed (QC says what shows).
  await heartbeat?.();
  const ocrAvailableFn = await dep(deps, 'ocrAvailable');
  const hasOcr = await ocrAvailableFn();
  const OCR_CAP_S = 15 * 60; // 15-minute cap
  const ocrLimit = Math.min(duration, OCR_CAP_S);
  let ocrFrameCount = 0;
  let items = [];
  if (hasOcr && ocrLimit > 0) {
    const scanPagesFn = await dep(deps, 'scanPages');
    const ocrFramesFn = await dep(deps, 'ocrFrames');
    const { samples, read } = await scanPagesFn(analysisPath, { w, h, seconds: ocrLimit, dir: paths.tmp, ocr: ocrFramesFn, signal, heartbeat });
    ocrFrameCount = read;
    const privacyTracksFn = await dep(deps, 'privacyTracks');
    const phrases = (st.alwaysBlur ?? []).map((x) => x.trim()).filter(Boolean);
    // privacyTracks returns only masked labels — raw OCR text stays inside the function and is dropped.
    // Salted with this file's hash: an item's vk tells values apart in this recording only.
    items = privacyTracksFn(samples, { step: STEP, duration: ocrLimit, phrases, salt: asset.sha256 });
  }

  // A look that read nothing never takes away what an earlier look of this file hid.
  if (ocrFrameCount === 0 && prior?.sha === asset.sha256 && (prior.clean?.blurred > 0 || prior.privacy?.blurs?.length)) {
    throw new MissingRequirementError('The words on screen could not be read this time, so the hidden copy is kept as it was.', 'Press Look again. The last copy stays until then.');
  }

  const keep = prior?.keep ?? [];
  const privBlurOn = Boolean(st.privacyBlur);
  const blurWindowsFn = await dep(deps, 'blurWindows');
  const windows = privBlurOn && hasOcr ? blurWindowsFn(items, { w, h, keep }) : [];

  // Step 5–6: a clean copy when something is blurred or the footage was steadied (steadying does not depend on blur)
  await heartbeat?.();
  let cleanMeta = null;
  if (windows.length > 0 || stabilized) {
    const blurGraphFn = await dep(deps, 'blurGraph');
    const ffmpegRun = await dep(deps, 'ffmpeg');
    cleanMeta = await _writeClean({ asset, analysisPath, windows, size: { w, h }, stab, blurGraphFn, ffmpegRun, signal });
  }

  // Read nothing (no OCR here) is never "nothing found": QC then asks for his eyes.
  const privacyStatus = !hasOcr ? 'no_ocr' : !privBlurOn ? 'off' : duration > OCR_CAP_S ? 'partial' : 'ok';

  const screen = {
    v: SCREEN_ANALYSIS_VERSION,
    sha: asset.sha256,
    opts: optsHash(settings),
    at: nowIso(),
    video: { w, h, duration: Math.round(duration * 100) / 100, fps: Math.round(fps) },
    activity: segs,
    camera: { score: Math.round(camResult.score * 1000) / 1000, stabilized },
    privacy: {
      status: privacyStatus,
      frames: ocrFrameCount,
      // NEVER store raw OCR text. Only masked labels, bounding-box keys, and timing.
      items: items.map((it) => ({
        id: it.id,
        kind: it.kind,
        label: it.label,
        vk: it.vk,
        t0: it.t0,
        t1: it.t1,
        keep: isKept(keep, it),
        keys: it.keys ?? [],
      })),
      blurs: windows,
    },
    keep,
    // The steadied copy blurs (and reblurs) are drawn on: kept on this PC only (the cloud bundle drops this key).
    stab,
    clean: cleanMeta,
    // The laptop recorder's mouse data (saved at upload) outlives every scan: the zoom follows it.
    ...(prior?.cursor ? { cursor: prior.cursor } : {}),
  };

  // Step 7: merge into existing meta_json, preserving other keys (markers, cursor, etc.)
  // A choice he made while this scan ran is not written over: it is stored, and the copy is drawn once more with it.
  const chosen = keepNow(db, asset.id);
  const late = !sameChoices(chosen, keep);
  const written = late ? { ...screen, keep: chosen } : screen;
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...existingMeta, screen: written }), asset.id);
  _sweepCopies(asset, cleanMeta);
  if (!late) return written;
  return _reblur({ db, asset, settings, prior: written, blurWindowsFn: await dep(deps, 'blurWindows'), blurGraphFn: await dep(deps, 'blurGraph'), ffmpegRun: await dep(deps, 'ffmpeg'), signal, heartbeat });
}

/** The values he has marked "not private", as they stand now (he may choose while a copy is being drawn). */
const keepNow = (db, assetId) => parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', assetId)?.meta_json, {})?.screen?.keep ?? [];
const sameChoices = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- reblur (steps 5–7 only) -----------------------------------------------

async function _reblur({ db, asset, settings, prior, blurWindowsFn, blurGraphFn, ffmpegRun, signal, heartbeat }) {
  const st = settings.production?.screenTutorial ?? {};
  const items = prior.privacy?.items ?? [];
  const { w, h } = prior.video ?? {};
  // The boxes were found on the steadied copy when there is one: the blur is drawn on that same copy.
  const stab = prior.stab?.file && fs.existsSync(prior.stab.file) ? prior.stab : null;

  // He may choose several details one after the other, also while a copy is being drawn: it is drawn until what is
  // drawn is what he last chose. A "hide it again" that arrives late must never be lost. The record is written after
  // every copy, so it never names a file that is gone, also when a later copy fails.
  let screen;
  let drawn;
  do {
    await heartbeat?.();
    drawn = keepNow(db, asset.id);
    // Switched off since the look: what it was made to hide stays hidden until a new look says otherwise.
    const windows = st.privacyBlur || prior.privacy?.status !== 'off' ? blurWindowsFn(items, { w, h, keep: drawn }) : [];
    const cleanMeta = windows.length > 0 || stab
      ? await _writeClean({ asset, analysisPath: stab?.file ?? asset.path, windows, size: { w, h }, stab, blurGraphFn, ffmpegRun, signal })
      : null;
    const meta = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', asset.id)?.meta_json, {});
    // The settings hash stays the one the items were found with: a word added since is still searched for by the full
    // scan the next render runs (a reblur reads nothing new). `at` stays too: it names the look whose list numbers the
    // items, and a press says which list it was made on.
    screen = {
      ...prior,
      keep: meta.screen?.keep ?? [],
      privacy: {
        ...prior.privacy,
        blurs: windows,
        items: items.map((it) => ({ ...it, keep: isKept(drawn, it) })),
      },
      clean: cleanMeta,
    };
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, screen }), asset.id);
    _sweepCopies(asset, cleanMeta);
  } while (!sameChoices(screen.keep, drawn));
  return screen;
}

// ---- clean encode ----------------------------------------------------------

async function _writeClean({ asset, analysisPath, windows, size, stab = null, blurGraphFn, ffmpegRun, signal }) {
  const dir = path.dirname(asset.path);
  // Steadied with nothing to blur: the steadied copy is the clean copy (no second encode, no quality lost).
  if (!windows.length && stab) {
    return { file: stab.file, sha: stab.sha, blurred: 0, stabilized: true };
  }
  // A temp name the clean-copy sweep never matches (another scan of this recording may be writing one).
  const tmpPath = path.join(dir, `${asset.id}.tmp-clean-${process.pid}-${Date.now()}.mp4`);
  try {
    // The frosted blur over each private detail, for its time (screen-privacy.js blurGraph).
    const graph = blurGraphFn(windows, size);
    const picture = graph ? ['-filter_complex', graph, '-map', '[v]'] : ['-vf', 'format=yuv420p'];
    // veryfast: a long 1080×1920 recording encodes in a fraction of the time; crf 16 keeps screen text crisp.
    await ffmpegRun(['-i', analysisPath, ...picture, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-an', '-movflags', '+faststart', '-y', tmpPath], { signal, timeoutMs: 30 * 60_000 });
    if (!fs.existsSync(tmpPath)) return null;
    const sha = await sha256File(tmpPath);
    const finalPath = path.join(dir, `${asset.id}.clean-${sha.slice(0, 8)}.mp4`);
    fs.renameSync(tmpPath, finalPath);
    return { file: finalPath, sha, blurred: windows.length, stabilized: Boolean(stab) };
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

/** Takes away every hidden copy but the one the record names. Called only once the record is written. */
function _sweepCopies(asset, clean) {
  _removeCleanFiles(asset.id, path.dirname(asset.path), clean?.file ? [clean.file] : []);
}

/** A steadied copy kept next to the recording (<assetId>.stab-<sha8>.mp4): every blur, and every reblur, is drawn on it. */
async function _keepSteadied(asset, make) {
  const dir = path.dirname(asset.path);
  const tmp = path.join(dir, `${asset.id}.tmp-stab-${process.pid}-${Date.now()}.mp4`);
  try {
    await make(tmp);
    const sha = await sha256File(tmp);
    const file = path.join(dir, `${asset.id}.stab-${sha.slice(0, 8)}.mp4`);
    _removeCleanFiles(asset.id, dir, [tmp], 'stab');
    fs.renameSync(tmp, file);
    return { file, sha };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ---- ensureScreenAnalysis --------------------------------------------------

/**
 * Return valid cached meta if available; analyse otherwise. On error returns a minimal
 * failed record so a render can still proceed (QC will warn).
 *
 * When OCR is unavailable:
 *   - Prior valid meta → return it untouched (never re-analyse on the cloud).
 *   - No prior meta → compute activity only, privacy.status = 'no_ocr', clean = null.
 */
export async function ensureScreenAnalysis({ db, asset, settings, log, heartbeat, signal, deps = {}, force = false }) {
  const existing = screenMeta(asset, settings);
  if (existing && !force) return existing;

  const ocrAvailableFn = deps.ocrAvailable ?? await real.ocrAvailable();
  const hasOcr = await ocrAvailableFn();

  if (!hasOcr) {
    // The scan already made stands: in the cloud it is the one packed for it (scanned on the laptop just before);
    // on the laptop it was made with other settings, so its record says it is out of date (QC warns, the render plays
    // its last clean copy).
    const raw = parseJson(asset.meta_json, {});
    if (raw.screen) return raw.screen.packed ? raw.screen : { ...raw.screen, stale: true };

    // No prior meta: compute activity only with status no_ocr.
    try {
      return await analyzeScreenRecording({
        db, asset, settings, log, heartbeat, signal,
        // Provide ocrAvailable: false so the full analysis skips OCR.
        deps: { ...deps, ocrAvailable: async () => false },
        force: true,
      });
    } catch (err) {
      log?.(`screen scan of ${asset.original_name ?? asset.id} failed: ${String(err?.message ?? err).slice(0, 200)}`, null, 'warn');
      return { v: SCREEN_ANALYSIS_VERSION, sha: asset.sha256, opts: optsHash(settings), at: nowIso(), privacy: { status: 'failed' } };
    }
  }

  try {
    return await analyzeScreenRecording({ db, asset, settings, log, heartbeat, signal, deps, force: true });
  } catch (err) {
    // A cancelled job stops here like any other (it is not a failed scan).
    if (signal?.aborted) throw err;
    log?.(`screen scan of ${asset.original_name ?? asset.id} failed: ${String(err?.message ?? err).slice(0, 200)}`, null, 'warn');
    return { v: SCREEN_ANALYSIS_VERSION, sha: asset.sha256, opts: optsHash(settings), at: nowIso(), privacy: { status: 'failed' } };
  }
}

// ---- queueScreenRerender ---------------------------------------------------

const LOCKED_STATES = new Set(['approved', 'scheduled', 'uploading', 'published']);

/**
 * What a new hidden copy draws again besides itself: { video: { id, title } | null, again, versionId }. Only the video
 * the recording was added for; an approved, scheduled or posted one stays as it is.
 */
export function screenRerenderTarget(db, assetId) {
  const asset = db.get('SELECT content_id FROM assets WHERE id = ?', assetId);
  const item = asset?.content_id ? db.get('SELECT id, title, state FROM content_items WHERE id = ?', asset.content_id) : null;
  if (!item) return { video: null, again: false, versionId: null };
  const version = LOCKED_STATES.has(item.state) ? null : db.get('SELECT id FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', item.id);
  return { video: { id: item.id, title: item.title }, again: Boolean(version), versionId: version?.id ?? null };
}

/**
 * After a rescan or keep change, enqueue a render for the asset's content item if it is not
 * in a locked state. Uses an idempotency key per version to avoid duplicate renders.
 */
export function queueScreenRerender(db, assetId) {
  const { video, again, versionId } = screenRerenderTarget(db, assetId);
  if (!again) return;
  enqueue(db, {
    type: 'content.render',
    payload: { contentId: video.id, chain: true },
    idempotencyKey: `render:screen:${assetId}:${versionId}`,
    allowRepeat: true,
    maxAttempts: 2,
  });
}
