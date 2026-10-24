// A recording made in the Studio's own recorder goes through AI Edit by itself. Rendered as recorded, it had one cut
// per pause and captions spread from the script (20 Oct 2026: three videos came out that way); AI Edit turns it into
// the best telling of each script line with captions of the words he was heard saying. The recording becomes his
// take: the recorder's webm (no length, an uneven frame rate) is made a clean 30 fps MP4 first; then it is
// transcribed on Kaggle (his account, as AI Edit does), planned line by line, and joined, and the join renders. A
// script line he did not say in it stops the chain for his decision (Studio → AI Edit). Without Kaggle for
// transcriptions (the cloud off, or no account for it), or with the "points" engine, it renders as recorded, as before;
// a step that fails renders it as recorded too, so a video is never left without one.
import fs from 'node:fs';
import path from 'node:path';
import { getItem, currentVersion, addVersion } from './store.js';
import { applyPresenter } from './presenter.js';
import { editablePackage, hasOwnNarration, newCameraLook } from './presenter-actions.js';
import { takesOf, TAKE_KIND } from './takes-job.js';
import { LINES_ENGINE } from './story-plan.js';
import { cloudConfigured } from '../cloud/batches.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { enqueue } from '../jobs/queue.js';
import { paths } from '../config.js';
import { assertDiskSpace } from '../ops/prune.js';
import { invalid } from '../core/errors.js';
import { newId, nowIso, sha256File, truncate } from '../core/util.js';

const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);
// The longest recording made a take (the recorder's own limit is far below this).
const CONVERT_TIMEOUT_MS = 30 * 60_000;
export const SWITCHED_OFF = 'AI Edit by itself was switched off meanwhile (or the cloud, or the lines engine)';
export const ROUTE_NOTE = 'Your Studio recording: AI Edit cuts it line by line (transcribing on Kaggle, then choosing and joining); the join renders';

/** Whether a recording from the Studio's recorder goes through AI Edit by itself (see the top of this file). */
export function routesThroughAiEdit(settings, secrets) {
  return settings.aiEdit?.fromRecorder !== false && (settings.aiEdit?.engine ?? LINES_ENGINE) === LINES_ENGINE && cloudConfigured(settings, secrets, 'transcribe');
}

/**
 * The recorder's camera clip, routed: it becomes the video's camera clip in a new version without a render (the
 * join renders), and the job that files it as a take is queued. Returns { versionNo, aiEdit: true, jobId }, or null
 * when the video cannot take it (no script, approved or published: the usual upload rules answer then).
 */
export function routeRecording(db, settings, asset, { focusY = null, background = null, studioGrade = null } = {}) {
  if (asset.kind !== 'presenter_video' || !asset.content_id) return null;
  const item = getItem(db, asset.content_id);
  if (LOCKED.has(item.state) || !item.current_version_id) return null;
  const pkg = editablePackage(db, asset.content_id);
  const face = focusY === null || focusY === undefined ? pkg.presenter?.focusY ?? settings.presenter.focusY : Math.min(1, Math.max(0, Number(focusY)));
  const bg = background ?? pkg.presenter?.background ?? settings.presenter.background;
  const look = newCameraLook(settings, pkg, 'camera');
  const next = applyPresenter(pkg, { mode: 'camera', assetId: asset.id, focusY: face, background: bg, studioGrade, ...(look ? { look } : {}) }, { ownVoice: hasOwnNarration(db, asset.content_id) });
  // The version, its reason and the job land together or not at all: never a video saying AI Edit is at work with no job.
  return db.tx(() => {
    const v = addVersion(db, asset.content_id, next, { createdBy: 'owner', note: ROUTE_NOTE, actor: 'owner' });
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', 'AI Edit is cutting your recording (transcribing on Kaggle, then choosing and joining the lines)', asset.content_id);
    const job = enqueue(db, { type: 'takes.from_recording', payload: { contentId: asset.content_id, assetId: asset.id, auto: true }, idempotencyKey: `takes.from_recording:${asset.id}`, maxAttempts: 1 });
    return { versionNo: v.version_no, aiEdit: true, jobId: job.id };
  });
}

/**
 * Job 'takes.from_recording': the recording made a take (a clean 30 fps MP4 with its sound on its timestamps), once.
 * Returns { takeId, seconds, already }.
 */
export async function fileRecordingAsTake({ db, contentId, assetId, log = () => {} }) {
  editablePackage(db, contentId);
  const rec = db.get("SELECT * FROM assets WHERE id = ? AND kind = 'presenter_video' AND content_id = ?", assetId, contentId);
  if (!rec?.path || !fs.existsSync(rec.path)) throw invalid('The recording is not on this PC any more');
  const done = takesOf(db, contentId).find((t) => t.meta.fromRecording === assetId);
  if (done) return { takeId: done.id, seconds: done.meta.takeLook?.seconds ?? null, already: true };
  assertDiskSpace(paths.data);
  const id = newId('ast');
  const out = path.join(paths.uploads, `${id}.mp4`);
  try {
    // The recorder's webm carries no length and an uneven frame rate: a steady 30 fps picture, its sound read on
    // its own timestamps (gaps filled, so it stays with the picture), the quality kept high for the join.
    await ffmpeg(['-v', 'error', '-y', '-protocol_whitelist', 'file', '-i', rec.path, '-map', '0:v:0', '-map', '0:a:0', '-fps_mode', 'cfr', '-r', '30',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p',
      '-af', 'aresample=async=1:min_hard_comp=0.005:first_pts=0', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
      '-movflags', '+faststart', out], { timeoutMs: CONVERT_TIMEOUT_MS });
    const info = await probe(out);
    const seconds = Number(info.format?.duration);
    if (!(seconds > 1) || !info.streams?.some((s) => s.codec_type === 'video') || !info.streams?.some((s) => s.codec_type === 'audio')) {
      throw invalid('The recording made no usable take (no picture, no sound or no length)');
    }
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
       VALUES (?, ?, ?, ?, ?, 'user_upload', '', '', 'owned', '', ?, ?, 0, 0, ?, ?, ?)`,
      id, TAKE_KIND, out, truncate(`studio recording ${nowIso().slice(0, 16).replace('T', ' ')}.mp4`, 120), await sha256File(out), rec.platforms_allowed_json ?? '["youtube","instagram"]', rec.voice_consent ? 1 : 0, contentId, nowIso(), JSON.stringify({ fromRecording: assetId }),
    );
    db.audit('system', 'takes.from_recording', contentId, { take: id, recording: assetId, seconds: Math.round(seconds * 10) / 10 });
    log(`your Studio recording is a take now (${seconds.toFixed(1)} s, 30 fps)`);
    return { takeId: id, seconds, already: false };
  } catch (err) {
    fs.rmSync(out, { force: true });
    throw err;
  }
}

/**
 * Which stage of the AI Edit chain could not complete, inferred from the human-readable reason.
 * Used to label timings_json.aiEdit.step so the QC check and the UI can say exactly what happened.
 */
export function inferStep(reason) {
  if (reason === SWITCHED_OFF) return 'routing';
  if (/transcri|kaggle/i.test(reason)) return 'transcribe';
  if (/made a take/i.test(reason)) return 'take';
  if (/next step|choos/i.test(reason)) return 'plan'; // "the next step" comes after the transcription: choosing
  if (/join/i.test(reason)) return 'join';
  return 'unknown';
}

/**
 * A step of the recording's AI Edit failed or cannot go on by itself: the recording renders as recorded (once per
 * version), with the reason for him. Nothing happens to a video he approved or changed meanwhile.
 */
export function renderAsRecorded(db, contentId, reason, log = () => {}) {
  let pkg;
  try {
    pkg = editablePackage(db, contentId);
  } catch {
    return null;
  }
  const v = currentVersion(db, contentId);
  if (!pkg.presenter?.assetId) return null;
  // A render of this version already asked for (his own change meanwhile renders it) is not asked for twice.
  const asked = db.get("SELECT id FROM jobs WHERE type = 'content.render' AND json_extract(payload_json, '$.contentId') = ? AND created_at >= ? AND status IN ('queued', 'running', 'succeeded') LIMIT 1", contentId, v.created_at);
  if (asked) return null;
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', truncate(`Rendered as recorded: ${reason}. AI Edit can still cut it (Studio → AI Edit)`, 300), contentId);
  log(`rendering the recording as recorded: ${reason}`, null, 'warn');
  // Carry why AI Edit could not run into the render job so renderContent writes it to timings_json
  // (aiEdit.ran = false, reason, step). The QC check and the Studio banner read it from there.
  const aiEditSkip = { reason, step: inferStep(reason), at: nowIso() };
  return enqueue(db, { type: 'content.render', payload: { contentId, chain: true, aiEditSkip }, idempotencyKey: `render:${v.id}:as-recorded`, maxAttempts: 2 });
}

/** One step of the chain run; when it fails and the chain runs by itself (`auto`), the recording renders as recorded. */
export async function asRecordedOnError(db, contentId, auto, what, log, step) {
  try {
    return await step();
  } catch (err) {
    if (auto) {
      log(`${what}: ${truncate(String(err?.message ?? err), 300)}`, null, 'warn');
      try {
        renderAsRecorded(db, contentId, what, log);
      } catch (fallback) {
        log(`the recording could not be rendered as recorded either (${truncate(String(fallback?.message ?? fallback), 140)})`, null, 'error');
      }
    }
    throw err;
  }
}

/**
 * The chain's next step after a transcription: the plan when Kaggle heard the take (or it was heard before), else the
 * recording as recorded (this PC's small model cannot follow Hinglish well enough to cut on).
 */
export function afterTranscribe(db, contentId, done, log = () => {}) {
  if (done.where === 'pc' || done.notKept?.length) {
    return { renderedAsRecorded: Boolean(renderAsRecorded(db, contentId, done.where === 'pc' ? 'Kaggle could not transcribe it (its week is nearly used, or the cloud is off)' : 'the take was not transcribed', log)) };
  }
  enqueue(db, { type: 'takes.plan', payload: { contentId, auto: true }, idempotencyKey: `takes.plan:${contentId}`, allowRepeat: true, maxAttempts: 1 });
  return { next: 'takes.plan' };
}

/** After the plan: the join when every line is in the take; else he decides (Studio → AI Edit), nothing renders yet. */
export function afterPlan(db, contentId, planned, log = () => {}) {
  if (planned.missing?.length || planned.undecided) {
    const lines = planned.undecided ? `${planned.undecided} line(s)` : `point(s) ${planned.missing.join(', ')}`;
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', truncate(`AI Edit waits for you: ${lines} of the script are not in your recording (Studio → AI Edit: keep them out, or record them)`, 300), contentId);
    log(`AI Edit waits for his decision: ${lines} not in the recording`);
    return { waitingForHim: true };
  }
  enqueue(db, { type: 'takes.join', payload: { contentId, auto: true }, idempotencyKey: `takes.join:${contentId}`, allowRepeat: true, maxAttempts: 1 });
  return { next: 'takes.join' };
}
