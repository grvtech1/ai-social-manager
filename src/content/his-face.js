// Whether the app knows where his head is in this video, and what it can do when it does not: a stamp, a tag or a print hung by a guess could lie on his face
// (src/media/footage-effects.js), so those wait until his takes are measured (the job takes.face, takes-job.js scanTakeFaces).
import { parseJson } from '../core/util.js';
import { headIn } from '../media/his-place.js';
import { facePython } from '../media/take-face.js';
import { withHisTakes } from './editor-source.js';

const COVERS = 'A stamp, a tag or a print could cover it, so choose something else';
/** Said to him where he wants one of those. */
export const FACE_WHY = Object.freeze({
  looking: 'The app is looking for your face in this take first. This can take a few minutes.',
  again: 'The app could not finish its search for your face. It tries again each time you open this page.',
  not_found: `The app could not find your face in this take. ${COVERS}, or record again with your whole face in the picture.`,
  no_tool: `This computer has no tool that finds your face. ${COVERS}.`,
});

/**
 * { state, why?, job? }: 'measured'; 'can' (nobody has looked yet, or that search broke off: POST .../takes/face starts it); 'looking' (`job`: its id); 'not_found' (it looked at every take, or could
 * not read one); 'no_tool' (this computer has no Python with MediaPipe).
 */
export function faceState(db, contentId, pkg, { can = Boolean(facePython()) } = {}) {
  if (headIn(db, withHisTakes(pkg))) return { state: 'measured' };
  const job = db.get("SELECT id, status, created_at FROM jobs WHERE type = 'takes.face' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", contentId);
  if (job && ['queued', 'running', 'paused'].includes(job.status)) return { state: 'looking', job: job.id, why: FACE_WHY.looking };
  const looked = job?.status === 'succeeded' ? job.created_at : ''; // one that failed or was stopped has not looked
  const takes = db.all("SELECT meta_json, created_at FROM assets WHERE kind = 'take_video' AND content_id = ?", contentId);
  if (!takes.some((take) => !parseJson(take.meta_json, {}).takeFace && looked < take.created_at)) return { state: 'not_found', why: FACE_WHY.not_found };
  return can ? { state: 'can', why: job && !looked ? FACE_WHY.again : FACE_WHY.looking } : { state: 'no_tool', why: FACE_WHY.no_tool };
}
