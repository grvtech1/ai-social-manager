// A finished reel: a video made outside the app's own render (a Stage import, a native 3D reel), filed with `timings.imported`. Whether a
// version has one is decided by that version's OWN latest render, never by another with equal inputs: two imports of one script are two
// different videos. Only the words around it may change here; the job that follows carries the render to keep (`keepRender`).
import fs from 'node:fs';
import { conflict } from '../core/errors.js';
import { canonicalJson, parseJson } from '../core/util.js';
import { enqueue, getJob, retryJob } from '../jobs/queue.js';
import { REFUSAL } from './edit-propose/policy.js';
import { withJoinedClip } from './editor-source.js';
import { withDelivery } from './delivery.js';
import { withLineFacts } from './line-facts.js';
import { renderFingerprintInput, validatePackage } from './package-schema.js';
import { addVersion, currentVersion, getItem } from './store.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';

const CAN_CHANGE = 'You can change its title, description, caption and hashtags: the finished video stays as it is.';
const WAY_OUT = '"Write a new script" makes a new version.';
// The animated presenter's video is made in this app: there is no Stage project to change.
const ANIMATED = 'This animated video is finished, so it stays as it is';
const ANIMATED_WAY_OUT = '"Write a new script" makes a new version.';
const SHOWN_LABELS = { aiGeneratedVisuals: 'AI', illustrativeVisuals: 'illustration' };

const packageOf = (db, versionId) => parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', versionId)?.package_json, null);
const isFinishedRender = (render) => Boolean(parseJson(render?.timings_json, null)?.imported);
const ownRender = (db, versionId) => db.get("SELECT * FROM renders WHERE version_id = ? AND status IN ('succeeded', 'pruned') ORDER BY created_at DESC, rowid DESC LIMIT 1", versionId);

/** The render of the finished reel a version has, or will get from its queued job; null for the app's own videos. Its file may be gone (assertReelFile). */
export function finishedReelOf(db, versionId) {
  const own = ownRender(db, versionId);
  if (own) return isFinishedRender(own) ? own : null;
  const job = db.get('SELECT payload_json FROM jobs WHERE idempotency_key = ?', `render:${versionId}`);
  const { keepRender = null } = parseJson(job?.payload_json, {});
  return keepRender ? db.get('SELECT * FROM renders WHERE id = ?', keepRender) ?? null : null;
}

/** The version's file is a finished reel now (none is only waiting for its copy job): a forced render would replace it. */
export const hasFinishedVideo = (db, versionId) => isFinishedRender(ownRender(db, versionId));

const currentReel = (db, contentId) => {
  const { current_version_id: versionId } = getItem(db, contentId);
  return versionId ? finishedReelOf(db, versionId) : null;
};

/** Was this reel animated in the app (api-animated.js)? A 3D reel is filed by the same job and carries its engine's scene map. */
function isAnimated(db, reel) {
  const { imported, sceneMap } = parseJson(reel.timings_json, {});
  return imported?.by === 'reels.render' && !sceneMap && packageOf(db, reel.version_id)?.presenter?.mode === 'animated';
}
const bakedWords = (db, reel) => (isAnimated(db, reel) ? ANIMATED : REFUSAL.baked);

/** Refuse a change that would replace the finished reel with an app render. The Edit screen's Apply says so first instead, and a forced render is his own ask. */
export function assertNotFinished(db, contentId) {
  const reel = currentReel(db, contentId);
  if (reel) throw conflict(isAnimated(db, reel) ? `${ANIMATED}. ${ANIMATED_WAY_OUT}` : `${REFUSAL.baked}. ${WAY_OUT}`, CAN_CHANGE);
}

const RECORDINGS = new Set(['presenter_video', 'avatar_video', 'audio_narration', 'take_video']);

/** What to say when a recording uploaded for a finished reel is only saved (`asset`: its row); null when it is used as always. */
export function notAppliedNote(db, asset) {
  const reel = asset.content_id && RECORDINGS.has(asset.kind) ? currentReel(db, asset.content_id) : null;
  return reel ? `Saved, not applied. ${bakedWords(db, reel)}.` : null;
}

export function assertReelFile(reel) {
  const gone = filmDeletedAt(reel);
  if (gone) throw conflict(filmDeletedLine(gone), 'To change its words, import the finished video again.');
  if (!reel.video_path || !fs.existsSync(reel.video_path)) throw conflict('The finished video file is missing', 'Import the finished video again, then change its words.');
}

/** What of a package is in the picture and the sound: the app's own fingerprint input, the card style, and the take and voice choices the next join reads. */
function videoInputs(pkg) {
  const { disclosures: _labels, ...input } = renderFingerprintInput(pkg, null);
  return canonicalJson({ ...input, cardStyle: pkg.cardStyle ?? null, takePlan: pkg.takePlan ?? null, pickedSeeds: pkg.voice?.pickedSeeds ?? null });
}

/** Why `after` may not keep the video of `before`; null when only the words around it differ. A label for AI-made or illustrative pictures may be added, never taken away. */
function whyNotKept(before, after) {
  const today = validatePackage(withDelivery(before)); // as a save today would store it
  const was = today.ok ? today.value : before;
  if (videoInputs(was) !== videoInputs(after)) return REFUSAL.baked;
  const gone = Object.keys(SHOWN_LABELS).find((k) => was.disclosures[k] && !after.disclosures[k]);
  return gone ? `The ${SHOWN_LABELS[gone]} label stays on once it is set.` : null;
}

/** Queue the job that gives `versionId` the file of `reel` (jobs/handlers.js content.render). */
export function keepReel(db, contentId, versionId, reel) {
  assertReelFile(reel);
  return enqueue(db, { type: 'content.render', payload: { contentId, chain: true, versionId, keepRender: reel.id }, idempotencyKey: `render:${versionId}`, maxAttempts: 2 });
}

/** Render was asked while the current version's reel only waits for its copy job: that job (again when it stopped); null in every other case. */
export function retryKeptReel(db, contentId) {
  const { current_version_id: versionId } = getItem(db, contentId);
  if (!versionId || ownRender(db, versionId) || !finishedReelOf(db, versionId)) return null;
  const job = db.get('SELECT id, status FROM jobs WHERE idempotency_key = ?', `render:${versionId}`);
  return ['queued', 'running'].includes(job.status) ? getJob(db, job.id) : retryJob(db, job.id);
}

/** The reel a render job must copy: the version's own, or the one the job carries when only words were changed again since it was queued. */
export function reelForJob(db, version, { versionId = null, keepRender = null }) {
  const own = finishedReelOf(db, version.id);
  if (own || !keepRender || versionId === version.id || ownRender(db, version.id)) return own;
  const asked = packageOf(db, versionId);
  return asked && !whyNotKept(asked, version.package) ? db.get('SELECT * FROM renders WHERE id = ?', keepRender) ?? null : null;
}

/**
 * His saved package (PUT /api/content/:id/package) as a new version: { version, keepsReel }. A finished reel keeps its video
 * (its job is queued here, with the version); a change of its picture or sound is refused and nothing is stored. On any other
 * video his Edit cuts stay: a page sends the presenter as saved, and the joined clip takes its place (editor-source.js).
 */
export function saveOwnerEdit(db, contentId, pkg, note) {
  return db.tx(() => {
    const { current_version_id: before } = getItem(db, contentId);
    const reel = currentReel(db, contentId);
    const saved = currentVersion(db, contentId);
    const whole = reel || !saved ? pkg : withJoinedClip(db, saved, pkg);
    const version = addVersion(db, contentId, withLineFacts(db, whole), { createdBy: 'user', note, actor: 'owner' });
    if (!reel) return { version, keepsReel: false };
    const was = packageOf(db, before);
    const refused = was ? whyNotKept(was, version.package) : REFUSAL.baked;
    if (refused) throw conflict(refused === REFUSAL.baked ? bakedWords(db, reel) : refused, CAN_CHANGE);
    keepReel(db, contentId, version.id, reel);
    return { version, keepsReel: true };
  });
}
