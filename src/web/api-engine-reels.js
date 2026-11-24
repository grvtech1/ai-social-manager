// R3-PORT-4: the HTTP routes of the 3D reel engine. Laptop only (src/web/phone.js PHONE_BLOCKED blocks /api/engine-reels for the
// phone, and every handler refuses a phone request itself). The guard in front (src/web/http.js createGuard) already demands the
// session cookie, the CSRF token and a same-site Origin on every write.
//
//   GET  /api/engine-reels/status             the setting, its numbers, whether the reels folder is there, what is not set up (missingTools: ids) and the last jobs
//   GET  /api/engine-reels/projects           reel folders that hold a *.spec.json (names and the paths to send back)
//   POST /api/engine-reels/estimate           a dry run: windows to make and minutes (no browser, nothing rendered)
//   POST /api/engine-reels/preview            queue a preview render (small size, kept in the reel cache, nothing filed)
//   POST /api/engine-reels/render             queue a full render (filed as "rendered", QC queued, nothing published)
//   GET  /api/engine-reels/jobs/:id           one job: state, progress, last events, plain message, result links
//   POST /api/engine-reels/jobs/:id/cancel    stop a queued, paused or running job
//   GET  /api/engine-reels/preview/:id        the preview video of a finished preview job
//
// The route owns what the job cannot: it checks the request with the job's own rules BEFORE a job exists (so a bad path is an
// answer, not a failed job), stores CANONICAL paths in the payload, builds the disclosure flags itself, and refuses a second job
// for the same reel while one is queued, running or paused. No idempotency key is used: a cancelled job keeps its key forever,
// so pressing the button again would silently return the cancelled job.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { nowIso, parseJson } from '../core/util.js';
import { resolveEngineConfig } from '../reels/engine-config.js';
import { engineDiscover, missingEngineTools } from '../reels/engine-setup.js';
import { FILING_EVENT, PREVIEW_PARTS, insideText, prepare, stableReelId } from '../jobs/engine-reels.js';
import { estimateEngineReel } from '../jobs/engine-reels-estimate.js';
import { addEvent, cancelJob, enqueue } from '../jobs/queue.js';
import { NOT_IMPORTABLE } from '../jobs/reels-render.js';
import { ok, readJson, serveFile, sniffMedia } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';
import {
  API_BASE, BODIES, BODY_LIMIT, DISCLOSURE, JOB_ID, MAX_ATTEMPTS, asAppError, jobDetail, jobSummary, listReelProjects, parseBody, previewResultOk,
} from './engine-reels-support.js';

const NUMBERS = Object.freeze(['minFreeDiskMB', 'minFreeMemoryMB', 'cacheMaxMB', 'lockWaitMinutes']);
const ACTIVE = "('queued', 'running', 'paused')";
const MAX_ACTIVE_JOBS = 3; // waiting + running + paused: the queue of one laptop worker is not a place to pile up renders
const NOCASE = process.platform === 'win32' ? ' COLLATE NOCASE' : ''; // Windows file names ignore case: Reel.spec.json is reel.spec.json
const DISABLED = 'Turn on Reel engine in Settings first.';

const isDirectory = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

// A preview is read many times (the browser asks for ranges), so the sha256 of a file is worked out once for its (path, size, time).
const hashes = new Map();
const HASHES_KEPT = 8;
async function sha256Of(file, st) {
  const key = `${file}|${st.size}|${st.mtimeMs}`;
  if (hashes.has(key)) return hashes.get(key);
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  const hex = hash.digest('hex');
  if (hashes.size >= HASHES_KEPT) hashes.delete(hashes.keys().next().value);
  hashes.set(key, hex);
  return hex;
}

/** Would a queued preview with payload range `asked` write the file of a finished preview with `made` range? (no range = the full preview file) */
function sameFile(asked, made) {
  if (!asked || !made) return !asked && !made;
  return Math.round(asked.start * made.fps) === made.f0 && Math.round(asked.end * made.fps) === made.f1;
}

/** opts are for tests: _reelsRoot, _tools (local-tools.json), _env, _run (the engine runner used by the estimate), _freeMB and _dirs (the disk check of the estimate). */
export function registerEngineReels(router, ctx, opts = {}) {
  const { db, getSettings } = ctx;
  const root = () => opts._reelsRoot ?? reelsProjectsRoot();
  let estimating = false;

  const laptopOnly = (req) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Do this on the laptop: the reel engine runs a browser and local programs there.', { status: 403 });
  };
  const requireEnabled = () => {
    if (!getSettings().engineReels?.enabled) throw new AppError('engine_disabled', DISABLED, { status: 409, hint: 'Settings, Reel engine.' });
  };
  const engineJob = (id) => {
    const row = JOB_ID.test(id) ? db.get("SELECT * FROM jobs WHERE id = ? AND type = 'engine.reels'", id) : null;
    if (!row) throw notFound('Job');
    return row;
  };
  // The filing step refuses these states after the render; say so now instead of after a long one.
  const checkItem = (contentId) => {
    const item = db.get('SELECT state FROM content_items WHERE id = ?', contentId);
    if (!item) throw notFound('Content item');
    if (NOT_IMPORTABLE.has(item.state)) throw conflict(`This item is already ${item.state}, so a new video cannot be filed on it.`, 'Leave the item out to file the video as a new item.');
  };
  const config = () => resolveEngineConfig({ settings: getSettings().engineReels, tools: opts._tools, env: opts._env });
  // For the Settings page: plain ids of what is not set up on this PC. A name in local-tools.json that is not valid makes the check itself
  // impossible: null ("could not check"), so the status still answers.
  const missingTools = async () => {
    try {
      return missingEngineTools(config(), undefined, opts._discover === undefined ? await engineDiscover() : opts._discover);
    } catch {
      return null;
    }
  };

  router.get(`${API_BASE}/status`, async (req, res) => {
    laptopOnly(req);
    const block = getSettings().engineReels ?? {};
    const jobs = db.all("SELECT * FROM jobs WHERE type = 'engine.reels' ORDER BY created_at DESC, id DESC LIMIT 5").map(jobSummary);
    ok(res, { enabled: Boolean(block.enabled), settings: Object.fromEntries(NUMBERS.map((k) => [k, block[k] ?? null])), rootReady: Boolean(root()) && isDirectory(root()), missingTools: await missingTools(), jobs });
  });

  router.get(`${API_BASE}/projects`, (req, res) => {
    laptopOnly(req);
    requireEnabled();
    ok(res, { projects: listReelProjects(root()) });
  });

  router.post(`${API_BASE}/estimate`, async (req, res) => {
    laptopOnly(req);
    requireEnabled();
    const body = parseBody(BODIES.estimate, await readJson(req, BODY_LIMIT));
    if (estimating) throw new AppError('engine_estimate_busy', 'An estimate is already running. Wait for it to finish.', { status: 409, hint: 'Wait for the estimate to finish.' });
    estimating = true;
    try {
      ok(res, await estimateEngineReel({ settings: getSettings(), reelsRoot: root(), projectDir: body.projectDir, specFile: body.specFile, mode: body.mode ?? 'full', _run: opts._run, _tools: opts._tools, _env: opts._env, _freeMB: opts._freeMB, _dirs: opts._dirs }));
    } catch (err) {
      throw asAppError(err);
    } finally {
      estimating = false;
    }
  });

  /** Check the request with the job's own rules, then queue it. */
  async function start(req, res, mode) {
    laptopOnly(req);
    requireEnabled();
    const body = parseBody(mode === 'full' ? BODIES.render : BODIES.preview, await readJson(req, BODY_LIMIT));
    const importFile = mode === 'full' ? body.importFile ?? path.join(body.projectDir, 'app-import.json') : null;
    // Judged from the text before the disk is asked about it: an import file outside the reel folder gets one answer whether it exists or not.
    if (importFile && !insideText(body.projectDir, importFile)) throw invalid('The import file must be inside the reel folder.');
    if (body.contentId) checkItem(body.contentId);
    let checked;
    try {
      checked = prepare({
        payload: { projectDir: body.projectDir, specFile: body.specFile, mode, ...(importFile && { importFile }), ...(body.contentId && { contentId: body.contentId }), ...(body.range && { range: body.range }) },
        settings: getSettings(), reelsRoot: root(), _tools: opts._tools, _env: opts._env,
      });
    } catch (err) {
      // prepare() checks the reel folder before the import file, so a file that is missing at this point is the import file: say it in plain words
      const noImport = mode === 'full' && err?.code === 'validation_failed' && err.message === 'specFile does not exist';
      throw asAppError(noImport ? invalid('A full render needs the import file (app-import.json) in the reel folder. Add it, then try again.') : err);
    }
    const payload = {
      projectDir: checked.project, specFile: path.join(checked.project, checked.loaded.specName), mode,
      ...(checked.full && { importFile: checked.full.validated.specFile }), ...(body.contentId && { contentId: body.contentId }), disclosureProfile: DISCLOSURE,
      ...(checked.range && { range: { start: body.range.start, end: body.range.end } }),
    };
    const job = db.tx(() => {
      const dupe = db.get(`SELECT id FROM jobs WHERE type = 'engine.reels' AND status IN ${ACTIVE} AND json_extract(payload_json, '$.projectDir')${NOCASE} = ? AND json_extract(payload_json, '$.specFile')${NOCASE} = ? LIMIT 1`, payload.projectDir, payload.specFile);
      if (dupe) {
        throw new AppError('engine_job_exists', 'This reel already has a job that is waiting or running. Stop it first, or wait for it to finish.', { status: 409, hint: 'Stop that job first, or wait for it to finish.', details: { jobId: dupe.id } });
      }
      const { n: active } = db.get(`SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels' AND status IN ${ACTIVE}`);
      if (active >= MAX_ACTIVE_JOBS) {
        throw new AppError('engine_queue_full', `${MAX_ACTIVE_JOBS} reel jobs are already waiting or running. Wait for one to finish, or stop one, then try again.`, { status: 409, hint: 'Wait for a job to finish, or stop one.' });
      }
      return enqueue(db, { type: 'engine.reels', payload, maxAttempts: MAX_ATTEMPTS, priority: 1 });
    });
    ok(res, { job: jobSummary(job) }, 202);
  }
  router.post(`${API_BASE}/preview`, (req, res) => start(req, res, 'preview'));
  router.post(`${API_BASE}/render`, (req, res) => start(req, res, 'full'));

  router.get(`${API_BASE}/jobs/:id`, (req, res, { id }) => {
    laptopOnly(req);
    ok(res, { job: jobDetail(db, engineJob(id)) });
  });

  // A queued or paused job is cancelled as any job is. A RUNNING job is stopped by the worker that runs it (worker.requestCancel): its
  // signal aborts AT ONCE, the runner kills the engine's process tree, and the row becomes "cancelled" when the handler has ended.
  // The row is NOT closed here while the handler runs: a job that lost its lease while its engine still prints progress would have
  // every log write refused. Only a row this worker does not run (the app was restarted) is closed here.
  router.post(`${API_BASE}/jobs/:id/cancel`, (req, res, { id }) => {
    laptopOnly(req);
    const out = db.tx(() => {
      const row = engineJob(id);
      if (row.status === 'running') {
        // Once the finished video is being filed, a stop could leave a filed render without its quality check: say no (this attempt's events only).
        if (db.get('SELECT 1 AS filing FROM job_events WHERE job_id = ? AND message = ? AND at >= ? LIMIT 1', id, FILING_EVENT, row.started_at ?? '')) {
          throw conflict('The finished video is being filed now, so it can no longer be stopped. It will be ready in a moment.', 'Wait for the job to finish.');
        }
        if (ctx.worker?.requestCancel(id)) {
          addEvent(db, id, 'info', 'cancelled by user (the render is being stopped)');
          return { stopping: true };
        }
        const now = nowIso();
        db.run("UPDATE jobs SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, last_error = 'Stopped by you', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'running'", now, now, id);
        addEvent(db, id, 'info', 'cancelled by user (the render is being stopped)');
        return { stopping: true };
      }
      if (row.status === 'queued' || row.status === 'paused') {
        cancelJob(db, id);
        return { stopping: false };
      }
      throw conflict('This job has already finished.', 'There is nothing to stop.');
    });
    ok(res, { job: jobSummary(engineJob(id)), ...out });
  });

  router.get(`${API_BASE}/preview/:id`, async (req, res, { id }) => {
    laptopOnly(req);
    const job = engineJob(id);
    const result = parseJson(job.result_json, null);
    if (job.status !== 'succeeded' || !previewResultOk(result)) throw notFound('Preview');
    // The newest finished preview of this reel that wrote the SAME file (Slice 1A: each range has its own file; the full preview is make/preview.mp4).
    const latest = db.get("SELECT id FROM jobs WHERE type = 'engine.reels' AND status = 'succeeded' AND CASE WHEN json_valid(result_json) THEN json_extract(result_json, '$.mode') END = 'preview' AND CASE WHEN json_valid(result_json) THEN json_extract(result_json, '$.reelId') END = ? AND CASE WHEN json_valid(result_json) THEN json_extract(result_json, '$.previewFile') END = ? ORDER BY finished_at DESC, id DESC LIMIT 1", result.reelId, result.previewFile);
    if (latest?.id !== job.id) throw new AppError('engine_preview_replaced', 'A newer preview of this reel replaced this one. Open the newer one.', { status: 410, hint: 'Open the newer preview.' });
    // A preview job of the same reel that waits, runs or is paused and writes this very file removes and rewrites it: say so now, whatever the file holds.
    const making = db.all(`SELECT payload_json FROM jobs WHERE type = 'engine.reels' AND status IN ${ACTIVE} AND id != ? AND json_extract(payload_json, '$.mode') = 'preview'`, job.id)
      .some((row) => {
        const p = parseJson(row.payload_json, {});
        return typeof p.projectDir === 'string' && typeof p.specFile === 'string' && stableReelId(p.projectDir, path.basename(p.specFile)) === result.reelId && sameFile(p.range, result.range);
      });
    if (making) throw new AppError('engine_preview_replaced', 'A newer preview of this reel is being made. Open it when it is ready.', { status: 410, hint: 'Wait for the newer preview.' });
    // The file is chosen here, never by the browser: <scratch>/<reel id>/make/preview.mp4 or runs/range-<f0>-<f1>/preview.mp4 (previewResultOk
    // accepts exactly these two shapes), and it must really be inside the reel's folder.
    const reelRoot = path.join(config().scratchDir, result.reelId);
    const file = path.join(reelRoot, ...result.previewFile.split('/'));
    const gone = () => new AppError('engine_preview_gone', 'The preview file is gone. Make a new preview.', { status: 404, hint: 'Make a new preview.' });
    let real;
    let realRoot;
    try {
      real = fs.realpathSync.native(file);
      realRoot = fs.realpathSync.native(reelRoot);
    } catch {
      throw gone();
    }
    const inside = path.relative(realRoot, real);
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) throw gone();
    const st = fs.statSync(real);
    if (!st.isFile() || sniffMedia(real) !== 'mp4') throw gone();
    // The file name is shared by every preview of this reel: serve it only while it still is what THIS job made (size, and sha256 when the engine gave one).
    if (st.size !== result.bytes || (result.sha256 !== null && (await sha256Of(real, st)) !== result.sha256)) {
      throw new AppError('engine_preview_replaced', 'This preview file was replaced by a later render of the same reel. Make a new preview.', { status: 410, hint: 'Make a new preview.' });
    }
    serveFile(req, res, file, reelRoot);
  });
}
