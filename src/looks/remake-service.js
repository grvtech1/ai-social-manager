// "Make it again" for one shot (P1D D3): what POST /api/content/:id/shots/:lineId/remake does. The checks run in a fixed order and
// each refusal says what to do. Your face and Text card are ready at once (no job, no cost); Real screen queues one shot.render job.
// Nothing here adds a version, changes a look, takes an approval back or records a pick: a remake only adds a job row.
//   remakeShot(ctx, contentId, lineId, { look?, action? }, { checks, deps }) -> { status: 200 | 202, data: { shot, job } }
//   masterShot(ctx, contentId, lineId, { versionId }, { checks, deps }) -> the same, for the full-size picture of a 3D shot (see below)
// 404 unknown video or line; 409 not_make_video / no script, no_look, look_unavailable, shot_job_exists, shot_queue_full, remake_cap, clip_limit (a third AI clip line), clip_run_active (one AI clip at a time),
// capture_required (a demo step with no proof of its own), plays_recording (Real screen on a line that plays his recording).
import { AppError, conflict, notFound } from '../core/errors.js';
import { currentVersion } from '../content/store.js';
import { clipLinesOf, clipRunCounts } from './clip-rows.js';
import { CLIPS_PER_MIX, REMAKES_PER_VIDEO, WAITING_PER_VIDEO } from './limits.js';
import { unsupportedMessage } from './apply-looks.js';
import { CAPTURE_REQUIRED, lineEvidence } from './line-evidence.js';
import { lineTiming } from './line-seconds.js';
import { voiceOf } from './make-voice.js';
import { readEnvironment } from './make-state.js';
import { assertSeenVersion, scriptVersion } from './mix-service.js';
import { looksView } from './service.js';
import { adapterFor, shotStatus, startShot } from './shot-render.js';
import { blocksLook, shotBlocks } from './shot-blocks.js';
import { lineHash } from './text-hash.js';
import { OBJECT_ACTIONS, threeDJobs } from './three-d-jobs.js';
import { provePageObject } from '../reels/object-page.js';
import { objectTemplatesThere } from '../reels/write-spec.js';

const OWN = "type = 'shot.render' AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.contentId') END = ?";
const VERSION = "CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.versionId') END = ?";

const refuse = (code, message, hint, details = null) => new AppError(code, message, { status: 409, hint, details });

function unavailable(look, entry) {
  const reason = entry.reason || 'This look cannot be made now.';
  const fix = entry.fix || 'Choose another look.';
  return refuse('look_unavailable', reason, fix, { look, reason, fix });
}

/** The jobs and counts the rules need, read in one place. */
function load(db, shot) {
  const own = [shot.contentId];
  const active = db.get(
    `SELECT id FROM jobs WHERE ${OWN} AND ${VERSION} AND status IN ('queued', 'running', 'paused')
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineId') END = ?
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.look') END = ? LIMIT 1`,
    ...own, shot.versionId, shot.lineId, shot.look,
  );
  const paper = (more) => db.get(`SELECT COUNT(*) AS n FROM riso_steps WHERE kind = 'stills' AND input_key = ?${more}`, `content:${shot.versionId}`).n; // the Paper runs of this script version
  const waiting = db.get(`SELECT COUNT(*) AS n FROM jobs WHERE ${OWN} AND status IN ('queued', 'running')`, ...own).n + paper(" AND status IN ('queued', 'running')");
  const remade = db.get(`SELECT COUNT(*) AS n FROM jobs WHERE ${OWN} AND ${VERSION} AND (status != 'cancelled' OR started_at IS NOT NULL)`, ...own, shot.versionId).n
    + paper(" AND status != 'cancelled'");
  const clips = clipRunCounts(db, { contentId: shot.contentId, versionId: shot.versionId }); // AI clip runs share the two caps
  return withThreeD(db, shot, { active, waiting: waiting + clips.waiting, remade: remade + clips.made });
}

/**
 * The 3D previews of this video (engine.reels jobs) count like shot jobs: a job made since this version of the script was written is of this version.
 * A full-size shot (a master) is not made again, so it is not counted in the waiting or remade caps; but a line has one active job in either mode.
 */
function withThreeD(db, shot, { active, waiting, remade }) {
  const since = db.get('SELECT created_at FROM content_versions WHERE id = ?', shot.versionId)?.created_at ?? '';
  const jobs = threeDJobs(db, shot.contentId).map((j) => ({ ...j, ...j.row, mode: j.mode }));
  const heavy = jobs.filter((j) => j.mode === 'preview');
  const activeThree = shot.look === '3d' ? jobs.find((j) => j.lineId === shot.lineId && ['queued', 'running', 'paused'].includes(j.status)) : null;
  return {
    active: active ?? activeThree,
    waiting: waiting + heavy.filter((j) => j.status === 'queued' || j.status === 'running').length,
    remade: remade + heavy.filter((j) => j.created_at >= since && (j.status !== 'cancelled' || j.started_at)).length,
  };
}

/** True when this script version's Paper run waits or runs, and its job too: a Paper press then only joins it (riso.js reuses it). */
const paperRunLive = (db, shot) => Boolean(db.get(
  `SELECT s.id FROM riso_steps s JOIN jobs j ON j.id = s.job_id
   WHERE s.kind = 'stills' AND s.input_key = ? AND s.status IN ('queued', 'running', 'paused') AND j.status IN ('queued', 'running', 'paused') LIMIT 1`,
  `content:${shot.versionId}`,
));

function assertRoom(db, shot) {
  const { active, waiting, remade } = load(db, shot);
  if (active) throw refuse('shot_job_exists', 'This shot is already being made.', 'Wait for it to finish.', { jobId: active.id });
  if (shot.look === 'riso' && paperRunLive(db, shot)) return; // joining the run already counted adds nothing to wait for or to remake
  if (waiting >= WAITING_PER_VIDEO) throw refuse('shot_queue_full', `${WAITING_PER_VIDEO} shots of this video are waiting already.`, 'Wait for one to finish, then make this shot again.');
  if (remade >= REMAKES_PER_VIDEO) throw refuse('remake_cap', `You have made ${REMAKES_PER_VIDEO} shots again for this video.`, 'Open Post with the shots you have.');
}

/** A video has at most CLIPS_PER_MIX AI clips (the same number as one "Mix looks for me" may plan): a new clip line is refused past it. */
function assertClipRoom(db, shot, { pkg, n }) {
  const lines = clipLinesOf(db, { contentId: shot.contentId, versionId: shot.versionId, pkg });
  if (lines.has(shot.lineId) || lines.size < CLIPS_PER_MIX) return;
  throw refuse('clip_limit', `This video can have at most ${CLIPS_PER_MIX} AI clips. Choose another look for shot ${n}.`, 'Pick another look for this shot, or make one of the clips again.', { shot: n });
}

/**
 * True when this line was made in this look before (in any version of the script): a job that ran or is not cancelled. The first make
 * may use the picture the line already shows; a make again must capture the page anew.
 */
function madeBefore(db, shot) {
  return Boolean(db.get(
    `SELECT id FROM jobs WHERE ${OWN}
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineId') END = ?
     AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.look') END = ?
     AND (status != 'cancelled' OR started_at IS NOT NULL) LIMIT 1`,
    shot.contentId, shot.lineId, shot.look,
  ));
}

export const CAPTURE_MESSAGE = (n) => `Capture required. Shot ${n} is a step of a demo with no page or recording of its own.`;
export const CAPTURE_HINT = 'Add its page or recording on the Script page, or pick another look for this shot.';
export const RECORDING_HINT = 'Add it again on the Script page, or pick another look for this shot.';

/**
 * A demo step waiting for its proof gets no shot in any look (nothing is made in its place, nothing is borrowed). A line that plays
 * his recording has nothing to make in Real screen: the recording goes in as it is, and no page is captured instead.
 */
function assertProof(proof, { look, n }) {
  if (proof?.status === CAPTURE_REQUIRED) throw refuse('capture_required', CAPTURE_MESSAGE(n), CAPTURE_HINT, { shot: n });
  if (look === 'screen' && proof?.kind === 'recording' && !proof.onDisk) {
    throw refuse('recording_missing', `Shot ${n}'s screen recording is not on this PC any more.`, RECORDING_HINT, { shot: n });
  }
  if (look === 'screen' && proof?.kind === 'recording') {
    throw refuse('plays_recording', `Shot ${n} plays your screen recording, so there is nothing to make.`, 'It goes into the video as it is.', { shot: n });
  }
}

/**
 * The checks above awaited the PC checks: the line and the version read before them must still be the ones there now (another tab
 * may have picked a look or mixed meanwhile), else no shot is made for a look the line no longer has. Nothing awaits after this.
 */
function assertUnmovedLine(ctx, contentId, { line, versionId }) {
  const now = looksView(ctx, contentId, { canWrite: true }).lines.find((l) => l.lineId === line.lineId);
  if (currentVersion(ctx.db, contentId)?.id !== versionId || now?.rev !== line.rev || now?.look !== line.look) {
    throw conflict('This shot changed while it was checked. Reload.', 'Reload the page to see the latest looks.');
  }
}

const summary = (db, shot) => {
  const { state, position, ahead } = shotStatus(db, shot);
  return { lineId: shot.lineId, look: shot.look, state, position, ahead };
};

/**
 * A remake starts a NEW run, so a line whose look the video can never show (shot-blocks.js: his own media, the opening of a face-first video) is refused with the sentence
 * Apply says (409 look_unsupported), before the PC is asked about the look. Unlike Apply it has no exemption for a clip or page the saved video already shows: whatever a new
 * run makes would be ignored by the render in the same two places. proof = line-evidence.js's entry (the wording says "a screen recording" for a recording).
 */
function assertShowable(pkg, settings, line, look, proof) {
  const block = blocksLook(look) ? shotBlocks(pkg, settings)[line.lineId] : null;
  if (block) throw refuse('look_unsupported', unsupportedMessage([{ lineId: line.lineId, n: line.n, look, block, evidence: proof }]), null, { shots: [line.n] });
}

/** A gauge or comparison (P10 E1): the engine copy must have its templates, the line must be 3D, and the object must be proven on this video's own captured page, before any job or file exists. */
async function checkedObject(ctx, { contentId, pkg, look, body }) {
  if (!OBJECT_ACTIONS.includes(body.action)) return null;
  if (look !== '3d') throw refuse('look_not_3d', 'Only a 3D shot can show a gauge or a comparison.', 'Pick the 3D look for this shot first.');
  if (!objectTemplatesThere(ctx.objectTemplates)) throw refuse('object_shots_not_ready', 'Gauge and comparison shots are not ready in this version yet.', 'Use Word or Repair for now.');
  const proof = await provePageObject({ db: ctx.db, contentId, pkg, input: body.object, cropper: ctx.objectCropper });
  if (!proof.ok || proof.object.type !== body.action) throw refuse('source_needed', 'Source needed', 'Pick a number that is written on the source page, with its sign and unit.', { reason: proof.reason ?? 'incomplete' });
  return proof;
}

export async function remakeShot(ctx, contentId, lineId, body, { checks, deps }) {
  const { db } = ctx;
  scriptVersion(db, contentId);
  const { view, pkg, versionId, availability } = await readEnvironment(ctx, contentId, { canWrite: true, checks, deps });
  const index = view.lines.findIndex((l) => l.lineId === lineId);
  if (index < 0) throw notFound('Shot');
  const line = view.lines[index];
  assertUnmovedLine(ctx, contentId, { line, versionId });
  const look = body.look ?? line.look;
  if (!look) throw refuse('no_look', 'This shot has no look yet.', 'Pick a look for it, or press Mix looks for me.');
  const proof = lineEvidence(db, { contentId, pkg, lines: view.lines }).get(lineId);
  assertShowable(pkg, ctx.settings, line, look, proof);
  const adapter = adapterFor(look);
  const entry = adapter ? adapter.available({ availability }) : { available: false, reason: 'This look is not known.', fix: 'Choose one of the looks in the list.' };
  if (entry.available !== true) throw unavailable(look, entry);
  // The version the screen showed, checked after the awaited reads and again where the job is queued.
  assertSeenVersion(currentVersion(db, contentId), body.versionId);
  assertProof(proof, { look, n: line.n });
  const object = await checkedObject(ctx, { contentId, pkg, look, body });
  const shot = { contentId, versionId: body.versionId, lineId, look, textHash: lineHash(line.narration) };
  if (adapter.instant) {
    const started = startShot(ctx, shot);
    return { status: 200, data: { shot: { lineId, look, state: started.state, position: null, ahead: [] }, job: null } };
  }
  return db.tx(() => {
    assertSeenVersion(currentVersion(db, contentId), body.versionId);
    if (object) assertUnmovedLine(ctx, contentId, { line, versionId }); // the page check awaited: the line may have moved meanwhile
    assertRoom(db, shot);
    if (look === 'clip') assertClipRoom(db, shot, { pkg, n: line.n });
    // The length the board shows for this line (measured voice, else script pace): the same one the 3D length check and freshness use.
    const { seconds } = lineTiming(view, voiceOf(db, ctx.dataDir, contentId, pkg), index);
    const started = startShot(ctx, shot, { seconds, fresh: madeBefore(db, shot), written: body.shot ?? null, action: body.action, ...(object ? { object } : {}) }); // action: a 3D shot only (Word, Repair, or a checked gauge or comparison)
    // The engine's queue is full (3D): a wait, not a failure. Nothing was queued; the same press may be tried again.
    if (!started.job) return { status: 200, data: { shot: { lineId, look, state: started.state, position: null, ahead: [] }, job: null, wait: started.wait } };
    return { status: 202, data: { shot: summary(db, shot), job: { id: started.job.id, status: started.job.status } } };
  });
}

/**
 * The full-size picture (a master) of a 3D shot: what POST /api/content/:id/shots/:lineId/master does (P06 C1). The checks of "Make it again" that apply
 * (the line and the version are the ones the screen showed, the 3D look can be made now), then one engine.reels job in master mode. The rules of a remake that
 * count shots (the waiting and the made-again caps) do not apply: a master is not a shot made again. A line still has one active job in either mode
 * (shot_job_exists). Returns the same { status, data } as remakeShot; `shot` is the MASTER's own state.
 */
export async function masterShot(ctx, contentId, lineId, body, { checks, deps }) {
  const { db } = ctx;
  scriptVersion(db, contentId);
  const { view, pkg, versionId, availability } = await readEnvironment(ctx, contentId, { canWrite: true, checks, deps });
  const index = view.lines.findIndex((l) => l.lineId === lineId);
  if (index < 0) throw notFound('Shot');
  const line = view.lines[index];
  assertUnmovedLine(ctx, contentId, { line, versionId });
  if (line.look !== '3d') throw refuse('look_not_3d', 'Only a 3D shot can be made full size.', 'Pick the 3D look for this shot first.');
  const entry = adapterFor('3d').available({ availability });
  if (entry.available !== true) throw unavailable('3d', entry);
  assertSeenVersion(currentVersion(db, contentId), body.versionId);
  assertProof(lineEvidence(db, { contentId, pkg, lines: view.lines }).get(lineId), { look: '3d', n: line.n }); // a demo step with no proof of its own gets no shot, as in Make it again
  const shot = { contentId, versionId: body.versionId, lineId, look: '3d', textHash: lineHash(line.narration) };
  return db.tx(() => {
    assertSeenVersion(currentVersion(db, contentId), body.versionId);
    const { seconds } = lineTiming(view, voiceOf(db, ctx.dataDir, contentId, pkg), index); // the length the preview had: the same board length
    const started = startShot(ctx, shot, { seconds, master: true });
    if (!started.job) return { status: 200, data: { shot: { lineId, look: '3d', state: started.state, position: null, ahead: [] }, job: null, wait: started.wait } };
    const { state, position, ahead } = adapterFor('3d').status(db, shot, { mode: 'master' });
    return { status: 202, data: { shot: { lineId, look: '3d', state, position, ahead }, job: { id: started.job.id, status: started.job.status } } };
  });
}
