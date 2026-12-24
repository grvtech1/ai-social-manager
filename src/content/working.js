// Is the app at work on this video? One rule for every start that would work against it.
import { activeVoiceRun } from '../cloud/voice-runs.js';

/** A job of this video waits or runs. A shot of the Make screen (a Real screen capture, a 3D preview) never changes the video, so it does not make it busy. */
export const hasWorkingJob = (db, contentId) => Boolean(db.get(
  `SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND json_extract(payload_json, '$.contentId') = ?
   AND type != 'shot.render' AND NOT (type = 'engine.reels' AND json_extract(payload_json, '$.mode') = 'preview')`,
  contentId,
));

/** Such a job, a voice run or a clip run. A new start would work against it, and a paid voice would be paid for nothing. */
export const isWorking = (db, contentId) => hasWorkingJob(db, contentId) || Boolean(activeVoiceRun(db, contentId)
  ?? db.get("SELECT 1 FROM ai_clip_runs WHERE content_id = ? AND status IN ('queued','uploading','processing','running','importing')", contentId));

export const WORKING_NOW = 'The app is working on this video now. Wait until it is done.';
