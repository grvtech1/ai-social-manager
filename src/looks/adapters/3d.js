// 3D: a shot is a small engine.reels PREVIEW job for a one-line spec (src/reels/spec-from-line.js) written into
// <reels folder>/_shots/<video id>/<line id>/<words hash>.spec.json (<words hash>.repair.spec.json when he chose Repair, <words hash>.object.spec.json for one real object).
// With nothing chosen a line shows what it has to show (src/reels/what-to-show.js): an object it names whose model is on this PC, else its name in 3D letters. The engine job is the one the engine routes queue (retries, stop,
// progress, disk and memory guards, the preview file), so a shot does not run the engine inside a shot.render job. Nothing is
// enqueued from inside a job: the state of a shot is read from its job row. The disclosure flags are the server's own (DISCLOSURE).
// A line can also have a MASTER job (P06 C1: the full-size picture, start(..., { master: true }), no range, one attempt): its state is read on its own
// (status with { mode: 'master' }); a line has at most one active job in either mode.
// start answers { runRef, state: 'queued', job }, or { runRef: null, state: 'wait', job: null, wait: { message, fix } } when the engine
// queue is full (a wait, not a failure: nothing was queued and the same press may be tried again).
import fs from 'node:fs';
import { AppError, invalid } from '../../core/errors.js';
import { WORDS_PER_SECOND } from '../../content/cold-open.js';
import { currentVersion } from '../../content/store.js';
import { parseJson, sha256 } from '../../core/util.js';
import { enqueueEngineJob } from '../../jobs/engine-reels-enqueue.js';
import { modelObjects } from '../../reels/engine-config.js';
import { specFromLine } from '../../reels/spec-from-line.js';
import { titleWord, whatToShow } from '../../reels/what-to-show.js';
import { writeShotSpec } from '../../reels/write-spec.js';
import { DISCLOSURE, cleanText, jobDetail } from '../../web/engine-reels-support.js';
import { reelsProjectsRoot } from '../../web/reels-paths.js';
import { lookSamples } from '../history.js';
import { FIX, GONE, aheadOf, heavyQueue, plainFailure } from '../shot-rows.js';
import { lineHash } from '../text-hash.js';
import { OBJECT_ACTIONS, choiceNow, choiceOfName, specNameOf, threeDJobs } from '../three-d-jobs.js';
import { availableFrom, status } from './shared.js';

const ACTIVE = Object.freeze(['queued', 'running', 'paused']);
const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));

/** The words of the line this shot was asked for, from the script now; else the shot is out of date (a rewrite reuses line ids). */
function narrationOf(db, shot) {
  const version = currentVersion(db, shot.contentId);
  const scene = version?.id === shot.versionId ? version.package.scenes.find((s) => s.id === shot.lineId) : null;
  if (!scene || lineHash(scene.narration) !== shot.textHash) throw new AppError('shot_obsolete', 'The script changed, so this shot cannot be made.', { status: 409, hint: 'Open Make again.' });
  return scene.narration;
}

/**
 * The newest job of this shot (its line, and a spec named for the words and the choice the line has now: Word or Repair) that was not cancelled, or null, from `jobs` (threeDJobs).
 * `mode` ('preview' | 'master'): only that mode's jobs; absent, a job of any mode and either choice (the start guard: one shot has one active job).
 * The spec is not named for the length: an old preview of the same words made at another length stays "ready"
 * until the shot is made again.
 */
function jobOf(jobs, shot, mode) {
  const now = mode === undefined ? null : choiceNow(jobs, shot) ?? { action: 'word', key: null };
  const found = jobs.find((j) => {
    if ((mode !== undefined && j.mode !== mode) || j.row.status === 'cancelled' || fold(j.lineId) !== fold(shot.lineId)) return false;
    const c = choiceOfName(j.specName);
    return c !== null && fold(c.textHash) === fold(shot.textHash) && (now === null || (c.action === now.action && c.key === now.key));
  });
  return found?.row ?? null;
}

/** The length of the shot: the one asked for, else about as long as the words take to say. */
const secondsFor = (given, narration) => (typeof given === 'number' && given > 0 ? given : narration.trim().split(/\s+/).length / WORDS_PER_SECOND);

function place(queue, row, contentId) {
  const at = queue.findIndex((j) => j.id === row.id);
  if (at < 0) return { position: null, ahead: [] };
  return { position: at + 1, ahead: Object.freeze(queue.slice(0, at).map((j) => Object.freeze(aheadOf(j, contentId)))) };
}

/** Ready only while the preview can still be opened: a finished job whose file is gone (`previewThere(row)` says so) is gone. */
function readyOrGone(db, row, previewThere) {
  const detail = jobDetail(db, row);
  const url = detail.result?.previewUrl;
  if (!url || !previewThere(row)) return { state: 'gone', error: GONE };
  const { range } = detail.result;
  return { state: 'ready', previewUrl: url, seconds: range ? Math.round((range.end - range.start) * 100) / 100 : null };
}

/** Ready only while the master file can still be found: a finished master job whose file is gone (`masterThere(row)` says so) is gone. */
function masterReadyOrGone(db, row, masterThere) {
  const result = jobDetail(db, row).result;
  if (!result?.masterReady || !masterThere(row)) return { state: 'gone', error: GONE };
  return { state: 'ready', bytes: result.bytes, ...(result.sound ? { sound: result.sound } : {}) };
}

/**
 * The state of a shot from its job row. `known` lets a caller that reads many shots give what is the same for all of them, so it is
 * read once: { jobs: threeDJobs(...), queue: heavyQueue(...), root, previewThere(row) -> boolean, masterThere(row) -> boolean }. Each is read here when not given.
 * `known.mode` is 'master' for the full-size shot (its answer also has `bytes`, and never a preview address); anything else reads the preview.
 * Only a running or a finished job is opened in full (jobDetail); a job that waits, is paused or failed needs only its row.
 */
function statusOf(db, shot, known = {}) {
  const jobs = known.jobs ?? threeDJobs(db, shot.contentId, { root: known.root });
  const master = known.mode === 'master';
  const row = jobOf(jobs, shot, master ? 'master' : 'preview');
  if (!row) return status();
  return master ? Object.freeze({ ...statusOfRow(db, shot, row, known, master), jobId: row.id }) : statusOfRow(db, shot, row, known, master); // a master's answer names its job (the Save button sends it)
}

function statusOfRow(db, shot, row, known, master) {
  switch (row.status) {
    case 'queued': return status({ state: 'queued', ...place(known.queue ?? heavyQueue(db), row, shot.contentId) });
    case 'running': return status({ state: 'making', progress: jobDetail(db, row).progress?.percent ?? null });
    case 'paused': return status({ state: 'paused' });
    case 'succeeded': return status(master ? masterReadyOrGone(db, row, known.masterThere ?? (() => true)) : readyOrGone(db, row, known.previewThere ?? (() => true)));
    default: return status({ state: 'failed', error: Object.freeze({ message: plainFailure(row.last_error), fix: FIX }) });
  }
}

/**
 * What the line shows now: his choice (`opts.action`) or the newest preview job's, else the object it names (a model on this PC), else the word. A gauge or
 * comparison also has its checked object (`opts.object`, object-page.js) unless it is a master. `objects` = the models that can be drawn, `model` = the line's.
 */
function chosen(ctx, jobs, shot, narration, opts) {
  const now = choiceNow(jobs, shot);
  const objects = modelObjects(ctx.settings?.engineReels);
  const model = whatToShow({ narration, objects })?.object ?? null;
  const own = model && opts.master !== true ? 'object' : 'word'; // a full-size shot with no preview behind it stays the word, as its state is read
  return { action: opts.action ?? now?.action ?? own, now, objects, model };
}

/** The preview of this shot's words with that choice, as its job and its spec file say; null when there is none or the file is gone. */
function previewOf(jobs, shot, action, key) {
  const name = fold(specNameOf(shot.textHash, action, key));
  const job = jobs.find((j) => j.mode === 'preview' && j.row.status !== 'cancelled' && fold(j.lineId) === fold(shot.lineId) && fold(j.specName) === name);
  const payload = job ? parseJson(job.row.payload_json, null) : null;
  const spec = payload && fs.existsSync(payload.specFile) ? parseJson(fs.readFileSync(payload.specFile, 'utf8'), null) : null;
  return spec ? { payload, spec } : null;
}

/** The spec of a gauge or comparison. A preview writes it from the checked object (named for it); a master takes the file its preview wrote, which has that name for good. */
function objectSpec(ctx, root, shot, jobs, narration, { action, now }, opts) {
  if (opts.master === true && !opts.object) {
    const preview = now?.action === action ? previewOf(jobs, shot, action, now.key) : null;
    if (!preview) throw new AppError('shot_gone', 'The picture of this shot is gone, so it cannot be made full size.', { status: 409, hint: 'Make the shot again.' });
    const { payload, spec } = preview;
    // The preview spec is reused as it is, so the line must still be as long as it was made for (one frame is rounding).
    if (Math.abs(Math.round(secondsFor(opts.seconds, narration) * 30) - Math.round(spec.duration * 30)) > 1) throw new AppError('shot_obsolete', 'The line is a different length now, so this shot cannot be made full size.', { status: 409, hint: 'Make the shot again.' });
    return { projectDir: payload.projectDir, specFile: payload.specFile, spec, key: now.key };
  }
  const { object: checked } = opts;
  if (!checked?.ok || checked.object.type !== action) throw invalid('This 3D shot has no checked number to show.');
  const { spec, files } = specFromLine({ line: { lineId: shot.lineId, narration }, timing: { seconds: secondsFor(opts.seconds, narration) }, action, object: checked.object, ...(checked.crop ? { crop: { key: checked.key, marks: checked.crop.marks } } : {}) });
  const written = writeShotSpec({ root, contentId: shot.contentId, lineId: shot.lineId, specName: specNameOf(shot.textHash, action, checked.key), spec, files, crop: checked.crop?.bytes, templateDir: ctx.objectTemplates });
  return { ...written, spec, key: checked.key };
}

function start(ctx, shot, opts = {}) {
  const root = ctx.reelsRoot ?? reelsProjectsRoot();
  const jobs = threeDJobs(ctx.db, shot.contentId, { root });
  const active = jobOf(jobs, shot);
  if (active && ACTIVE.includes(active.status)) {
    throw new AppError('shot_job_exists', 'This shot is already being made.', { status: 409, hint: 'Wait for it to finish.', details: { jobId: active.id } });
  }
  const narration = narrationOf(ctx.db, shot);
  const pick = chosen(ctx, jobs, shot, narration, opts); // his choice; not said (a master, "Make the rest"): the one the line has
  const { action } = pick;
  const isObject = OBJECT_ACTIONS.includes(action);
  const { spec, projectDir, specFile, key } = isObject ? objectSpec(ctx, root, shot, jobs, narration, pick, opts) : plainSpec(root, shot, jobs, narration, pick, opts);
  const master = opts.master === true; // the full-size shot: no range, and one attempt (a failed one is not run again by itself)
  // A master keeps the hash and the length of the spec it is made from: the next start of this line rewrites the same spec file, and saving must use these.
  const made = master ? { specSha256: sha256(fs.readFileSync(specFile)), specSeconds: spec.duration } : { range: { start: 0, end: spec.duration } };
  const payload = { projectDir, specFile, mode: master ? 'master' : 'preview', contentId: shot.contentId, disclosureProfile: DISCLOSURE, ...made, ...(isObject ? { object: { type: action, key } } : {}) };
  try {
    const job = enqueueEngineJob(ctx.db, payload, master ? { maxAttempts: 1 } : undefined);
    return Object.freeze({ runRef: job.id, state: 'queued', job });
  } catch (err) {
    if (err?.code !== 'engine_queue_full') throw err;
    return Object.freeze({ runRef: null, state: 'wait', job: null, wait: Object.freeze({ message: cleanText(err.message), fix: cleanText(err.hint) }) });
  }
}

/**
 * The spec of a Word, Repair or object shot, written for the words of the line. A full-size shot keeps the word or object its preview showed, and a Word
 * shot made before keeps its word when the line has no name to give now (his choice of then, not a refusal).
 */
function plainSpec(root, shot, jobs, narration, { action, objects, model }, opts) {
  const shown = previewOf(jobs, shot, action, null)?.spec.beats?.[0]?.params; // read before the file is written again
  const full = opts.master === true;
  const kept = action === 'word' && (full || !titleWord(narration)) ? shown?.hero : undefined;
  const thing = (full ? shown?.object : null) ?? model;
  if (action === 'object' && !objects.includes(thing)) throw invalid('This line has no 3D object to show.');
  const { spec, files } = specFromLine({
    line: { lineId: shot.lineId, narration },
    timing: { seconds: secondsFor(opts.seconds, narration) },
    ...(action === 'word' ? {} : { action }),
    ...(action === 'object' ? { model: thing } : {}),
    ...(kept ? { word: kept } : {}),
  });
  return { spec, ...writeShotSpec({ root, contentId: shot.contentId, lineId: shot.lineId, specName: specNameOf(shot.textHash, action), spec, files }) };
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
