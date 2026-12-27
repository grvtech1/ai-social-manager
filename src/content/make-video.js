// The finished video of the version he has now: what is missing for it, and the one start of exactly that. "Next: Check" in Edit and the button
// on Check both come here, so the same press twice starts one thing, and a press after something failed is a new try.
import fs from 'node:fs';
import { conflict } from '../core/errors.js';
import { enqueue } from '../jobs/queue.js';
import { beforeFirstJoin, editorSource } from './editor-source.js';
import { assertReelFile, finishedReelOf, retryKeptReel } from './finished-reel.js';
import { askFull, queuePicture, queueTakesJoin, queueVoiceJoin } from './make-queue.js';
import { activeJobs, cloudBatch } from './making.js';
import { holdIfWaiting, waitingFor } from './presenter-actions.js';
import { presenterMode } from './presenter.js';
import { isRecordingOrigin } from './recording-origin.js';
import { canTransition } from './states.js';
import { currentVersion, getItem, latestRender } from './store.js';
import { WORKING_NOW } from './working.js';

const READY = Object.freeze({ make: 'ready', started: false });
const CHANGE_FIRST = 'Edit the script first (that creates a new version to review) if you want to change it.';
// The app's own render only says that it skips such a video: Make has the button that makes it.
const ANIMATED = 'the animated presenter, which is started on Make';
// Work that changes the video itself: the finished video is made after it, never beside it.
const CHANGES_IT = "('content.regenerate', 'takes.plan', 'takes.from_recording', 'content.storyboard')";

const mayBeMade = (state) => state === 'rendered' || canTransition(state, 'rendered');
/** The finished file of this version, or null. */
function finished(db, version) {
  const render = latestRender(db, version.id);
  return render?.video_path && fs.existsSync(render.video_path) ? render : null;
}
const isChecked = (db, render) => Boolean(db.get('SELECT 1 FROM qc_reports WHERE render_id = ?', render.id));

/** The takes of this version still have to be joined: Edit asked for the join and its clip is not there, or nothing was joined before. */
const needsJoin = (db, version) => !editorSource(db, version.content_id, version.id)
  && (Boolean(db.get("SELECT 1 FROM jobs WHERE type = 'takes.join' AND json_extract(payload_json, '$.editorVersionId') = ?", version.id))
    || (beforeFirstJoin(version.package) && version.package.takePlan.points.some((p) => p.takeId)));

/**
 * Starts the first thing `version` still needs: the join of his takes (`join`: the caller knows they need one), else the join of the voice takes
 * he picked, else its picture; or nothing while it waits for him. `full`: the finished video, not the older look's quick copy, comes of it.
 */
export function startNext(db, settings, version, { join, full = false }) {
  const { id, content_id: contentId } = version;
  const now = (make) => (full ? { make, started: true } : {});
  if (join) return { job: queueTakesJoin(db, contentId, id, full), rejoining: true, ...now('join') };
  if (version.package.voice?.pickedSeeds?.length) return { job: queueVoiceJoin(db, contentId, id, full), voiceJoin: true, ...now('voice') };
  if (full && presenterMode(version.package) === 'animated') return { job: null, waitingFor: ANIMATED };
  // The quick copy does not ask for his OK of the picture plan; the finished video does.
  const wait = full || waitingFor(db, settings, contentId, version.package) ? holdIfWaiting(db, settings, contentId) : null;
  if (wait) return { job: null, waitingFor: wait };
  return { job: queuePicture(db, contentId, id, full), ...now('video') };
}

/** What makes this version already: { make, started: false }, or null. A join of the older look goes on to the finished video now. */
function running(db, version) {
  const [job] = activeJobs(db, version);
  if (job?.payload.editorVersionId || job?.step === 'voice') askFull(db, job.id);
  if (job) return { make: job.step === 'check' ? 'video' : job.step, started: false };
  return cloudBatch(db, version) ? { make: 'video', started: false } : null;
}

/** A file made outside the app is the video: its copy is made when that is all that is missing. Never an app video in its place. */
function keptReel(db, contentId, version) {
  const reel = finishedReelOf(db, version.id);
  if (!reel) return null;
  assertReelFile(reel);
  return retryKeptReel(db, contentId);
}

function assertCanBeMade(db, contentId, version) {
  const { state } = getItem(db, contentId);
  if (!version) throw conflict('There is no script yet');
  if (!mayBeMade(state)) throw conflict(`This video is ${state}`, CHANGE_FIRST);
  const { package: pkg } = version;
  if (isRecordingOrigin(pkg) && !pkg.takePlan && !pkg.presenter?.assetId) throw conflict('This video has no recording with words yet', 'Record it first. The app writes down what you say.');
}

/** Starts the first thing that is missing, in one step with the look at what is there. */
function startMissing(db, settings, contentId) {
  const version = currentVersion(db, contentId);
  assertCanBeMade(db, contentId, version);
  if (db.get(`SELECT 1 FROM jobs WHERE status IN ('queued', 'running', 'paused') AND type IN ${CHANGES_IT} AND json_extract(payload_json, '$.contentId') = ?`, contentId)) throw conflict(WORKING_NOW);
  const now = running(db, version);
  if (now) return now;
  const copy = keptReel(db, contentId, version);
  if (copy) return { make: 'video', started: true, job: copy };
  const render = finished(db, version);
  if (render && isChecked(db, render)) return READY;
  if (render) return { make: 'video', started: true, job: enqueue(db, { type: 'content.qc', payload: { contentId }, idempotencyKey: `qc:${render.id}`, maxAttempts: 2, allowRepeat: true }) };
  return startNext(db, settings, version, { join: needsJoin(db, version), full: true });
}

/** { make: 'join' | 'voice' | 'video' | 'ready', started, job? }: what was started, what runs already, or that the finished video is there. */
export function makeVideo(db, settings, contentId) {
  const next = db.tx(() => startMissing(db, settings, contentId));
  if (next.waitingFor) throw conflict(`This video waits for ${next.waitingFor}`);
  return next;
}

/** "Next: Check" on a draft he did not change: the same, but what waits for him, or may not be made now (approved, posted), is no refusal: Edit goes on to its page. */
export function makeUnchanged(db, settings, contentId) {
  if (mayBeMade(getItem(db, contentId).state)) return db.tx(() => startMissing(db, settings, contentId));
  return finished(db, currentVersion(db, contentId)) ? READY : {};
}
