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
import { askedNow } from './his-words.js';
import { getSettings } from '../core/settings.js';
import { getItem, currentVersion, addVersion } from './store.js';
import { applyPresenter } from './presenter.js';
import { editablePackage, hasOwnNarration, newCameraLook } from './presenter-actions.js';
import { takesOf, takesToHear, TAKE_KIND } from './takes-job.js';
import { LINES_ENGINE } from './story-plan.js';
import { heardTakes, isRecordingItem, startRecordingEdit } from './recording-start.js';
import { isRecordingOrigin, waitsForFirstEdit } from './recording-package.js';
import { cloudConfigured } from '../cloud/batches.js';
import { fasterWhisperFiles } from '../media/asr-faster-whisper.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { enqueue } from '../jobs/queue.js';
import { paths } from '../config.js';
import { assertDiskSpace } from '../ops/prune.js';
import { AppError, invalid } from '../core/errors.js';
import { newId, nowIso, parseJson, sha256File, truncate } from '../core/util.js';
import { plainText } from '../edit/transcript-sentences.js';

const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);
// The longest recording made a take (the recorder's own limit is far below this).
const CONVERT_TIMEOUT_MS = 30 * 60_000;
export const SWITCHED_OFF = 'AI Edit by itself was switched off meanwhile (or the cloud, or the lines engine)';
export const ROUTE_NOTE = 'Your Studio recording: AI Edit cuts it line by line (transcribing, then choosing and joining); the join renders';

/** Whether a recording from the Studio's recorder goes through AI Edit by itself (see the top of this file). */
export function routesThroughAiEdit(settings, secrets, whisperReady = fasterWhisperFiles) {
  const speechReady = settings.production.timing?.method === 'faster-whisper' ? whisperReady() : cloudConfigured(settings, secrets, 'transcribe');
  return settings.aiEdit?.fromRecorder !== false && (settings.aiEdit?.engine ?? LINES_ENGINE) === LINES_ENGINE && speechReady;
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
  const pkg = editablePackage(db, asset.content_id, { asStored: true });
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
  editablePackage(db, contentId, { asStored: true });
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
    pkg = editablePackage(db, contentId, { asStored: true });
  } catch (err) {
    if (err?.status) return null; // a refusal in plain words (approved, finished); anything else is a real fault, for the log
    throw err;
  }
  // A video started from his recording (P1C) is never rendered as recorded: it waits for his edit, with the reason.
  if (isRecordingOrigin(pkg)) {
    // Why his edit could not be made, when it says so already, is the more exact reason: kept. So are "Your edit is
    // ready" (his lines exist) and a locked video's reason.
    if (!hasLines(db, contentId) && !isLocked(db, contentId)) db.run('UPDATE content_items SET state_reason = ? WHERE id = ? AND (state_reason IS NULL OR state_reason NOT LIKE ?)', truncate(`AI Edit stopped: ${reason}`, 300), contentId, `${EDIT_FAILED}%`);
    log(`AI Edit stopped on a video from a recording: ${reason}`, null, 'warn');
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

/** What the plan may ask an AI about: the takes as this run leaves them, and nothing (the rules choose) once something else about them changed. */
const planAsks = (db, contentId, { asks = false }) => (asks ? { asked: askedNow(db, getSettings(db), contentId) } : {});

/**
 * The chain's next step after a transcription: the plan when Kaggle heard the take (or it was heard before), else the
 * recording as recorded (this PC's small model cannot follow Hinglish well enough to cut on).
 */
export function afterTranscribe(db, contentId, done, log = () => {}, ready = {}) {
  // A video started from his recording: his lines, then his edit (never the plan, a join or "as recorded").
  if (isRecordingItem(db, contentId)) return recordingNext(db, contentId, done, log, ready);
  if (done.where === 'pc' || done.notKept?.length) {
    return { renderedAsRecorded: Boolean(renderAsRecorded(db, contentId, done.where === 'pc' ? 'Kaggle could not transcribe it (its week is nearly used, or the cloud is off)' : 'the take was not transcribed', log)) };
  }
  enqueue(db, { type: 'takes.plan', payload: { contentId, auto: true, ...planAsks(db, contentId, ready) }, idempotencyKey: `takes.plan:${contentId}`, allowRepeat: true, maxAttempts: 1 });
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

// ── Upload-chain variants (chain: true — no renderAsRecorded fallback) ─────────

// Several files are added one after another: the chain starts this long after the last one, so it hears them all.
// Two minutes also leave him time to mark a part of a take never to use (a call, a mistake) before its sound goes to
// Kaggle, or to press "Not now" (Studio → AI Edit → Takes shows when it starts).
export const UPLOAD_SETTLE_MS = 120_000;

// What a video started from his recording (P1C) says when its chain cannot go on: plain words, what to do next.
export const NEEDS_KAGGLE = 'The small model on this laptop does not follow Hinglish well enough to make your edit. Turn on Kaggle in Setup, then press Transcribe.';
const WEEK_USED = 'Kaggle\'s free hours for this week are used up, and the small model on this laptop does not follow Hinglish well enough to make your edit. Pick another account in Operations → Costs → Kaggle accounts, or wait until Saturday. Then press Transcribe.';
const OFFLINE_MISSING = 'Hearing on this laptop is chosen in Setup (Timing for your recordings), but its files are missing. Ask Claude to set it up again, or choose another way there. Then press Transcribe.';
export const TRANSCRIBE_FAILED = 'Transcription did not finish. Press Transcribe to try again.';
const KAGGLE_OFF = 'Turn on Kaggle in Setup to transcribe your recording.';
const FROM_PHONE = 'Your recording was added from the phone. Press Transcribe on the laptop to start.';
const AUTO_OFF = 'AI Edit by itself is off in Setup. Press Transcribe to start.';
const POINTS_ENGINE = 'Your recording needs the lines engine. Choose it in Setup, then press Transcribe.';

/** His lines exist already (a version of the video made from them): a later stop never hides "Your edit is ready". */
function hasLines(db, contentId) {
  const pkg = currentVersion(db, contentId)?.package;
  return isRecordingOrigin(pkg) && !waitsForFirstEdit(pkg);
}

/** Approved, scheduled, uploading or published: its state reason is not written by a step that stopped. */
const isLocked = (db, contentId) => LOCKED.has(db.get('SELECT state FROM content_items WHERE id = ?', contentId)?.state);

/** The reason on a recording item, unless his lines exist already or the video is locked. Returns whether it was written. */
function noteForRecording(db, contentId, reason, log = () => {}) {
  log(`recording: ${reason}`, null, 'warn');
  if (hasLines(db, contentId) || isLocked(db, contentId)) return false;
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', truncate(reason, 300), contentId);
  return true;
}

/** Why the app does not go on by itself with his recording (routesThroughAiEdit says no, or it came from the phone), and what he can do. */
const whyNotStarted = (settings, viaPhone = false) => (viaPhone ? FROM_PHONE
  : settings.aiEdit?.fromRecorder === false ? AUTO_OFF
    : (settings.aiEdit?.engine ?? LINES_ENGINE) !== LINES_ENGINE ? POINTS_ENGINE
      : settings.production.timing?.method === 'faster-whisper' ? OFFLINE_MISSING : KAGGLE_OFF);

/**
 * A take added to a recording item whose chain does not start (the phone, Kaggle off, AI Edit by itself off, the
 * points engine): the video says what to do. Returns that sentence, or null (not such a take, or the chain starts).
 */
export function noteRecordingNotStarted(db, settings, secrets, { kind, contentId, viaPhone }) {
  if (kind !== TAKE_KIND || !contentId || !isRecordingItem(db, contentId)) return null;
  if (takeUploadStartsChain(db, settings, secrets, { kind, contentId, viaPhone })) return null;
  if (LOCKED.has(db.get('SELECT state FROM content_items WHERE id = ?', contentId)?.state)) return null;
  const reason = whyNotStarted(settings, viaPhone);
  noteForRecording(db, contentId, reason);
  return reason;
}

/** A chain step stopped by itself: the reason on the video (a recording item: never over his lines or on a locked video). */
export function noteChainStopped(db, contentId, reason, log = () => {}) {
  if (isRecordingItem(db, contentId)) return noteForRecording(db, contentId, reason, log);
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', truncate(reason, 300), contentId);
  return true;
}

/** A chain that may not run any more (a setting changed after his files were queued): his recording says exactly why. */
export const noteSwitchedOff = (db, settings, contentId, log) => noteChainStopped(db, contentId, isRecordingItem(db, contentId) ? whyNotStarted(settings) : SWITCHED_OFF, log);

/** The transcription of a recording item failed, by itself or on his press: the video says so (the job keeps the details). */
export function noteTranscribeFailed(db, contentId, log = () => {}, settings = null) {
  const missing = settings?.production.timing?.method === 'faster-whisper' && !fasterWhisperFiles();
  if (isRecordingItem(db, contentId)) noteForRecording(db, contentId, missing ? OFFLINE_MISSING : TRANSCRIBE_FAILED, log);
}

/** His own press on Transcribe goes on to the edit for a recording (a video with a script waits for his next press, as before). */
export const pressGoesOn = (db, settings, contentId) => (settings.aiEdit?.engine ?? LINES_ENGINE) === LINES_ENGINE && isRecordingItem(db, contentId);

/**
 * Whether takes he just added for a video go through AI Edit by themselves: the same rule as a Studio recording
 * (routesThroughAiEdit: the switch, the lines engine and the cloud), and never from the phone: that would send his
 * recording to Kaggle from a device that is not his laptop (takes.transcribe is a laptop-only job, src/web/phone.js).
 */
export function takeUploadStartsChain(db, settings, secrets, { kind, contentId, viaPhone }, whisperReady = fasterWhisperFiles) {
  if (kind !== TAKE_KIND || !contentId || viaPhone || !routesThroughAiEdit(settings, secrets, whisperReady)) return false;
  // An approved or published video is not cut again (the chain would only fail at its first step).
  const item = db.get('SELECT state FROM content_items WHERE id = ?', contentId);
  return Boolean(item) && !LOCKED.has(item.state);
}

const chainKey = (contentId) => `takes.transcribe:chain:${contentId}`;

/** A chain transcription for this video still waiting to run (the follow-up for takes that came during a run). */
const CHAIN_WAITS = "type = 'takes.transcribe' AND status = 'queued' AND json_extract(payload_json, '$.contentId') = ? AND json_extract(payload_json, '$.chain') = 1";
const chainTranscriptionQueued = (db, contentId) => Boolean(db.get(`SELECT 1 FROM jobs WHERE ${CHAIN_WAITS} LIMIT 1`, contentId));
/** The same for a video of his recording, but only while that run has a file left to listen to: else the edit is made now, and that run leaves it. */
const chainHearsMore = (db, contentId) => {
  const waiting = db.all(`SELECT payload_json FROM jobs WHERE ${CHAIN_WAITS}`, contentId).map((row) => parseJson(row.payload_json, {}).only); // none named: all of them
  return waiting.length > 0 && takesToHear(db, contentId, currentVersion(db, contentId).package, new Set()).some((take) => waiting.some((only) => !only || only.includes(take.id)));
};

/** He has added everything ("Start now", or "Start my edit"): the run that waits for more files starts at once. Returns whether one waited. */
export const startUploadChain = (db, contentId) => db.run(`UPDATE jobs SET run_after = ?, updated_at = ? WHERE ${CHAIN_WAITS}`, nowIso(), nowIso(), contentId).changes > 0;

/**
 * Takes added for a video (on the laptop): one transcription that starts UPLOAD_SETTLE_MS after the last file, then the
 * plan and the join (chain: true, so a failed step stops and says why; it never renders "as recorded"). A take added
 * while that transcription runs gets a run of its own next (the running one did not see it). Returns the job.
 */
export function queueUploadChain(db, contentId, { takeId, now = Date.now() }) {
  const runAfter = new Date(now + UPLOAD_SETTLE_MS).toISOString();
  const running = db.get("SELECT 1 FROM jobs WHERE idempotency_key = ? AND status = 'running'", chainKey(contentId));
  // Only the takes added on this laptop go up: one the phone added waits for his own Transcribe press, as before.
  const job = enqueue(db, { type: 'takes.transcribe', payload: { contentId, chain: true, only: [takeId] }, runAfter, idempotencyKey: running ? `${chainKey(contentId)}:next` : chainKey(contentId), allowRepeat: true, maxAttempts: 1 });
  // Another file of the same batch: the waiting run takes it too, and starts after it.
  if (job.status === 'queued') {
    const payload = parseJson(db.get('SELECT payload_json FROM jobs WHERE id = ?', job.id).payload_json, {});
    const only = [...new Set([...(payload.only ?? []), takeId])];
    db.run("UPDATE jobs SET run_after = ?, payload_json = ?, updated_at = ? WHERE id = ? AND status = 'queued'", runAfter, JSON.stringify({ ...payload, only }), nowIso(), job.id);
  }
  return db.get('SELECT * FROM jobs WHERE id = ?', job.id);
}

/**
 * Insert an aiedit_waiting report for the next Telegram tick, idempotent per video.
 * A second call while the video is still waiting has no effect (INSERT OR IGNORE).
 * @param {object} db
 * @param {string} contentId
 * @param {number} count - number of undecided/missing lines
 */
export function insertAiEditWaitingReport(db, contentId, count) {
  const item = db.get('SELECT title FROM content_items WHERE id = ?', contentId);
  const version = currentVersion(db, contentId);
  const versionId = version?.id ?? 'v0';
  const today = nowIso().slice(0, 10);
  db.run(
    'INSERT OR IGNORE INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    `aiedit_waiting:${contentId}:${versionId}`,
    'aiedit_waiting',
    today, today, '',
    JSON.stringify({ contentId, versionId, title: item?.title ?? '', missing: count }),
    nowIso(),
  );
}

/**
 * Remove the aiedit_waiting idempotency lock so a new waiting period can fire a fresh
 * notification (called when the plan succeeds and the join is queued).
 */
export function clearAiEditWaitingReport(db, contentId) {
  // Use a range predicate instead of LIKE because _ is a SQL wildcard and contentId contains underscores.
  db.run("DELETE FROM reports WHERE id >= ? AND id < ?",
    `aiedit_waiting:${contentId}:`,
    `aiedit_waiting:${contentId};`); // ';' (ASCII 59) is one above ':' (58) — covers all timestamp suffixes
  // The video no longer says it waits for him (it would contradict its next step).
  db.run("UPDATE content_items SET state_reason = NULL WHERE id = ? AND state_reason LIKE 'AI Edit waits for you%'", contentId);
}

/** This PC heard it (too weak on Hinglish to cut on), or a take was not kept. */
const notHeardWell = (done) => done.where === 'pc' || Boolean(done.notKept?.length);

const EDIT_FAILED = 'Your edit could not be made';

/**
 * His recording's lines (recording-start.js); when they cannot be made, the video says why and the step fails. Only
 * the app's own messages are shown to him; anything else (a database error) is a plain sentence, the details logged.
 */
function recordingEdit(db, contentId, log, { meaning = null, ahead = null }) {
  try {
    return startRecordingEdit(db, contentId, log, { answer: meaning, ahead });
  } catch (err) {
    const why = err instanceof AppError ? truncate(`${EDIT_FAILED}: ${err.message}`, 300) : `${EDIT_FAILED}. See the job history.`;
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', why, contentId);
    log(`${EDIT_FAILED}: ${truncate(String(err?.stack ?? err?.message ?? err), 1000)}`, null, 'warn');
    throw err;
  }
}

/**
 * A recording item after its transcription: his lines from the takes that were heard, on Kaggle or by the offline model here (where:
 * 'local'). A take with no words does not hold up the others: Edit names it (takes-heard.js). The chain stops, with the real reason, when
 * no take was heard, or when only this PC's small model was there ('pc': it cannot follow Hinglish well enough to cut on).
 */
function recordingNext(db, contentId, done, log, ready) {
  if (done.where === 'pc') {
    noteForRecording(db, contentId, done.weekUsed ? WEEK_USED : NEEDS_KAGGLE, log);
    return { chainStopped: 'kaggle_failed' };
  }
  if (done.notKept?.length && !heardTakes(db, contentId).length) {
    noteForRecording(db, contentId, `Your recording was not transcribed (${truncate(plainText(done.notKept[0]), 160)}). Press Transcribe to try again.`, log);
    return { chainStopped: 'kaggle_failed' };
  }
  return recordingEdit(db, contentId, log, ready);
}

/** The chain stops after a transcription it cannot cut on, with the reason for him (never "as recorded"). */
function stopChain(db, contentId, done, log) {
  const reason = done.where === 'pc'
    ? 'Kaggle could not transcribe (Studio → AI Edit → Transcribe to retry)'
    : 'A take was not kept after transcription (re-upload or press Transcribe to retry)';
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', truncate(reason, 300), contentId);
  log(`upload chain stopped: ${reason}`, null, 'warn');
  return { chainStopped: 'kaggle_failed' };
}

/**
 * After a take upload's transcription: queue the plan (with chain:true) when Kaggle heard it;
 * else stop with a state_reason but do NOT render as recorded (the user can retry manually).
 * Returns { next: 'takes.plan' } or { chainStopped: 'kaggle_failed' }.
 */
export function afterTranscribeChain(db, contentId, done, log = () => {}, ready = {}) {
  // A take that came while this run worked has its own run queued: the plan waits for it, or it would find "missing"
  // lines that are only in that take (and tell him so on Telegram).
  if (isRecordingItem(db, contentId) ? chainHearsMore(db, contentId) : chainTranscriptionQueued(db, contentId)) return { next: 'takes.transcribe' };
  // A video started from his recording: his lines, then his edit; nothing joins before he edits.
  if (isRecordingItem(db, contentId)) return recordingNext(db, contentId, done, log, ready);
  if (notHeardWell(done)) return stopChain(db, contentId, done, log);
  enqueue(db, { type: 'takes.plan', payload: { contentId, chain: true, ...planAsks(db, contentId, ready) }, idempotencyKey: `takes.plan:chain:${contentId}`, allowRepeat: true, maxAttempts: 1 });
  return { next: 'takes.plan' };
}

/**
 * After a take upload's plan: queue the join (with chain:true) when every line is resolved;
 * else stop with a state_reason (same wording as afterPlan) but do NOT render as recorded.
 * Clears any existing aiedit_waiting report when the join is successfully queued.
 * Returns { next: 'takes.join' } or { waitingForHim: true }.
 */
export function afterPlanChain(db, contentId, planned, log = () => {}) {
  if (planned.missing?.length || planned.undecided) {
    const lines = planned.undecided ? `${planned.undecided} line(s)` : `point(s) ${planned.missing.join(', ')}`;
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', truncate(`AI Edit waits for you: ${lines} of the script are not in your recording (Studio → AI Edit: keep them out, or record them)`, 300), contentId);
    log(`upload chain stopped: ${lines} not in any take`);
    return { waitingForHim: true };
  }
  enqueue(db, { type: 'takes.join', payload: { contentId, chain: true }, idempotencyKey: `takes.join:chain:${contentId}`, allowRepeat: true, maxAttempts: 1 });
  clearAiEditWaitingReport(db, contentId);
  return { next: 'takes.join' };
}
