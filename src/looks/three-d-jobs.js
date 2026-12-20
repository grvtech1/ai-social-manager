// Which engine.reels jobs are the 3D shots of a video: a PREVIEW or a MASTER (the full-size shot, P06 C1) whose spec folder is exactly <reels folder>/_shots/<video id>/<line id> (the
// folder src/reels/write-spec.js makes) and whose payload names the video. A job that only ends in the same folder names, somewhere else,
// is not one. Reads only. Shared by the 3D adapter (the state of one shot), the remake rules (the waiting and remake caps) and the Make
// screen overlay.
//   threeDJobs(db, contentId, { root }?) -> frozen [{ row, lineId, specName, mode }], newest first (the job row is the database's own; mode 'preview' | 'master')
//   activeMasterJobs(db) -> frozen [job row], every master job that is queued, running or paused (the rollback check and the Make screen: an older app cannot read it)
// `root` = the reels folder (default: the one the shot writer uses, reelsProjectsRoot()).
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from '../core/util.js';
import { SHOTS_FOLDER } from '../reels/write-spec.js';
import { reelsProjectsRoot } from '../web/reels-paths.js';

const RECENT_JOBS = 200;
const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));

/** The reels folder as the shot writer sees it (its real path); a folder that is not there is compared as written. */
function realRoot(root) {
  if (typeof root !== 'string' || !root) return null;
  try {
    return fs.realpathSync.native(root);
  } catch {
    return path.resolve(root);
  }
}

/** The line id of a spec folder that is exactly <root>/_shots/<video id>/<line id>, or null when the folder is not that. */
function lineOfFolder(projectDir, contentId, root) {
  if (typeof projectDir !== 'string' || !projectDir) return null;
  const dir = path.resolve(projectDir);
  const lineId = path.basename(dir);
  return fold(dir) === fold(path.join(root, SHOTS_FOLDER, contentId, lineId)) ? lineId : null;
}

export function threeDJobs(db, contentId, { root = reelsProjectsRoot() } = {}) {
  const base = realRoot(root);
  if (!base) return Object.freeze([]);
  const rows = db.all(
    `SELECT * FROM jobs WHERE type = 'engine.reels'
       AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.contentId') END = ?
       AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.mode') END IN ('preview', 'master')
     ORDER BY created_at DESC, id DESC LIMIT ?`, contentId, RECENT_JOBS,
  );
  const found = rows.flatMap((row) => {
    const payload = parseJson(row.payload_json, null);
    const lineId = lineOfFolder(payload?.projectDir, contentId, base);
    return lineId && typeof payload.specFile === 'string' ? [Object.freeze({ row, lineId, specName: path.basename(payload.specFile), mode: payload.mode })] : [];
  });
  return Object.freeze(found);
}

/** The master jobs that are queued, running or paused (any video). A master job cannot be read by the build before master, so a rollback waits for these. */
export function activeMasterJobs(db) {
  return Object.freeze(db.all(
    `SELECT * FROM jobs WHERE type = 'engine.reels' AND status IN ('queued', 'running', 'paused')
       AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.mode') END = 'master'
     ORDER BY created_at, id`,
  ));
}
