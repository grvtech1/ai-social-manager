// Which engine.reels jobs are the 3D shots of a video: a PREVIEW or a MASTER (the full-size shot, P06 C1) whose spec folder is exactly <reels folder>/_shots/<video id>/<line id> (the
// folder src/reels/write-spec.js makes) and whose payload names the video. A job that only ends in the same folder names, somewhere else,
// is not one. Reads only. Shared by the 3D adapter (the state of one shot), the remake rules (the waiting and remake caps) and the Make
// screen overlay.
//   threeDJobs(db, contentId, { root }?) -> frozen [{ row, lineId, specName, mode }], newest first (the job row is the database's own; mode 'preview' | 'master')
//   activeMasterJobs(db) -> frozen [job row], every master job that is queued, running or paused (the rollback check and the Make screen: an older app cannot read it)
//   specNameOf(textHash, action, key?) -> the spec file name of a shot: its words, "repair" for Repair and "object" for one real object (Word keeps the plain name), and for a gauge or a comparison
//            (P10 E1) the action with the 8 hex letters naming its object (object-page.js objectKey): another value is another file, so an old shot is never shown for it
//   choiceNow(jobs, { lineId, textHash }) -> { action: 'word' | 'repair' | 'object' | 'gauge' | 'compare', key: string | null } | null, what this line's 3D shot shows: the choice of the newest preview
//            job of its words that was not cancelled (null: no such job). The choice is kept nowhere else, so the preview, the master and the saved shot read the same one.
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

export const TEMPLATES = Object.freeze({ word: 'hero3d', repair: 'repair3d', object: 'model3d', gauge: 'gauge3d', compare: 'compare3d' }); // the templates spec-from-line.js writes, by his choice
export const OBJECT_ACTIONS = Object.freeze(['gauge', 'compare']); // the shots of a proven number (object-input.js); 'object' is one real thing
const PLAIN_NAMED = Object.freeze(['repair', 'object']);
const SPEC_NAME = /^([^.]+?)(?:\.(repair|object)|\.(gauge|compare)-([0-9a-f]{8}))?\.spec\.json$/;

export const specNameOf = (textHash, action, key) => `${textHash}${PLAIN_NAMED.includes(action) ? `.${action}` : OBJECT_ACTIONS.includes(action) ? `.${action}-${key}` : ''}.spec.json`;

/** What a spec file name says: { textHash, action, key }, or null when it is not one of ours. */
export function choiceOfName(name) {
  const m = SPEC_NAME.exec(String(name));
  return m ? { textHash: m[1], action: m[3] ?? m[2] ?? 'word', key: m[4] ?? null } : null;
}

export function choiceNow(jobs, { lineId, textHash }) {
  for (const j of jobs) {
    const c = j.mode === 'preview' && j.row.status !== 'cancelled' && fold(j.lineId) === fold(lineId) ? choiceOfName(j.specName) : null;
    if (c && fold(c.textHash) === fold(textHash)) return { action: c.action, key: c.key };
  }
  return null;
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
