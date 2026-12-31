// R3-PORT-4: the parts of the reel engine routes (api-engine-reels.js) that are not routing: the request bodies, the plain words
// for every engine error, the list of reel folders, and the views of a job that the browser gets.
//
// Rules this file keeps:
//  - A body is STRICT: unknown keys are refused. The disclosure flags (AI presenter, AI voice) are never taken from the browser.
//  - Job results, job events and error text hold names only (stripAbsPaths on every text from the job log). The projects list
//    (listReelProjects) is the one exception: it returns the real local paths of the reel folders to the laptop browser, which sends
//    them back. That is accepted because every route is laptop only and sits behind the session, CSRF and Origin checks.
//  - A stored job result is data, not a promise: a link is built only when the stored values have the exact shape this app writes.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { paths } from '../config.js';
import { AppError, invalid } from '../core/errors.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { parseJson } from '../core/util.js';
import { filmDeletedAt } from '../media/film-gone.js';
import { isReelId } from '../reels/engine-disk.js';
import { MASTER_PARTS, PREVIEW_PARTS } from '../jobs/engine-reels.js';
import { mediaUrl } from './http.js';

export const API_BASE = '/api/engine-reels';
export const BODY_LIMIT = 10_000;
export const MAX_ATTEMPTS = 6;

/** Set by the server, never by the browser: a 3D reel has an AI presenter and a made voice (the same defaults as reels.render). */
export const DISCLOSURE = Object.freeze({ syntheticPresenter: true, syntheticVoice: true, aiTwin: false, animated: true });

// ---- request bodies ----

/**
 * A plain full path: a drive letter (a slash on other systems), no control character. Checked from the TEXT alone, before the disk is
 * touched: a network path (\\server\share) or a device path (\\?\, \\.\) makes Windows contact that server when it is only looked at.
 */
const plainFullPath = (p) => !/[\u0000-\u001f\u007f]/.test(p) && !/^[\\/]{2}/.test(p) && (process.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith('/'));
const pathText = z.string().min(1).max(500).refine(plainFullPath, 'must be a full path that starts with a drive letter');
const reelFields = { projectDir: pathText, specFile: pathText };
export const BODIES = Object.freeze({
  // Slice 1A: an optional part of the reel (seconds); the job's own rules (engine lib/range.mjs) check it before a job exists
  preview: z.object({ ...reelFields, range: z.object({ start: z.number().finite().min(0).max(900), end: z.number().finite().min(0).max(900) }).strict().optional() }).strict(),
  estimate: z.object({ ...reelFields, mode: z.enum(['preview', 'full']).optional() }).strict(),
  render: z.object({ ...reelFields, importFile: pathText.optional(), contentId: z.string().regex(/^[A-Za-z0-9_-]{3,80}$/).optional() }).strict(),
});

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
/** Text made safe to show: control characters gone, absolute paths removed, one line, cut. */
export const cleanText = (text, max = 400) => stripAbsPaths(String(text ?? '').slice(0, max * 2).replace(CONTROL, ' ')).replace(/\s+/g, ' ').trim().slice(0, max);

export function parseBody(schema, body) {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const where = r.error.issues.slice(0, 3).map((i) => cleanText(`${i.path.join('.') || 'body'}: ${i.message}`, 80));
  throw invalid(`The request is not valid (${where.join('; ')})`);
}

// ---- plain words for every engine error ----

// What to do next, per code. A code the app can raise must be here (a test reads the source and checks).
const CODE_HINTS = Object.freeze({
  engine_disabled: 'Settings, Reel engine.',
  engine_config_invalid: 'Fix the value and try again.',
  engine_low_memory: 'Close other programs to free memory.',
  engine_bad_result: 'Run the render again.',
  engine_busy: 'Nothing to do. If it keeps happening, look for a render that is stuck.',
  engine_low_disk: 'Free some disk space and try again.',
  engine_disk_unreadable: 'Check that the drive is plugged in.',
  engine_file_locked: 'Wait a moment and try again.',
  engine_spec_invalid: 'Fix the reel spec and try again.',
  engine_spec_path_outside: 'Keep every file inside the reel folder.',
  engine_lint_failed: 'Fix the reel spec and render again.',
  engine_gate_failed: 'Fix the scene and render again.',
  engine_render_failed: 'Look at the scene files, then render again.',
  engine_assemble_failed: 'Render again.',
  engine_interrupted: 'Render again.',
  engine_internal: 'Try again.',
  engine_unknown_result: 'Try again.',
  engine_spawn_failed: 'Check that Node.js and the engine folder are complete.',
  engine_missing: 'Copy the engine into src/reels/engine again.',
  engine_no_result: 'Close other programs and run the render again.',
  engine_timeout: 'Check the scene files.',
  engine_output_flood: 'Check the scene files for a loop that prints.',
  engine_snapshot_too_large: 'Remove files the reel does not use.',
  engine_snapshot_unsafe: 'Remove links and shortcuts from the reel folder.',
  engine_snapshot_missing: 'Add the file to the reel folder, or take it out of the spec.',
  engine_snapshot_busy: 'Wait until the file is saved, then try again.',
  engine_snapshot_failed: 'Try again.',
  engine_job_exists: 'Stop that job first, or wait for it to finish.',
  engine_queue_full: 'Wait for a job to finish, or stop one.',
  engine_estimate_busy: 'Wait for the estimate to finish.',
  engine_preview_gone: 'Make a new preview.',
  engine_preview_replaced: 'Open the newer preview.',
  engine_audio_loudness: 'Master the mix .wav to -14 LUFS outside the app, then render again.',
});
export const KNOWN_ENGINE_CODES = Object.freeze(Object.keys(CODE_HINTS));
const KNOWN = new Set(KNOWN_ENGINE_CODES);

const GENERIC = Object.freeze({ code: 'engine_internal', status: 500, retryable: false, message: 'The reel engine ran into a problem. Try again.', hint: CODE_HINTS.engine_internal });

/**
 * { code, status, message, hint, retryable } for anything thrown while the engine routes work. An engine error keeps its own
 * words (cleaned); another AppError (a bad path, a missing item) keeps its words too; everything else, and an engine code this
 * app does not know, becomes one safe sentence (the text of a stray Error can name files or programs of this PC).
 */
export function friendlyEngineError(err) {
  if (!(err instanceof AppError) || typeof err.code !== 'string') return { ...GENERIC };
  const engine = err.code.startsWith('engine_');
  if (engine && !KNOWN.has(err.code)) return { ...GENERIC, message: 'The reel engine reported a problem it could not explain. Try again.' };
  const hint = cleanText(err.hint ?? CODE_HINTS[err.code] ?? '', 200);
  return { code: err.code, status: Number.isInteger(err.status) ? err.status : 500, message: cleanText(err.message) || GENERIC.message, hint: hint || null, retryable: Boolean(err.retryable) };
}

/** friendlyEngineError as an AppError again (what a route throws: the server turns it into the JSON error). */
export function asAppError(err) {
  const f = friendlyEngineError(err);
  return new AppError(f.code, f.message, { status: f.status, hint: f.hint, retryable: f.retryable });
}

// ---- reel folders ----

const SPEC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.spec\.json$/;
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const LIST_LIMITS = Object.freeze({ folders: 300, listed: 60, specs: 12 });

const realOrNull = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
};

function specsOf(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isFile() && SPEC_NAME.test(e.name)).map((e) => e.name).sort().slice(0, LIST_LIMITS.specs);
}

/**
 * The reel folders directly inside the reels folder that hold at least one `*.spec.json`: [{ name, projectDir, specs:[{name,
 * specFile}], importFile|null }] by name. A link or junction to somewhere else is not listed. The paths are the real ones, the
 * same the routes store, so the browser can send them back. Bounded: it never reads more than a few hundred folders.
 */
export function listReelProjects(root) {
  const realRoot = root ? realOrNull(root) : null;
  if (!realRoot) return [];
  let entries;
  try {
    entries = fs.readdirSync(realRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries.filter((x) => x.isDirectory() && !x.isSymbolicLink()).sort((a, b) => a.name.localeCompare(b.name)).slice(0, LIST_LIMITS.folders)) {
    const dir = path.join(realRoot, e.name);
    const real = realOrNull(dir);
    if (!real || !same(path.dirname(real), realRoot)) continue;
    const specs = specsOf(real);
    if (!specs.length) continue;
    const importFile = path.join(real, 'app-import.json');
    out.push({ name: e.name, projectDir: real, specs: specs.map((name) => ({ name, specFile: path.join(real, name) })), importFile: fs.existsSync(importFile) ? importFile : null });
    if (out.length >= LIST_LIMITS.listed) break;
  }
  return out;
}

// ---- jobs ----

export const JOB_ID = /^job_[0-9a-z]{6,40}$/;
const lastName = (p) => cleanText(typeof p === 'string' ? p.split(/[\\/]/).filter(Boolean).at(-1) ?? '' : '', 80);

export function jobSummary(row) {
  const payload = parseJson(row.payload_json, {});
  return { id: row.id, mode: payload.mode === 'full' ? 'full' : payload.mode === 'master' ? 'master' : 'preview', status: row.status, reel: lastName(payload.projectDir), spec: lastName(payload.specFile), createdAt: row.created_at, finishedAt: row.finished_at ?? null };
}

const EVENTS_SHOWN = 15;
const EVENTS_READ = 60;
const wholeIn = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

/** { done, toRender, percent } when a job event's data holds exactly that shape, else null. */
function progressOf(data) {
  const p = data?.progress;
  if (!p || typeof p !== 'object') return null;
  const ok = wholeIn(p.done, 100_000) && (p.toRender === null || wholeIn(p.toRender, 100_000)) && (p.percent === null || wholeIn(p.percent, 100));
  return ok ? { done: p.done, toRender: p.toRender, percent: p.percent } : null;
}

const numberOr = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
const windowsOf = (w) => (w && typeof w === 'object' && wholeIn(w.total, 100_000) && wholeIn(w.cached, 100_000) && wholeIn(w.rendered, 100_000) ? { total: w.total, cached: w.cached, rendered: w.rendered } : null);
const idOr = (v, re) => (typeof v === 'string' && re.test(v) ? v : null);

const SHA256 = /^[0-9a-f]{64}$/;
/**
 * True when a stored preview result is exactly what the job writes: the preview file name is fixed, the reel id is a safe name, and
 * the size and sha256 of the file the job made are there (the sha256 is null when the engine gave none). The file name is shared by
 * every preview of the reel, so the route compares these with the file before it serves it.
 */
export const previewResultOk = (r) => Boolean(r) && r.mode === 'preview' && isReelId(r.reelId) && (r.previewFile === PREVIEW_PARTS.join('/') ? r.range === undefined : rangeFileOk(r))
  && Number.isSafeInteger(r.bytes) && r.bytes >= 0 && (r.sha256 === null || (typeof r.sha256 === 'string' && SHA256.test(r.sha256)));

/**
 * P06 C1: true when a stored master result is exactly what the master job writes: the file name is fixed (make/master.mp4), the reel id is a safe
 * name, and the size is a real one (more than 0). No preview address is made for it: a master is saved to a line, never played from here.
 */
const SOUND_STATES = ['ready', 'fallback', 'silent']; // the sound of a repair master (src/jobs/shot-sound-step.js)
export const masterResultOk = (r) => Boolean(r) && r.mode === 'master' && isReelId(r.reelId) && r.masterFile === MASTER_PARTS.join('/')
  && Number.isSafeInteger(r.bytes) && r.bytes > 0 && (r.sha256 === null || (typeof r.sha256 === 'string' && SHA256.test(r.sha256)));

// Slice 1A: a range preview is runs/range-<f0>-<f1>/preview.mp4 and its stored range must be exactly those frames (the name is rebuilt from the numbers)
const RANGE_FILE = /^runs\/range-(\d{1,7})-(\d{1,7})\/preview\.mp4$/;
export const rangeOf = (r) => {
  const g = r?.range;
  const ok = g && typeof g === 'object' && wholeIn(g.f0, 1e7) && wholeIn(g.f1, 1e7) && g.f1 > g.f0 && g.frames === g.f1 - g.f0 && wholeIn(g.fps, 120) && g.fps > 0
    && g.start === g.f0 / g.fps && g.end === g.f1 / g.fps;
  return ok ? { f0: g.f0, f1: g.f1, frames: g.frames, start: g.start, end: g.end, fps: g.fps } : null;
};
function rangeFileOk(r) {
  const m = RANGE_FILE.exec(typeof r.previewFile === 'string' ? r.previewFile : '');
  const g = rangeOf(r);
  return Boolean(m && g) && r.previewFile === `runs/range-${g.f0}-${g.f1}/preview.mp4` && Number(m[1]) === g.f0 && Number(m[2]) === g.f1;
}

function resultView(db, row, mode, r) {
  if (!r || typeof r !== 'object') return null;
  const out = { windows: windowsOf(r.windows), minutes: numberOr(r.minutes, 100_000), gpu: typeof r.gpu === 'string' ? cleanText(r.gpu, 40) : null };
  if (mode === 'master') return masterResultOk(r) ? { ...out, bytes: r.bytes, masterReady: true, ...(r.template === 'repair3d' && SOUND_STATES.includes(r.soundState) ? { sound: r.soundState } : {}) } : out;
  if (mode === 'preview') return previewResultOk(r) ? {
    ...out, previewUrl: `${API_BASE}/preview/${row.id}`,
    ...(['mix', 'voice', 'none', 'failed'].includes(r.previewAudio) && { previewAudio: r.previewAudio }),
    ...(rangeOf(r) && { range: rangeOf(r) }), ...(['full', 'pretrimmed', 'none'].includes(r.audioMode) && { audioMode: r.audioMode }),
  } : out;
  const contentId = idOr(r.contentId, /^[A-Za-z0-9_-]{3,80}$/);
  const renderId = idOr(r.renderId, /^[A-Za-z0-9_-]{3,80}$/);
  const versionId = idOr(r.versionId, /^[A-Za-z0-9_-]{3,80}$/);
  if (!contentId || !renderId) return out;
  const render = db.get('SELECT dir, video_path FROM renders WHERE id = ? AND content_id = ?', renderId, contentId);
  return { ...out, contentId, ...(versionId && { versionId }), renderId, ...(render?.video_path && !filmDeletedAt(render) && { videoUrl: mediaUrl(paths.data, render.video_path) }) };
}

/** What the browser sees of one job: its state, progress, the last events, a plain message, and the result links. */
export function jobDetail(db, row) {
  const summary = jobSummary(row);
  const events = db.all('SELECT at, level, message, data_json FROM job_events WHERE job_id = ? ORDER BY id DESC LIMIT ?', row.id, EVENTS_READ);
  const progress = events.map((e) => progressOf(parseJson(e.data_json, null))).find(Boolean) ?? null;
  const shown = events.slice(0, EVENTS_SHOWN).reverse().map((e) => ({ at: e.at, level: e.level, message: cleanText(e.message, 300) }));
  const waiting = ['queued', 'paused', 'failed', 'cancelled'].includes(row.status) && row.last_error;
  return {
    ...summary,
    attempt: row.attempts,
    maxAttempts: row.max_attempts,
    startedAt: row.started_at ?? null,
    retryAt: row.status === 'queued' && row.attempts > 0 ? row.run_after : null,
    cancellable: ['queued', 'paused', 'running'].includes(row.status),
    progress,
    events: shown,
    message: waiting ? cleanText(row.last_error, 600) : null,
    result: row.status === 'succeeded' ? resultView(db, row, summary.mode, parseJson(row.result_json, null)) : null,
  };
}
