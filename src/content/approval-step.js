// What happens after he approves a picture plan: ONE rule for every video the approval can start something for.
// nextStep(facts) says it; the plan's words (GET), the approve route and the runs that come back (fullai.next) all use it,
// and nothing else chooses between a new voice, AI clips and a render.
//   changed  the words or pictures changed after his OK: nothing starts, he looks at the plan again
//   failed   the run his OK waited for failed or was cancelled: the approval is taken back, nothing starts by itself
//   wait     a run is still going (or there is nothing to make clips from): nothing starts
//   voice    the voice for these words is made first (Kaggle, or this PC)
//   clips    points that may take an AI clip and have none, and no finished run tried them: asked for on Kaggle
//   render   the video is made with what is there
// One press starts one run; the approval remembers which (`storyboard.waiting`), and only that run's return goes on.
import { addVersion, currentVersion, getVersion } from './store.js';
import { holdForPlan, usesAppVoice, waitingFor } from './presenter-actions.js';
import { CLIPS_WAIT, PLAN_WAIT, planApproved } from './plan-approval.js';
import { ACTIVE, aiClipChoices, clipRuns, getClipRun, queueAiClips } from '../cloud/ai-clips.js';
import { AppError } from '../core/errors.js';
import { VOICE_RUN_ENGINES, activeVoiceRun, queueVoiceRun, voiceRunGoing } from '../cloud/voice-runs.js';
import { voiceOf } from '../looks/make-voice.js';
import { paths } from '../config.js';
import { enqueue } from '../jobs/queue.js';

const isPreview = (run) => run.tasks.some((t) => t?.preview === true);
const WAIT_WORDS = { voice: 'the new voice', clips: CLIPS_WAIT, visuals: 'visuals' };
const NO_SHOT = 'AI clips selected, but the storyboard has no eligible illustrative shot. Choose a literal shot, import a clip, or explicitly choose no AI clips.';

/** The points a finished run tried, for the words that are in the script now: a new script reuses the ids s1, s2 ... with other words, and nothing was tried for those. */
function triedBy(db, run, pkg) {
  const then = getVersion(db, run.version_id)?.package;
  const words = (p, id) => p?.scenes.find((s) => s.id === id)?.narration;
  return run.tasks.map((t) => t?.sceneId).filter((id) => then && words(then, id) !== undefined && words(then, id) === words(pkg, id));
}

/** The engine of a voice that is made in a separate run when the voice for these words is not there yet, else null (the render makes the others itself). */
export function voiceNeeded(db, contentId, pkg) {
  const engine = pkg.voice?.engine ?? pkg.fullAi?.voiceEngine;
  if (!VOICE_RUN_ENGINES.has(engine)) return null;
  const voice = voiceOf(db, paths.data, contentId, pkg);
  return voice.assetId && voice.matches ? null : engine;
}

/**
 * What the database says about this video's script, voice and clip runs (the input of nextStep). `wanted`: points an approval would ask a clip for.
 */
export function stepFacts(db, settings, contentId, pkg) {
  const clipsOn = Boolean(pkg.fullAi?.aiClipsEngine);
  const runs = clipRuns(db, contentId);
  const tried = new Set(runs.filter((r) => r.status === 'done' && !isPreview(r)).flatMap((r) => triedBy(db, r, pkg)));
  const points = clipsOn ? aiClipChoices(db, settings, contentId).points.filter((p) => p.suggested && !p.blocked) : [];
  const wanted = points.filter((p) => !tried.has(p.sceneId));
  const have = pkg.scenes.filter((s) => s.broll?.kind === 'ai').length;
  const voiceRun = activeVoiceRun(db, contentId);
  const clipRun = runs.find((r) => ACTIVE.includes(r.status));
  const appVoice = Boolean(pkg.fullAi) && usesAppVoice(db, settings, contentId, pkg);
  return {
    voiceEngine: appVoice ? voiceNeeded(db, contentId, pkg) : null,
    active: voiceRun ? { kind: 'voice', runId: voiceRun.id } : clipRun ? { kind: 'clips', runId: clipRun.id } : null,
    clipsOn,
    wanted,
    without: points.length - wanted.length,
    // Clips asked for and nothing came of it, nothing to ask for, nothing on any point: the video does not quietly go on without them.
    stuck: clipsOn && wanted.length === 0 && have === 0 && tried.size === 0,
    haveClips: have > 0 || tried.size > 0,
    askedBefore: runs.some((r) => !isPreview(r)),
  };
}

/** The one rule. `changed` and `failed` come only from a run that came back. */
export function nextStep(facts) {
  if (facts.changed) return 'changed';
  if (facts.failed) return 'failed';
  if (facts.active) return 'wait';
  if (facts.voiceEngine) return 'voice';
  if (facts.clipsOn && facts.wanted.length > 0) return 'clips';
  return facts.stuck ? 'wait' : 'render';
}

/** What a 'wait' waits for, in the words the plan and the answers use. */
export const waitWord = (facts) => WAIT_WORDS[facts.active?.kind ?? 'visuals'];

function remember(db, contentId, version, waiting) {
  const sb = version.package.storyboard;
  if (sb.waiting?.runId === waiting.runId && sb.waiting.kind === waiting.kind) return;
  addVersion(db, contentId, { ...version.package, storyboard: { ...sb, waiting } }, { createdBy: 'system', note: `Waiting for the ${waiting.kind} run`, actor: 'system' });
}

function startVoice(db, settings, secrets, contentId, version, facts) {
  try {
    const { runId } = queueVoiceRun(db, settings, secrets, { contentId, versionId: version.id, refAssetId: settings.production.voice.indicf5RefAssetId ?? null, engine: facts.voiceEngine });
    remember(db, contentId, version, { kind: 'voice', runId });
    return { queued: 'voice.run', step: 'voice' };
  } catch (err) {
    const reason = (err?.message ?? String(err)).slice(0, 200);
    takeBack(db, contentId, version, { kind: 'voice', runId: 'none' }, `The new voice could not start: ${reason}. Approve the picture plan again to try once more.`);
    return { queued: null, step: 'voice', waitingFor: WAIT_WORDS.voice, error: reason, tookBack: true };
  }
}

function startClips(db, settings, secrets, contentId, version, facts, log) {
  try {
    const run = queueAiClips(db, settings, secrets, contentId, facts.wanted.map((p) => ({ sceneId: p.sceneId, shot: p.shot ?? '' })), { engine: version.package.fullAi.aiClipsEngine });
    remember(db, contentId, version, { kind: 'clips', runId: run.id });
    return { queued: 'aiclips.dispatch', step: 'clips' };
  } catch (err) {
    // A failed clip request is not permission to replace the promised visual with an ordinary card.
    const reason = (err?.message ?? String(err)).slice(0, 200);
    log(`AI clips need attention: ${reason}`, null, 'warn');
    takeBack(db, contentId, version, { kind: 'clips', runId: 'none' }, `AI clips need attention: ${reason}. Approve the picture plan again to try once more.`);
    return { queued: null, step: 'clips', waitingFor: WAIT_WORDS.visuals, error: reason, tookBack: true };
  }
}

function startRender(db, settings, contentId, version, facts) {
  const wait = waitingFor(db, settings, contentId, version.package);
  if (wait) {
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `Waiting for ${wait}`, contentId);
    return { queued: null, step: 'render', waitingFor: wait };
  }
  enqueue(db, { type: 'content.render', payload: { contentId, chain: true }, idempotencyKey: `render:${version.id}`, maxAttempts: 2 });
  return { queued: 'content.render', step: 'render', ...(facts.clipsOn && facts.haveClips ? { withoutClips: facts.without } : {}) };
}

/** Do what nextStep says. */
function carryOut(db, settings, secrets, contentId, version, facts, step, { log = () => {} } = {}) {
  if (step === 'voice') return startVoice(db, settings, secrets, contentId, version, facts);
  if (step === 'clips') return startClips(db, settings, secrets, contentId, version, facts, log);
  if (step === 'render') return startRender(db, settings, contentId, version, facts);
  if (facts.active) return { queued: null, step, waitingFor: waitWord(facts) }; // his second press: its own run is still going
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', NO_SHOT, contentId);
  return { queued: null, step, waitingFor: WAIT_WORDS.visuals, error: NO_SHOT };
}

/** His press on Approve (the plan is approved now): the one next step. Pressing again while a run goes does nothing more. */
export function proceed(db, settings, secrets, contentId, options = {}) {
  const version = currentVersion(db, contentId);
  if (!version) return { queued: null };
  if (version.package.fullAi && !planApproved(version.package)) return { queued: null, step: 'changed', waitingFor: PLAN_WAIT };
  const facts = stepFacts(db, settings, contentId, version.package);
  return carryOut(db, settings, secrets, contentId, version, facts, nextStep(facts), options);
}

const FAILED_WORDS = { voice: 'The new voice could not be made', clips: 'The AI clips could not be made' };

/** The approval is taken back (a run it waited for failed, or the next run cannot start): nothing starts by itself and he approves again to try once more. */
function takeBack(db, contentId, version, waiting, reason) {
  const { approvedHash, ...sb } = version.package.storyboard;
  addVersion(db, contentId, { ...version.package, storyboard: { ...sb, approvedAt: null, ...(waiting ? { waiting: { ...waiting, failed: true } } : {}) } }, { createdBy: 'system', note: 'His approval was taken back', actor: 'system' });
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', reason, contentId);
}

/** A run came back: the approval that waited for exactly this run goes on, if the plan is still the one he approved. Any other run does nothing. */
export function continueApproval(db, settings, secrets, contentId, { kind, runId, ok }, log = () => {}) {
  const version = currentVersion(db, contentId);
  const w = version?.package.storyboard?.waiting;
  if (!version?.package.fullAi || !w || w.failed || w.kind !== kind || w.runId !== runId) return { queued: null, step: null };
  // The run that came back may still be closing down, and any other run is not this approval's: neither is waited for.
  const facts = { ...stepFacts(db, settings, contentId, version.package), active: null };
  const step = nextStep({ ...facts, changed: !planApproved(version.package), failed: !ok });
  if (step === 'changed') {
    holdForPlan(db, contentId, version.package, settings);
    return { queued: null, step, waitingFor: PLAN_WAIT };
  }
  if (step === 'failed') {
    takeBack(db, contentId, version, w, `${FAILED_WORDS[kind]}. Approve the picture plan again to try once more.`);
    return { queued: null, step };
  }
  return carryOut(db, settings, secrets, contentId, version, facts, step, { log });
}

/** What Approve says while a run goes that its own press did not start. */
const RUN_GOING = {
  voice: 'The voice is being made. Approve the plan when it is back.',
  preview: 'A preview is being made. Approve the plan when it is back.',
  clips: 'AI clips are being made. Approve the plan when they are back.',
};

/**
 * An approval only waits for a run its own press started. While any other voice or clips run of the video goes (a first start, a
 * preview, one made by hand), Approve is refused with these words, or null. His second press, while the run it started goes, is fine.
 */
export function runGoing(db, contentId, pkg) {
  const own = pkg.storyboard?.waiting;
  // Its own only while the plan is still the approved one: after an edit the run belongs to nobody, and a new Approve would wait for it with nothing to remember it.
  const ownId = planApproved(pkg) && own && !own.failed ? own.runId : null;
  const voice = activeVoiceRun(db, contentId);
  if (voice && voice.id !== ownId) return RUN_GOING.voice;
  const clip = clipRuns(db, contentId).find((r) => ACTIVE.includes(r.status) && r.id !== ownId);
  return clip ? RUN_GOING[isPreview(clip) ? 'preview' : 'clips'] : null;
}

/** While the run an approval waits for goes, no preview and no run by hand is started: the words, or null. */
export const APPROVAL_RUNNING = 'The video you approved is being made. Try again when it is ready.';
export function approvalRunning(db, contentId) {
  const version = currentVersion(db, contentId);
  const w = version?.package.storyboard?.waiting;
  if (!version?.package.fullAi || !w || w.failed || !planApproved(version.package)) return null;
  const going = w.kind === 'voice' ? voiceRunGoing(db, w.runId) : ACTIVE.includes(getClipRun(db, w.runId)?.status);
  return going ? APPROVAL_RUNNING : null;
}
/** Every route that starts a preview or a run by hand calls this first. */
export function refuseWhileApproved(db, contentId) {
  const words = approvalRunning(db, contentId);
  if (words) throw new AppError('approval_running', words, { status: 409 });
}

const RESTORED_WORDS = { voice: 'the new voice was being made', clips: 'the AI clips were being made', render: 'the video was waiting to be made' };

/**
 * A restored copy lost what this approval waited for: the run it started (`runId`), or the render of this plan (`versionId`). Only
 * takes the approval back, and only if it is still that approval: a newer one of his is left alone.
 */
export function takeBackRestored(db, contentId, { runId = null, versionId = null } = {}) {
  const version = currentVersion(db, contentId);
  if (!version?.package.fullAi || !planApproved(version.package)) return { queued: null, step: null };
  if (db.get("SELECT 1 AS x FROM renders WHERE version_id = ? AND status = 'succeeded'", version.id)) return { queued: null, step: null }; // made already
  const w = version.package.storyboard.waiting ?? null;
  const sameRun = Boolean(runId) && w && !w.failed && w.runId === runId;
  const sameRender = Boolean(versionId) && version.id === versionId;
  if (!sameRun && !sameRender) return { queued: null, step: null };
  takeBack(db, contentId, version, sameRun ? w : null, `This copy was restored while ${RESTORED_WORDS[sameRun ? w.kind : 'render']}. Approve the picture plan again.`);
  return { queued: null, step: 'failed' };
}
