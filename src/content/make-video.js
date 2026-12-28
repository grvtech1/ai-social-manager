// The finished video of the version he has now: what is missing for it, and the one start of exactly that. "Next: Check" in Edit and the button
// on Check both come here, so the same press twice starts one thing, and a press after something failed is a new try.
import { conflict } from '../core/errors.js';
import { enqueue } from '../jobs/queue.js';
import { assertReelFile, finishedReelOf, retryKeptReel } from './finished-reel.js';
import { hearsFor } from './hears.js';
import { HOLD } from './hold-reasons.js';
import { askFull, fullFollows, queuePicture, queueTakesJoin, queueVoiceJoin } from './make-queue.js';
import { factsOf, finishedRender, mayBeMade, needOf } from './making.js';
import { holdIfWaiting, waitingFor } from './presenter-actions.js';
import { isRecordingOrigin } from './recording-origin.js';
import { canTransition, transition } from './states.js';
import { currentVersion, getItem } from './store.js';
import { WORKING_NOW } from './working.js';

const READY = Object.freeze({ make: 'ready', started: false });
const CHANGE_FIRST = 'Edit the script first (that creates a new version to review) if you want to change it.';
// Two things the app's own render would only stop at, in the words the other screens know: a voice for the new words, and the animated presenter.
const RENDER_STOPS = Object.freeze({ voice: HOLD.stored, animated: HOLD.animated });

/**
 * Starts the first thing `version` still needs: the join of his takes (`join`: the caller knows they need one), else the join of the voice takes
 * he picked, else its picture; or nothing while it waits for him. `full`: the finished video, not the older look's quick copy, comes of it.
 */
export function startNext(db, settings, version, { join, full = false }) {
  const { id, content_id: contentId } = version;
  const now = (make) => (full ? { make, started: true } : {});
  if (join) return { job: queueTakesJoin(db, contentId, id, full), rejoining: true, ...now('join') };
  if (version.package.voice?.pickedSeeds?.length) return { job: queueVoiceJoin(db, contentId, id, full), voiceJoin: true, ...now('voice') };
  // The quick copy does not ask for his OK of the picture plan; the finished video does.
  const wait = full || waitingFor(db, settings, contentId, version.package) ? holdIfWaiting(db, settings, contentId) : null;
  if (wait) return { job: null, waitingFor: wait };
  const stops = full && RENDER_STOPS[needOf(db, settings, contentId, version)];
  if (stops) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `Waiting for ${stops}`, contentId);
    return { job: null, waitingFor: stops };
  }
  return { job: queuePicture(db, contentId, id, full), ...now('video') };
}

/** What makes this version already: { make, started: false }, or null. A join of the older look goes on to the finished video now. */
function running(db, { job, batch }) {
  if (['join', 'voice'].includes(job?.step)) askFull(db, job.id);
  if (job) return { make: job.step === 'check' ? 'video' : job.step, started: false };
  return batch ? { make: 'video', started: false } : null;
}

/**
 * Runs a join. When one on the way to the finished video stops, the video was not made: it says so in every list, as when its picture stops
 * (media/render.js). A join for the older look's quick copy leaves the video as it was, and so does one of a version that is not his newest any more.
 */
export async function joining(db, contentId, versionId, keyOf, join) {
  try {
    return await join();
  } catch (err) {
    const { state, current_version_id: newest } = getItem(db, contentId);
    if (newest === versionId && fullFollows(db, keyOf(versionId)) && canTransition(state, 'failed')) transition(db, contentId, 'failed', { reason: `Joining the takes failed: ${String(err.message).slice(0, 160)}` });
    throw err;
  }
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

/** Starts the first thing that is missing, in one step with the look at what is there; nothing (working) while other work changes the video, or his edit waits for words (says). */
function startMissing(db, settings, contentId) {
  const version = currentVersion(db, contentId);
  assertCanBeMade(db, contentId, version);
  const facts = factsOf(db, contentId, version);
  const now = running(db, facts);
  if (now) return now;
  const { render, checked, last } = facts;
  const madeAgain = last?.step === 'video' && last.status === 'failed'; // "Make the video again" stopped: the older file is not what he asked for
  if (checked && !madeAgain) return READY;
  if (facts.changing) return { working: true };
  const says = hearsFor(db, settings, contentId, version, facts.hearing);
  if (says) return { working: true, says };
  const copy = keptReel(db, contentId, version);
  if (copy) return { make: 'video', started: true, job: copy };
  if (render && !madeAgain) return { make: 'video', started: true, job: enqueue(db, { type: 'content.qc', payload: { contentId }, idempotencyKey: `qc:${render.id}`, maxAttempts: 2, allowRepeat: true }) };
  return startNext(db, settings, version, { join: facts.joined && !facts.clip, full: true });
}

/** { make: 'join' | 'voice' | 'video' | 'ready', started, job? }: what was started, what runs already, or that the finished video is there. */
export function makeVideo(db, settings, contentId) {
  const next = db.tx(() => startMissing(db, settings, contentId));
  if (next.working) throw conflict(next.says ?? WORKING_NOW);
  if (next.waitingFor) throw conflict(`This video waits for ${next.waitingFor}`);
  return next;
}

/** "Next: Check" on a draft he did not change: the same, but what waits for him or for other work, or may not be made now (approved, posted), is no refusal: Edit goes on to its page. */
export function makeUnchanged(db, settings, contentId) {
  if (mayBeMade(getItem(db, contentId).state)) return db.tx(() => startMissing(db, settings, contentId));
  return finishedRender(db, currentVersion(db, contentId)) ? READY : {};
}
