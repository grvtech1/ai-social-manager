// 3D: a shot is a small engine.reels PREVIEW job for a one-line spec (src/reels/spec-from-line.js) written into
// <reels folder>/_shots/<video id>/<line id>/<words hash>.spec.json. The engine job is the one the engine routes queue (retries, stop,
// progress, disk and memory guards, the preview file), so a shot does not run the engine inside a shot.render job. Nothing is
// enqueued from inside a job: the state of a shot is read from its job row. The disclosure flags are the server's own (DISCLOSURE).
// start answers { runRef, state: 'queued', job }, or { runRef: null, state: 'wait', job: null, wait: { message, fix } } when the engine
// queue is full (a wait, not a failure: nothing was queued and the same press may be tried again).
import path from 'node:path';
import { AppError } from '../../core/errors.js';
import { parseJson } from '../../core/util.js';
import { WORDS_PER_SECOND } from '../../content/cold-open.js';
import { currentVersion } from '../../content/store.js';
import { enqueueEngineJob } from '../../jobs/engine-reels-enqueue.js';
import { specFromLine } from '../../reels/spec-from-line.js';
import { SHOTS_FOLDER, writeShotSpec } from '../../reels/write-spec.js';
import { DISCLOSURE, cleanText, jobDetail } from '../../web/engine-reels-support.js';
import { reelsProjectsRoot } from '../../web/reels-paths.js';
import { lookSamples } from '../history.js';
import { FIX, GONE, heavyQueue, plainFailure } from '../shot-rows.js';
import { lineHash } from '../text-hash.js';
import { availableFrom, status } from './shared.js';

const RECENT_JOBS = 200;
const ACTIVE = Object.freeze(['queued', 'running', 'paused']);
const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));
const specName = (textHash) => `${textHash}.spec.json`;

/** The words of the line this shot was asked for, from the script now; else the shot is out of date (a rewrite reuses line ids). */
function narrationOf(db, shot) {
  const version = currentVersion(db, shot.contentId);
  const scene = version?.id === shot.versionId ? version.package.scenes.find((s) => s.id === shot.lineId) : null;
  if (!scene || lineHash(scene.narration) !== shot.textHash) throw new AppError('shot_obsolete', 'The script changed, so this shot cannot be made.', { status: 409, hint: 'Open Make again.' });
  return scene.narration;
}

/** True when a job payload is the one-line spec of this shot: its folder is _shots/<video>/<line> and its spec is named for the words. */
function isShot(payload, shot) {
  if (typeof payload?.projectDir !== 'string' || typeof payload.specFile !== 'string') return false;
  const dir = path.resolve(payload.projectDir);
  return fold(path.basename(dir)) === fold(shot.lineId) && fold(path.basename(path.dirname(dir))) === fold(shot.contentId)
    && fold(path.basename(path.dirname(path.dirname(dir)))) === fold(SHOTS_FOLDER) && fold(path.basename(payload.specFile)) === fold(specName(shot.textHash));
}

/** The newest job of this shot that was not cancelled, or null. */
function jobOf(db, shot) {
  const rows = db.all(
    `SELECT * FROM jobs WHERE type = 'engine.reels' AND json_valid(payload_json) AND json_extract(payload_json, '$.contentId') = ?
     ORDER BY created_at DESC, id DESC LIMIT ?`, shot.contentId, RECENT_JOBS,
  );
  return rows.find((row) => row.status !== 'cancelled' && isShot(parseJson(row.payload_json, null), shot)) ?? null;
}

/** The length of the shot: the one asked for, else about as long as the words take to say. */
const secondsFor = (given, narration) => (typeof given === 'number' && given > 0 ? given : narration.trim().split(/\s+/).length / WORDS_PER_SECOND);

function place(db, row, contentId) {
  const queue = heavyQueue(db);
  const at = queue.findIndex((j) => j.id === row.id);
  if (at < 0) return { position: null, ahead: [] };
  const ahead = queue.slice(0, at).map((j) => Object.freeze(j.contentId === contentId ? { type: j.type, contentId: j.contentId, lineId: j.lineId } : { type: j.type, contentId: '', lineId: null }));
  return { position: at + 1, ahead: Object.freeze(ahead) };
}

function readyOrGone(detail) {
  const url = detail.result?.previewUrl;
  if (!url) return { state: 'gone', error: GONE };
  const { range } = detail.result;
  return { state: 'ready', previewUrl: url, seconds: range ? Math.round((range.end - range.start) * 100) / 100 : null };
}

function statusOf(db, shot) {
  const row = jobOf(db, shot);
  if (!row) return status();
  const detail = jobDetail(db, row);
  switch (row.status) {
    case 'queued': return status({ state: 'queued', ...place(db, row, shot.contentId) });
    case 'running': return status({ state: 'making', progress: detail.progress?.percent ?? null });
    case 'paused': return status({ state: 'paused' });
    case 'succeeded': return status(readyOrGone(detail));
    default: return status({ state: 'failed', error: Object.freeze({ message: plainFailure(row.last_error), fix: FIX }) });
  }
}

function start(ctx, shot, opts = {}) {
  const active = jobOf(ctx.db, shot);
  if (active && ACTIVE.includes(active.status)) {
    throw new AppError('shot_job_exists', 'This shot is already being made.', { status: 409, hint: 'Wait for it to finish.', details: { jobId: active.id } });
  }
  const narration = narrationOf(ctx.db, shot);
  const { spec, files } = specFromLine({ line: { lineId: shot.lineId, narration }, timing: { seconds: secondsFor(opts.seconds, narration) } });
  const { projectDir, specFile } = writeShotSpec({ root: ctx.reelsRoot ?? reelsProjectsRoot(), contentId: shot.contentId, lineId: shot.lineId, specName: specName(shot.textHash), spec, files });
  const payload = { projectDir, specFile, mode: 'preview', contentId: shot.contentId, disclosureProfile: DISCLOSURE, range: { start: 0, end: spec.duration } };
  try {
    const job = enqueueEngineJob(ctx.db, payload);
    return Object.freeze({ runRef: job.id, state: 'queued', job });
  } catch (err) {
    if (err?.code !== 'engine_queue_full') throw err;
    return Object.freeze({ runRef: null, state: 'wait', job: null, wait: Object.freeze({ message: cleanText(err.message), fix: cleanText(err.hint) }) });
  }
}

export const threeD = Object.freeze({
  look: '3d',
  makes: true,
  instant: false,
  available: availableFrom('3d'),
  start,
  status: statusOf,
  samples: (db) => lookSamples(db, '3d'),
});
