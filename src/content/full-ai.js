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
import { addVersion, currentVersion, getItem } from './store.js';
import { editablePackage } from './presenter-actions.js';
import { withDisclosures } from './presenter.js';
import { engineStatus } from '../media/voice-engines.js';
import { queueVoiceRun } from '../cloud/voice-runs.js';
import { queueAiClips, aiClipChoices } from '../cloud/ai-clips.js';
import { enqueue } from '../jobs/queue.js';
import { AppError, invalid, notFound } from '../core/errors.js';
import { nowIso } from '../core/util.js';

const VOICE_ENGINES_NEEDING_KAGGLE = new Set(['indicf5']);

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
    throw new AppError('laptop_only', 'Poori AI video laptop se shuru karo — phone se nahi', { status: 403 });
  }

  // editablePackage checks: item exists + state is not locked.
  // (throws not_found or conflict)
  const pkg = editablePackage(db, contentId);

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
    const activeVoiceRun = db.get(
      "SELECT id FROM voice_runs WHERE content_id = ? AND status IN ('queued','transliterating','uploading','running','downloading')",
      contentId,
    );
    if (existingJob || activeVoiceRun) {
      return { versionId: current.id };
    }
  }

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
  };

  const nextPkg = withDisclosures(basePkg, disclosurePatch);

  const version = addVersion(db, contentId, nextPkg, {
    createdBy: 'fullai',
    note: `Poori AI video started (${voiceEngine}${aiClipsEngine ? ` + ${aiClipsEngine}` : ''})`,
    actor: 'system',
  });

  // Enqueue the chain.
  if (voiceEngine === 'indicf5') {
    // IndicF5 path: queue the voice run first; storyboard is queued by fullAiNext on voice_done.
    const refAssetId = settings.production.voice.indicf5RefAssetId ?? null;
    const { runId } = queueVoiceRun(db, settings, secrets, {
      contentId,
      versionId: version.id,
      refAssetId,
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

  const { aiClipsEngine } = pkg.fullAi;

  if (aiClipsEngine) {
    // Try to queue AI clips. queueAiClips picks all suggestable points (the storyboard put them in).
    try {
      const choices = aiClipChoices(db, settings, contentId);
      const points = (choices.points ?? []).filter((p) => p.suggested && !p.blocked);
      // Silently skip when there are no suggested points — nothing to make is expected.
      if (points.length > 0) {
        queueAiClips(db, settings, secrets, contentId, points.map((p) => ({ sceneId: p.sceneId, shot: p.shot ?? '' })), { engine: aiClipsEngine });
        return { queued: 'aiclips.dispatch' };
      }
    } catch (err) {
      // A real error (quota, bad engine, code bug): log at warn level and set a visible state_reason.
      // Then fall through to a plain render so the video still completes.
      const reason = (err?.message ?? String(err)).slice(0, 200);
      log(`AI clips nahi bane: ${reason} — video bina AI clips ke render ho raha hai`, null, 'warn');
      db.run(
        'UPDATE content_items SET state_reason = ? WHERE id = ?',
        `AI clips nahi bane: ${reason} — video bina AI clips ke render ho raha hai`,
        contentId,
      );
    }
  }

  // No AI clips (engine=null, no suggestable points, or error): plain render.
  enqueue(db, {
    type: 'content.render',
    payload: { contentId, chain: true },
    idempotencyKey: `render:${version.id}`,
    maxAttempts: 2,
  });
  return { queued: 'content.render' };
}

/**
 * The six pipeline steps for the "Poori AI video" UI.
 * Each step has: id, label, status ('pending'|'running'|'done'|'failed'), error (string|null).
 */
export function fullAiStatus(db, settings, contentId) {
  const item = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  const pkg = version?.package;
  const fa = pkg?.fullAi;

  // Helper: find latest job of a type for this content item.
  const latestJobOf = (type) => db.get(
    "SELECT * FROM jobs WHERE type = ? AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1",
    type, contentId,
  );

  const scriptDone = Boolean(version);
  const storyboardJob = latestJobOf('content.storyboard');
  const storyboardMade = Boolean(pkg?.storyboard?.madeAt);
  const storyboardApproved = Boolean(pkg?.storyboard?.approvedAt);
  const aiClipsJob = db.get(
    "SELECT * FROM jobs WHERE type IN ('aiclips.dispatch', 'aiclips.poll') AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1",
    contentId,
  );
  const renderJob = latestJobOf('content.render');
  const qcJob = latestJobOf('content.qc');
  // Note: voice.* job payloads carry runId (not contentId), so voice run status is read
  // from voice_runs directly (see voiceRunStatus below). No dead job query here.

  // Voice run status from voice_runs table.
  let voiceRunStatus = null;
  if (fa?.voiceEngine === 'indicf5') {
    const run = db.get('SELECT status FROM voice_runs WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', contentId);
    voiceRunStatus = run?.status ?? null;
  }

  const jobStatus = (job) => {
    if (!job) return 'pending';
    if (job.status === 'succeeded') return 'done';
    if (job.status === 'failed') return 'failed';
    if (job.status === 'running') return 'running';
    return 'pending';
  };

  const jobError = (job) => (job?.status === 'failed' ? job.last_error ?? 'Job failed' : null);

  // Voice step:
  let voiceStatus;
  let voiceError = null;
  if (!fa) {
    voiceStatus = 'pending';
  } else if (fa.voiceEngine === 'indicf5') {
    if (voiceRunStatus === 'done') voiceStatus = 'done';
    else if (voiceRunStatus === 'failed') { voiceStatus = 'failed'; voiceError = item.state_reason ?? 'Voice failed'; }
    else if (voiceRunStatus) voiceStatus = 'running';
    else voiceStatus = 'pending';
  } else {
    // ElevenLabs/Kokoro: voice is synthesised at render time, not a separate step.
    voiceStatus = fa ? 'done' : 'pending';
  }

  // Storyboard step: two sub-phases (made + approved).
  let storyboardStatus;
  let storyboardError = null;
  if (storyboardApproved) storyboardStatus = 'done';
  else if (storyboardMade) storyboardStatus = 'running'; // waiting for his approval
  else if (storyboardJob?.status === 'failed') { storyboardStatus = 'failed'; storyboardError = jobError(storyboardJob); }
  else if (storyboardJob?.status === 'running' || storyboardJob?.status === 'queued') storyboardStatus = 'running';
  else storyboardStatus = 'pending';

  // AI clips step.
  const aiClipsEngine = fa?.aiClipsEngine ?? null;
  let aiClipsStatus;
  let aiClipsError = null;
  if (!aiClipsEngine) {
    aiClipsStatus = 'done'; // not used — mark done so it does not block
  } else {
    const s = jobStatus(aiClipsJob);
    if (s === 'failed') { aiClipsStatus = 'failed'; aiClipsError = jobError(aiClipsJob); }
    else aiClipsStatus = s;
  }

  // Render step.
  const renderStatus = jobStatus(renderJob);
  const renderError = jobError(renderJob);

  // Review step.
  let reviewStatus;
  if (['review_required', 'approved', 'scheduled', 'uploading', 'published'].includes(item.state)) reviewStatus = 'done';
  else if (qcJob?.status === 'running' || qcJob?.status === 'queued') reviewStatus = 'running';
  else reviewStatus = 'pending';

  return {
    steps: [
      { id: 'script', label: 'Script likhna', status: scriptDone ? 'done' : 'pending', error: null },
      { id: 'voice', label: 'Awaaz banana', status: voiceStatus, error: voiceError },
      { id: 'storyboard', label: 'Storyboard banana aur approve karna', status: storyboardStatus, error: storyboardError },
      { id: 'ai_clips', label: 'AI clips banana', status: aiClipsStatus, error: aiClipsError },
      { id: 'render', label: 'Render karna', status: renderStatus, error: renderError },
      { id: 'review', label: 'Review karna', status: reviewStatus, error: null },
    ],
  };
}
