// "Poori AI video" orchestration (Wave H3, 24 Oct 2026).
// Validates, writes the full-AI version, enqueues the voice→storyboard→clips→render chain,
// and drives fullAiNext steps in response to job completions.
//
// Contracts honoured:
//   - Contract 1 (H1): voiceFor / pkg.voice; engineStatus.ready check.
//   - Contract 5 (H2): queueVoiceRun; the voice.* job chain; fullai.next on voice_done.
//   - Contract 6 (this file): POST writes the version + disclosure + platform labels, then
//     enqueues voice (IndicF5) or storyboard (ElevenLabs/Kokoro).
//   - Contract 7 (H4): storyboard applies AI-video rules automatically when presenter.mode='none'.
//
// Immutable: every function returns new objects; nothing is mutated in place.
import { addVersion, currentVersion, getItem, latestRender } from './store.js';
import { editablePackage } from './presenter-actions.js';
import { CLIPS_WAIT, PLAN_WAIT, planApproved } from './plan-approval.js';
import { clipPlan } from './clip-plan.js';
import { voiceOf } from '../looks/make-voice.js';
import { paths } from '../config.js';
import { withDisclosures } from './presenter.js';
import { isWorking, WORKING_NOW } from './working.js';
import { engineStatus } from '../media/voice-engines.js';
import { activeVoiceRun, queueVoiceRun, VOICE_RUN_ENGINES } from '../cloud/voice-runs.js';
import { queueAiClips } from '../cloud/ai-clips.js';
import { enqueue } from '../jobs/queue.js';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { nowIso, parseJson } from '../core/util.js';

const withoutApproval = ({ approvedAt, approvedHash, ...rest }) => ({ ...rest, approvedAt: null });
/** The engine of a voice that is made in a separate run (Kaggle or here) when the voice for these words is not there yet, else null (the render makes the others itself). */
export function voiceNeeded(db, contentId, pkg) {
  const engine = pkg.voice?.engine ?? pkg.fullAi?.voiceEngine;
  if (!VOICE_RUN_ENGINES.has(engine)) return null;
  const voice = voiceOf(db, paths.data, contentId, pkg);
  return voice.assetId && voice.matches ? null : engine;
}

/** After his OK on the plan: the voice for the new words, the same run the first start makes. The video follows when it is back (fullAiNext). */
function startNewVoice(db, settings, secrets, contentId, version, engine) {
  try {
    queueVoiceRun(db, settings, secrets, { contentId, versionId: version.id, refAssetId: settings.production.voice.indicf5RefAssetId ?? null, engine });
    return { queued: 'voice.run' };
  } catch (err) {
    const reason = (err?.message ?? String(err)).slice(0, 200);
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `The new voice could not start: ${reason}`, contentId);
    return { queued: null, waitingFor: 'the new voice', error: reason };
  }
}
const queueRender = (db, contentId, version) => {
  enqueue(db, { type: 'content.render', payload: { contentId, chain: true }, idempotencyKey: `render:${version.id}`, maxAttempts: 2 });
  return { queued: 'content.render' };
};

/**
 * Start the "Poori AI video" pipeline for a scripted item.
 *
 * Options:
 *   viaPhone (bool) — the request came from the phone; indicf5 is blocked there.
 *
 * Returns { versionId } for all engines, plus { runId } when IndicF5 is queued.
 */
export async function startFullAi(db, settings, secrets, contentId, { voiceEngine, aiClipsEngine }, { viaPhone = false } = {}) {
  // Phone guard: "Poori AI video" needs the laptop (browser captures, Kaggle GPU). Block all engines.
  if (viaPhone) {
    throw new AppError('laptop_only', 'Start full AI video from desktop — not from phone', { status: 403 });
  }

  // editablePackage checks: item exists + state is not locked.
  // (throws not_found or conflict)
  const pkg = editablePackage(db, contentId);
  if (getItem(db, contentId).state === 'cancelled') throw conflict('This video is cancelled');

  // Engine readiness check.
  const status = engineStatus(voiceEngine, { settings, secrets, pkg });
  if (!status.ready) {
    throw invalid(`Voice engine not ready: ${status.missing.join('; ')}`, status.missing);
  }

  // Idempotency: if a full-AI version already exists for this item with the same engines and a
  // storyboard job or an active voice run is still running, return the same version.
  const current = currentVersion(db, contentId);
  if (current?.package?.fullAi?.voiceEngine === voiceEngine && current?.package?.fullAi?.aiClipsEngine === (aiClipsEngine ?? null)) {
    const existingJob = db.get(
      "SELECT id FROM jobs WHERE type = 'content.storyboard' AND status IN ('queued', 'running') AND json_extract(payload_json, '$.contentId') = ?",
      contentId,
    );
    // voice.* job payloads carry runId (not contentId), so check the voice_runs table directly.
    const voiceRun = activeVoiceRun(db, contentId);
    const activeClipRun = db.get("SELECT id FROM ai_clip_runs WHERE content_id = ? AND status IN ('queued','uploading','processing','running','importing')", contentId);
    const activeRender = db.get("SELECT id FROM jobs WHERE type = 'content.render' AND status IN ('queued','running') AND json_extract(payload_json, '$.contentId') = ?", contentId);
    if (existingJob || voiceRun || activeClipRun || activeRender) {
      return { versionId: current.id };
    }
  }
  if (isWorking(db, contentId)) throw conflict(WORKING_NOW);

  // Build the new package: presenter.mode=none, pkg.voice, pkg.fullAi, disclosures, platform labels.
  const disclosurePatch = {
    syntheticVoice: true,
    ...(aiClipsEngine ? { aiGeneratedVisuals: true } : {}),
  };

  const basePkg = {
    ...pkg,
    presenter: { ...(pkg.presenter ?? {}), mode: 'none', assetId: null },
    voice: { engine: voiceEngine },
    fullAi: { voiceEngine, aiClipsEngine: aiClipsEngine ?? null, startedAt: nowIso() },
    // An older approval was of a video with another voice: the plan is looked at again for this one.
    ...(pkg.storyboard ? { storyboard: withoutApproval(pkg.storyboard) } : {}),
  };

  const nextPkg = withDisclosures(basePkg, disclosurePatch);

  const version = addVersion(db, contentId, nextPkg, {
    createdBy: 'fullai',
    note: `Full AI video started (${voiceEngine}${aiClipsEngine ? ` + ${aiClipsEngine}` : ''})`,
    actor: 'system',
  });

  // Enqueue the chain.
  if (VOICE_RUN_ENGINES.has(voiceEngine)) {
    // IndicF5 / VoxCPM2 / ZONOS path: queue the voice run first; storyboard is queued by fullAiNext on voice_done.
    const refAssetId = settings.production.voice.indicf5RefAssetId ?? null;
    const { runId } = queueVoiceRun(db, settings, secrets, {
      contentId,
      versionId: version.id,
      refAssetId,
      engine: voiceEngine,
    });
    return { versionId: version.id, runId };
  }

  // ElevenLabs / Kokoro path: skip the voice run, go straight to the storyboard.
  enqueue(db, {
    type: 'content.storyboard',
    payload: { contentId },
    idempotencyKey: `fullai-storyboard:${version.id}`,
    maxAttempts: 1,
    priority: 5,
  });

  return { versionId: version.id };
}

/**
 * Called by the fullai.next job handler when a pipeline step finishes.
 * Currently handles step='voice_done': enqueues the storyboard.
 */
export async function fullAiNext({ db, secrets, settings, contentId, step, log = () => {} }) {
  const current = currentVersion(db, contentId);
  // The plan was approved before the voice came back (a new script's voice is made after his OK): the approval goes on.
  if (step === 'voice_done' && current?.package?.fullAi && planApproved(current.package)) return onStoryboardApproved(db, settings, secrets, contentId, log);
  // A preview run that ended while the plan was approved and nothing was made: the approval goes on once more.
  if (step === 'clips_back') return unrendered(db, contentId, current) ? onStoryboardApproved(db, settings, secrets, contentId, log) : { step, queued: null };
  if (step === 'voice_done') {
    log(`fullai.next voice_done for ${contentId}: queuing storyboard`);
    const version = currentVersion(db, contentId);
    enqueue(db, {
      type: 'content.storyboard',
      payload: { contentId },
      idempotencyKey: `fullai-storyboard:${version?.id ?? contentId}`,
      allowRepeat: true,
      maxAttempts: 1,
      priority: 5,
    });
    return { step, queued: 'content.storyboard' };
  }
  log(`fullai.next: unknown step "${step}" for ${contentId}, no-op`);
  return { step, queued: null };
}

/** An AI-voice video with an approved plan and nothing made or queued for its current version. */
function unrendered(db, contentId, version) {
  if (!version?.package?.fullAi || !planApproved(version.package)) return false;
  return !db.get("SELECT id FROM renders WHERE version_id = ? AND status = 'succeeded'", version.id)
    && !db.get("SELECT id FROM jobs WHERE type = 'content.render' AND idempotency_key = ?", `render:${version.id}`);
}

/**
 * Called when a storyboard is approved for a full-AI item.
 * If aiClipsEngine is set and there are points to clip, queues AI clips (which render on import).
 * Otherwise queues a plain render.
 *
 * `log` — optional logger function (msg, extra, level); default is a no-op.
 */
export async function onStoryboardApproved(db, settings, secrets, contentId, log = () => {}) {
  const version = currentVersion(db, contentId);
  if (!version) return { queued: null };
  const pkg = version.package;
  // An approval that no longer covers the plan starts nothing (the approve route saves the new one first).
  if (pkg.fullAi && !planApproved(pkg)) return { queued: null, waitingFor: PLAN_WAIT };

  // Only applies to full-AI items.
  if (!pkg.fullAi) {
    // Not a full-AI item — let the normal render flow handle it.
    enqueue(db, {
      type: 'content.render',
      payload: { contentId, chain: true },
      idempotencyKey: `render:${version.id}`,
      maxAttempts: 2,
    });
    return { queued: 'content.render' };
  }

  // A voice made on Kaggle for the old words does not fit the new ones: it is made now, after his OK, and the approval goes on when it is back.
  const voiceEngine = voiceNeeded(db, contentId, pkg);
  if (voiceEngine) return startNewVoice(db, settings, secrets, contentId, version, voiceEngine);

  const { aiClipsEngine } = pkg.fullAi;

  if (aiClipsEngine) {
    try {
      const plan = clipPlan(db, settings, contentId, pkg);
      if (plan.mode === 'busy') return { queued: null, waitingFor: CLIPS_WAIT };
      if (plan.mode === 'render') return { ...queueRender(db, contentId, version), withoutClips: plan.without };
      if (plan.mode === 'ask') {
        queueAiClips(db, settings, secrets, contentId, plan.list.map((p) => ({ sceneId: p.sceneId, shot: p.shot ?? '' })), { engine: aiClipsEngine });
        return { queued: 'aiclips.dispatch' };
      }
      const reason = 'AI clips selected, but the storyboard has no eligible illustrative shot. Choose a literal shot, import a clip, or explicitly choose no AI clips.';
      db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', reason, contentId);
      return { queued: null, waitingFor: 'visuals', error: reason };
    } catch (err) {
      // Preserve the requested production route. A failed clip request is not permission to
      // replace the promised visual with an ordinary card and claim the pipeline finished.
      const reason = (err?.message ?? String(err)).slice(0, 200);
      log(`AI clips need attention: ${reason}`, null, 'warn');
      db.run(
        'UPDATE content_items SET state_reason = ? WHERE id = ?',
        `AI clips need attention: ${reason}. Choose how to continue in the storyboard.`,
        contentId,
      );
      return { queued: null, waitingFor: 'visuals', error: reason };
    }
  }

  // The creator explicitly chose no AI clips.
  return queueRender(db, contentId, version);
}

/**
 * The six pipeline steps for the "Poori AI video" UI.
 * "Done" means a technical step has output, never that a creator approved it.
 * Waiting for a judgment, cancellation, and an unused optional step stay distinct.
 */
export function fullAiStatus(db, settings, contentId) {
  const item = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  const pkg = version?.package;
  const fa = pkg?.fullAi;

  // Helper: find latest job of a type for this content item.
  const latestJobOf = (type) => db.get(
    "SELECT * FROM jobs WHERE type = ? AND json_extract(payload_json, '$.contentId') = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    type, contentId, fa?.startedAt ?? version?.created_at ?? '',
  );

  const scriptDone = Boolean(version);
  const storyboardJob = latestJobOf('content.storyboard');
  const storyboardMade = Boolean(pkg?.storyboard?.madeAt);
  const storyboardApproved = planApproved(pkg);
  const clipRun = db.get(
    'SELECT * FROM ai_clip_runs WHERE content_id = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    contentId, fa?.startedAt ?? version?.created_at ?? '',
  );
  const render = version ? latestRender(db, version.id) : null;
  const renderJob = latestJobOf('content.render');
  const qcJob = latestJobOf('content.qc');
  // Note: voice.* job payloads carry runId (not contentId), so voice run status is read
  // from voice_runs directly (see voiceRunStatus below). No dead job query here.

  // Voice run status from voice_runs table.
  // Track status for every engine that makes its narration in a voice run.
  let voiceRunStatus = null;
  if (VOICE_RUN_ENGINES.has(fa?.voiceEngine)) {
    const run = db.get('SELECT status, error FROM voice_runs WHERE content_id = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT 1', contentId, fa.startedAt);
    voiceRunStatus = run?.status ?? null;
  }

  const jobStatus = (job) => {
    if (!job) return 'pending';
    if (job.status === 'succeeded') return 'done';
    if (job.status === 'failed') return 'failed';
    if (job.status === 'running') return 'running';
    if (job.status === 'cancelled') return 'cancelled';
    if (job.status === 'paused') return 'needs-review';
    if (job.status === 'queued') return 'queued';
    return 'pending';
  };

  const jobError = (job) => (['failed', 'paused'].includes(job?.status) ? job.last_error ?? 'Job needs attention' : null);

  // Voice step:
  let voiceStatus;
  let voiceError = null;
  if (!fa) {
    voiceStatus = 'pending';
  } else if (VOICE_RUN_ENGINES.has(fa?.voiceEngine)) {
    // The voice run is a separate job before the render.
    if (voiceRunStatus === 'done') voiceStatus = 'done';
    else if (voiceRunStatus === 'failed') { voiceStatus = 'failed'; voiceError = item.state_reason ?? 'Voice failed'; }
    else if (voiceRunStatus === 'cancelled') voiceStatus = 'cancelled';
    else if (voiceRunStatus === 'queued') voiceStatus = 'queued';
    else if (voiceRunStatus) voiceStatus = 'running';
    else voiceStatus = 'pending';
  } else {
    // ElevenLabs/Kokoro: voice is synthesised at render time, not a separate step.
    voiceStatus = render ? 'done' : renderJob?.status === 'running' ? 'running' : renderJob?.status === 'queued' ? 'queued' : 'pending';
  }

  // Storyboard step: two sub-phases (made + approved).
  let storyboardStatus;
  let storyboardError = null;
  if (storyboardApproved) storyboardStatus = 'done';
  else if (storyboardMade) storyboardStatus = 'needs-review';
  else if (storyboardJob?.status === 'failed') { storyboardStatus = 'failed'; storyboardError = jobError(storyboardJob); }
  else if (storyboardJob?.status === 'running' || storyboardJob?.status === 'queued') storyboardStatus = storyboardJob.status;
  else storyboardStatus = 'pending';

  // AI clips step.
  const aiClipsEngine = fa?.aiClipsEngine ?? null;
  let aiClipsStatus;
  let aiClipsError = null;
  if (!aiClipsEngine) {
    aiClipsStatus = fa ? 'skipped' : 'pending';
  } else {
    const result = parseJson(clipRun?.result_json, {});
    if (clipRun?.status === 'failed') { aiClipsStatus = 'failed'; aiClipsError = clipRun.error ?? 'AI clips failed'; }
    else if (clipRun?.status === 'cancelled') aiClipsStatus = 'cancelled';
    else if (clipRun?.status === 'done') {
      const attached = result.attached ?? [];
      aiClipsStatus = attached.length && !(result.failed?.length || result.skipped?.length) ? 'done' : 'needs-review';
      if (aiClipsStatus === 'needs-review') aiClipsError = 'Some requested visuals were not attached. Review the clip run before rendering.';
    } else if (clipRun?.status === 'queued') aiClipsStatus = 'queued';
    else if (clipRun) aiClipsStatus = 'running';
    else {
      aiClipsStatus = storyboardApproved ? 'needs-review' : 'pending';
      if (storyboardApproved) aiClipsError = item.state_reason ?? 'Choose or import the requested AI shots, or explicitly choose no AI clips.';
    }
  }

  // Render step.
  const renderStatus = render ? 'done' : renderJob?.status === 'succeeded' ? 'pending' : jobStatus(renderJob);
  const renderError = jobError(renderJob);

  // Review step.
  let reviewStatus;
  if (render && item.approved_version_id === version.id && ['approved', 'scheduled', 'uploading', 'published'].includes(item.state)) reviewStatus = 'done';
  else if (render && ['review_required', 'rendered'].includes(item.state)) reviewStatus = 'needs-review';
  else if (qcJob?.status === 'running' || qcJob?.status === 'queued') reviewStatus = 'running';
  else reviewStatus = 'pending';

  return {
    started: Boolean(fa),
    steps: [
      { id: 'script', label: 'Script likhna', status: scriptDone ? 'done' : 'pending', error: null },
      { id: 'voice', label: 'Voice creation', status: voiceStatus, error: voiceError },
      { id: 'storyboard', label: 'Storyboard banana aur approve karna', status: storyboardStatus, error: storyboardError },
      { id: 'ai_clips', label: 'AI clips banana', status: aiClipsStatus, error: aiClipsError },
      { id: 'render', label: 'Render karna', status: renderStatus, error: renderError },
      { id: 'review', label: 'Review karna', status: reviewStatus, error: null },
    ],
  };
}
