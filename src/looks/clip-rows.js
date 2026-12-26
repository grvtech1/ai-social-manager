// The state of an AI clip shot (P1D D5), read from the ai_clip_runs rows: the newest run of this video, for the script now, that holds a
// point of the line. A preview run (src/cloud/ai-clips.js) only makes the clip; Next: Check puts it into the video. Reads only.
//   clipRowState(db, { contentId, versionId, lineId }) -> frozen { state, seconds, error, clip }
//     state: 'none' | 'queued' | 'making' | 'ready' | 'failed' | 'gone'; clip = { assetId, prompt, show: 'full' | 'half' } when ready.
//   withClipStates(db, { contentId, versionId, shots }) -> the shots of shot-rows.js with the clip lines read from the runs
//   readyClips(db, { contentId, versionId, lineIds }) -> frozen { lineId: clip } for the lines whose clip is made
//   clipRunActive / activeClipLines / clipRunCounts / clipLinesOf: what the runs of one video hold, for the one-run rule, the caps and the 2-clip limit
import { clipPath } from './clip-files.js';
import { starterShot } from '../cloud/ai-clips-rules.js';
import { parseJson } from '../core/util.js';
import { plainFailure } from './shot-rows.js';

const RECENT_RUNS = 20;
const STATE_OF = Object.freeze({ queued: 'queued', uploading: 'queued', processing: 'queued', running: 'making', importing: 'making' });
const FIX = 'Try again later or choose another look.';
const GONE = Object.freeze({ message: 'The AI clip of this shot is gone.', fix: 'Make this shot again.' });
const NOT_MADE = 'The AI clip was not made.';

const list = (v) => (Array.isArray(v) ? v : []);
const result = (state, over = {}) => Object.freeze({ state, seconds: null, error: null, previewUrl: null, clip: null, ...over });
const failed = (raw) => result('failed', { error: Object.freeze({ message: plainFailure(raw || NOT_MADE), fix: FIX }) });

/** The newest run of this video, for this script version, that has a point for the line: { run, task } or null. */
function newestRun(db, { contentId, versionId, lineId }) {
  const rows = db.all("SELECT status, tasks_json, result_json, error FROM ai_clip_runs WHERE content_id = ? AND version_id = ? AND status != 'cancelled' ORDER BY created_at DESC, id DESC LIMIT ?", contentId, versionId, RECENT_RUNS);
  for (const run of rows) {
    const task = list(parseJson(run.tasks_json, [])).find((t) => t?.sceneId === lineId);
    if (task) return { run, task };
  }
  return null;
}

const clipUrl = (contentId, assetId) => `/api/content/${encodeURIComponent(contentId)}/clips/${encodeURIComponent(assetId)}`;

/** The clip's asset is still a clip of this video and its file can be opened. */
function assetThere(db, contentId, assetId) {
  const row = typeof assetId === 'string' ? db.get("SELECT path FROM assets WHERE id = ? AND kind = 'ai_video' AND content_id = ?", assetId, contentId) : null;
  return clipPath(row?.path) !== null;
}

/** Why the run left no clip for the line: what the run said of the line, else of the whole run. */
function whyNot(run, lineId) {
  const said = list(parseJson(run.result_json, null)?.failed).find((f) => String(f).startsWith(`${lineId}: `));
  return said ? String(said).slice(lineId.length + 2) : run.error;
}

function doneState({ run, task }, { contentId, lineId }, db) {
  const made = list(parseJson(run.result_json, null)?.clips).find((c) => c?.sceneId === lineId);
  if (!made) return failed(whyNot(run, lineId));
  if (!assetThere(db, contentId, made.assetId)) return result('gone', { error: GONE });
  return result('ready', {
    seconds: task.seconds,
    previewUrl: clipUrl(contentId, made.assetId),
    clip: Object.freeze({ assetId: made.assetId, prompt: String(task.shot ?? ''), show: task.shape === 'portrait' ? 'full' : 'half' }),
  });
}

export function clipRowState(db, shot) {
  const found = newestRun(db, shot);
  if (!found) return result('none');
  const { status } = found.run;
  if (Object.hasOwn(STATE_OF, status)) return result(STATE_OF[status]);
  if (status === 'done') return doneState(found, shot, db);
  return status === 'failed' ? failed(found.run.error) : result('none'); // a cancelled run made nothing
}

/** The clip the script shows on the line (after Next: Check), or null: a picture of the line when no run of this version made one. */
const shownClip = (db, contentId, scene) => (scene?.broll?.kind === 'ai' && assetThere(db, contentId, scene.broll.assetId) ? clipUrl(contentId, scene.broll.assetId) : null);

/** `pkg` = the script now: a clip line whose scene has no shot written (starterShot) says `needsShot`, so the screen asks him for it. */
export function withClipStates(db, { contentId, versionId, shots, pkg = null }) {
  if (typeof versionId !== 'string') return shots;
  return Object.freeze(shots.map((s) => {
    if (s.look !== 'clip') return s;
    const { state, seconds, error, previewUrl } = clipRowState(db, { contentId, versionId, lineId: s.lineId });
    const scene = pkg?.scenes?.find((x) => x.id === s.lineId);
    return Object.freeze({ ...s, state, seconds, error, previewUrl: previewUrl ?? (state === 'none' ? shownClip(db, contentId, scene) : null), needsShot: !scene || !starterShot(scene), progress: null, position: null, ahead: Object.freeze([]) });
  }));
}

export function readyClips(db, { contentId, versionId, lineIds }) {
  const found = lineIds.map((lineId) => [lineId, clipRowState(db, { contentId, versionId, lineId }).clip]).filter(([, clip]) => clip);
  return Object.freeze(Object.fromEntries(found));
}

// ---- counts and limits (the runs of one video) ----

const ACTIVE = Object.freeze(Object.keys(STATE_OF));
const IS_ACTIVE = `status IN (${ACTIVE.map(() => '?').join(', ')})`;
const IS_PREVIEW = "CASE WHEN json_valid(tasks_json) THEN EXISTS (SELECT 1 FROM json_each(tasks_json) WHERE json_extract(value, '$.preview') = 1) ELSE 0 END = 1";
const sceneIds = (tasksJson) => list(parseJson(tasksJson, [])).map((t) => t?.sceneId).filter((id) => typeof id === 'string');

/** A clip run of this video is queued or making (any script version: the cloud allows one run at a time per video). */
export function clipRunActive(db, contentId) {
  return Boolean(db.get(`SELECT 1 AS found FROM ai_clip_runs WHERE content_id = ? AND ${IS_ACTIVE} LIMIT 1`, contentId, ...ACTIVE));
}

/** The line ids that a queued or making clip run of this script version holds. */
export function activeClipLines(db, { contentId, versionId }) {
  const rows = db.all(`SELECT tasks_json FROM ai_clip_runs WHERE content_id = ? AND version_id = ? AND ${IS_ACTIVE}`, contentId, versionId, ...ACTIVE);
  return Object.freeze([...new Set(rows.flatMap((r) => sceneIds(r.tasks_json)))]);
}

/**
 * What AI clip runs add to the caps of the shot jobs (remake-service): `made` = preview runs of this script version that were not
 * cancelled (shots made again); `waiting` = preview runs of this video that are queued or making.
 */
export function clipRunCounts(db, { contentId, versionId }) {
  const made = db.get(`SELECT COUNT(*) AS n FROM ai_clip_runs WHERE content_id = ? AND version_id = ? AND status != 'cancelled' AND ${IS_PREVIEW}`, contentId, versionId).n;
  const waiting = db.get(`SELECT COUNT(*) AS n FROM ai_clip_runs WHERE content_id = ? AND ${IS_ACTIVE} AND ${IS_PREVIEW}`, contentId, ...ACTIVE).n;
  return Object.freeze({ made, waiting });
}

/** The lines that use one of the clips a video may have: a run of this script version (not cancelled) or a clip the script shows now. */
export function clipLinesOf(db, { contentId, versionId, pkg }) {
  const rows = db.all("SELECT tasks_json FROM ai_clip_runs WHERE content_id = ? AND version_id = ? AND status != 'cancelled'", contentId, versionId);
  const shown = list(pkg?.scenes).filter((s) => s?.broll?.kind === 'ai').map((s) => s.id);
  return new Set([...rows.flatMap((r) => sceneIds(r.tasks_json)), ...shown]);
}
