// What the app does now to make the finished video of the version a video has, what is done and what is still missing: the one place that knows. Read
// only. make-video.js asks it before it starts anything; the screens get `makingOf` with the video (GET /api/content/:id).
import fs from 'node:fs';
import { activeVoiceRun } from '../cloud/voice-runs.js';
import { redactString } from '../core/logger.js';
import { getOps } from '../core/settings.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { parseJson } from '../core/util.js';
import { PUBLISH_LANE_TYPES, SIDE_LANE_TYPES } from '../jobs/publish-lane.js';
import { queuePosition } from '../jobs/queue-position.js';
import { findNarrationAsset, narrationFingerprint } from '../media/tts-indicf5.js';
import { beforeFirstJoin, editorSource } from './editor-source.js';
import { finishedReelOf } from './finished-reel.js';
import { lineVoiceKind, storedVoiceMatches } from './line-edit-voice.js';
import { aboutSeconds, videoSeconds } from './making-times.js';
import { planHeldFor, waitingFor } from './presenter-actions.js';
import { presenterMode } from './presenter.js';
import { isRecordingOrigin } from './recording-origin.js';
import { canTransition } from './states.js';
import { currentVersion, getItem, latestRender } from './store.js';
import { takeCount } from './takes-job.js';

/** The jobs that make a video, each with its step. */
const STEP_OF = Object.freeze({ 'takes.join': 'join', 'voice.candidates.join': 'voice', 'content.render': 'video', 'content.qc': 'check' });
// Work that changes the video itself: the finished video is made after it, never beside it.
const CHANGES_IT = Object.freeze(['content.script', 'content.regenerate', 'content.storyboard', 'takes.plan', 'takes.from_recording']);
const OTHER_LANES = Object.freeze([...PUBLISH_LANE_TYPES, ...SIDE_LANE_TYPES]);
const NOT_WRITTEN = Object.freeze(['idea', 'researched']);
const WHY_MAX = 300;

const waits = (job) => job.status === 'queued' || job.status === 'paused';
const isActive = (job) => waits(job) || job.status === 'running';

/** A join names its version. Any other job makes the version he has when it starts, so one that started before this version was saved is not its own. */
const isOf = (job, version) => (job.payload.editorVersionId
  ? job.payload.editorVersionId === version.id
  : waits(job) || (job.started_at ?? job.created_at) >= version.created_at);

/** Every job of this video, in the order they were asked: the job rows, each with its payload, its result and, when it makes the video, its step. */
const jobsOf = (db, contentId) => db.all("SELECT * FROM jobs WHERE json_extract(payload_json, '$.contentId') = ? ORDER BY rowid", contentId)
  .map(({ payload_json: payload, result_json: result, ...job }) => ({ ...job, payload: parseJson(payload, {}), result: parseJson(result, null), step: STEP_OF[job.type] }));

/** The cloud batch that makes this version, or null. Its jobs name only the batch; once it was sent it names the version it was sent with. */
function cloudBatch(db, version) {
  const holds = (batch) => parseJson(batch.content_ids_json, []).includes(version.content_id)
    && [undefined, version.id].includes(parseJson(batch.sent_json, []).find((s) => s.contentId === version.content_id)?.versionId);
  return db.all("SELECT * FROM cloud_batches WHERE status NOT IN ('done', 'failed') ORDER BY rowid DESC").find(holds) ?? null;
}

export const mayBeMade = (state) => state === 'rendered' || canTransition(state, 'rendered');

/** The finished file of this version, or null. */
export function finishedRender(db, version) {
  const render = latestRender(db, version.id);
  return render?.video_path && fs.existsSync(render.video_path) ? render : null;
}

/**
 * What there is of `version` (null: no script yet) and what runs for it:
 *   changing, hearing: the type of the job that changes the video, or writes down his words, now (or null);
 *   job: the one that makes this version now, last: the newest one that did, batch: its cloud batch (each null when there is none);
 *   render: its finished file, checked: that file has its checks; joined: it is made of his takes joined for it, clip: that joined clip; picked: its voice is the takes he picked.
 */
export function factsOf(db, contentId, version) {
  const jobs = jobsOf(db, contentId);
  const active = (types) => jobs.filter((j) => isActive(j) && types.includes(j.type)).sort((x, y) => waits(x) - waits(y))[0]?.type ?? null; // what runs first, then what waits
  const work = { changing: active(CHANGES_IT), hearing: active(['takes.transcribe']) };
  if (!version) return work;
  const mine = jobs.filter((j) => j.step && isOf(j, version));
  const render = finishedRender(db, version);
  return {
    ...work, job: mine.find(isActive) ?? null, last: mine.at(-1) ?? null, batch: cloudBatch(db, version),
    render, checked: Boolean(render && db.get('SELECT 1 FROM qc_reports WHERE render_id = ?', render.id)),
    joined: mine.some((j) => j.payload.editorVersionId) || (beforeFirstJoin(version.package) && version.package.takePlan.points.some((p) => p.takeId)),
    clip: editorSource(db, contentId, version.id),
    picked: jobs.some((j) => j.type === 'voice.candidates.join' && j.result?.versionId === version.id),
  };
}

/** No voice that was made before says these words (the same look as the render's own). */
const noVoice = (db, contentId, pkg) => (pkg.voice?.narrationAssetId
  ? !storedVoiceMatches(db, contentId, pkg, pkg.scenes)
  : !findNarrationAsset(db, contentId, narrationFingerprint(pkg.scenes)).asset);

/**
 * What must come before the video can be made, or null: 'script', 'recording', 'words' (of his recording), 'clip' (his photo or avatar clip), 'plan'
 * (his OK of it), 'voice' (a new one), 'animated' (its presenter is started on Make).
 */
export function needOf(db, settings, contentId, version) {
  if (!version) return 'script';
  const pkg = version.package;
  if (isRecordingOrigin(pkg) && !pkg.takePlan && !pkg.presenter?.assetId) return takeCount(db, contentId) ? 'words' : 'recording';
  if (version.created_by === 'import' || finishedReelOf(db, version.id)) return null; // its file is the video
  if (waitingFor(db, settings, contentId, pkg)) return ['photo', 'avatar'].includes(presenterMode(pkg)) ? 'clip' : 'recording';
  if (planHeldFor(db, settings, contentId, pkg)) return 'plan';
  const voice = lineVoiceKind(db, settings, contentId, pkg, version);
  if (voice === 'animated') return 'animated';
  return voice === 'stored' && !pkg.voice?.pickedSeeds?.length && noVoice(db, contentId, pkg) ? 'voice' : null;
}

/** The app is at work on the very thing that is missing: the type of that work, or null. */
const comingNow = (db, contentId, needs, facts) => (needs === 'words' ? facts.hearing : needs === 'voice' && activeVoiceRun(db, contentId) ? 'voice.run' : null);

const secondsSince = (iso, now) => Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
const plainWhy = (text) => (text ? stripAbsPaths(redactString(String(text))).slice(0, WHY_MAX) : null);

const jobStands = (job, now) => ({
  running: () => ({ state: 'running', seconds: secondsSince(job.started_at, now) }),
  queued: () => ({ state: 'waiting', again: job.attempts > 0 }),
  paused: () => ({ state: 'held', why: plainWhy(job.last_error) }),
  failed: () => ({ state: 'failed', why: plainWhy(job.last_error) }),
}[job.status]());
const batchStands = (batch, now) => (batch.status.startsWith('collecting') ? { state: 'waiting' } : { state: 'running', seconds: secondsSince(batch.submitted_at ?? batch.created_at, now) });

/** Where the work stands: { step, state: 'running' | 'waiting' | 'held' | 'failed', ... }, or null when nothing runs and nothing failed. */
function standsAt({ job, batch, last, render, checked }, now) {
  if (job) return { step: job.step, ...jobStands(job, now) };
  if (batch) return { step: 'video', ...batchStands(batch, now) };
  if (last?.status === 'failed') return { step: last.step, ...jobStands(last, now) };
  return render && !checked ? { step: 'check', state: 'failed', why: null } : null;
}

/** The steps of this version in order, each with its state; `about`: how long one that is not done takes (null: nothing here can tell). */
function stepsOf(db, version, facts, stands, seconds) {
  const pkg = version.package;
  const edited = isRecordingOrigin(pkg) || pkg.takePlan?.engine === 'lines';
  const done = { edit: true, script: true, join: Boolean(facts.clip), voice: facts.picked, video: Boolean(facts.render), check: facts.checked };
  const own = { join: facts.joined, voice: facts.picked || pkg.voice?.pickedSeeds?.length }; // the two that not every video has
  const ids = [edited ? 'edit' : 'script', ...['join', 'voice'].filter((id) => own[id] || stands?.step === id), 'video', 'check'];
  const at = stands ? ids.indexOf(stands.step) : -1;
  const later = (id) => ({ id, state: 'later', about: id === 'video' && facts.batch ? null : aboutSeconds(db, id, seconds) });
  return ids.map((id, k) => {
    if (at >= 0 ? k < at : done[id]) return { id, state: 'done' };
    const { step: _step, ...now } = k === at ? stands : {};
    return { ...later(id), ...now };
  });
}

/** How many jobs of the app the one worker takes before this one: a post or a reply goes out beside it. */
const aheadOf = (db, job) => (job?.status === 'queued' ? queuePosition(db, job.id).ahead.filter((j) => !OTHER_LANES.includes(j.type)).length : 0);

/**
 * What the screens say about the finished video of the version he has. null: it is not to be made now (approved, posted, turned down or stopped).
 *   { state: 'making' | 'made' | 'failed' | 'notMade', steps, seconds (how long the video is), where: 'laptop' | 'kaggle', ahead,
 *     paused (all background work), stop: the job he can take back, or null }
 *   { state: 'busy', doing: the type of the work that comes first } | { state: 'needs', needs: what he must do first (needOf) }
 */
export function makingOf(db, settings, contentId, now = Date.now()) {
  const { state } = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  if (version ? !mayBeMade(state) : !NOT_WRITTEN.includes(state)) return null;
  const facts = factsOf(db, contentId, version);
  const going = Boolean(facts.job || facts.batch);
  if (facts.changing && !going) return { state: 'busy', doing: facts.changing };
  const made = Boolean(facts.checked) && facts.last?.status !== 'failed';
  const needs = going || made ? null : needOf(db, settings, contentId, version);
  if (needs) {
    const coming = comingNow(db, contentId, needs, facts);
    return coming ? { state: 'busy', doing: coming } : { state: 'needs', needs };
  }
  const stands = standsAt(facts, now);
  const seconds = videoSeconds(db, settings, version.package, facts);
  return {
    state: going ? 'making' : made ? 'made' : stands ? 'failed' : 'notMade',
    steps: stepsOf(db, version, facts, stands, seconds),
    seconds, where: facts.batch ? 'kaggle' : 'laptop', ahead: aheadOf(db, facts.job), paused: getOps(db).paused.worker === true,
    stop: facts.job && waits(facts.job) && ['join', 'video'].includes(facts.job.step) ? facts.job.id : null, // a voice job is not taken back (queue.js cancelJob)
  };
}
