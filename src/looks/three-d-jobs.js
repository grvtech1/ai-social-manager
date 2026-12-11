// Which engine.reels jobs are the 3D shots of a video: a preview whose spec folder is <reels folder>/_shots/<video id>/<line id> (the folder
// src/reels/write-spec.js makes) and whose payload names the video. Reads only. Shared by the 3D adapter (the state of one shot), the
// remake rules (the waiting and remake caps) and the Make screen overlay.
//   threeDJobs(db, contentId) -> frozen [{ row, lineId, specName }], newest first (the job row is the database's own)
import path from 'node:path';
import { parseJson } from '../core/util.js';
import { SHOTS_FOLDER } from '../reels/write-spec.js';

const RECENT_JOBS = 200;
const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));

/** The line id of a spec folder <...>/_shots/<video id>/<line id>, or null when the folder is not that. */
function lineOfFolder(projectDir, contentId) {
  if (typeof projectDir !== 'string') return null;
  const dir = path.resolve(projectDir);
  const video = path.dirname(dir);
  const ok = fold(path.basename(video)) === fold(contentId) && fold(path.basename(path.dirname(video))) === fold(SHOTS_FOLDER);
  return ok ? path.basename(dir) : null;
}

export function threeDJobs(db, contentId) {
  const rows = db.all(
    `SELECT * FROM jobs WHERE type = 'engine.reels' AND json_valid(payload_json) AND json_extract(payload_json, '$.contentId') = ?
     ORDER BY created_at DESC, id DESC LIMIT ?`, contentId, RECENT_JOBS,
  );
  const found = rows.flatMap((row) => {
    const payload = parseJson(row.payload_json, null);
    const lineId = lineOfFolder(payload?.projectDir, contentId);
    return lineId && typeof payload.specFile === 'string' ? [Object.freeze({ row, lineId, specName: path.basename(payload.specFile) })] : [];
  });
  return Object.freeze(found);
}
