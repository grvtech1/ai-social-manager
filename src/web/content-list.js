// v2 Videos list (9 Nov fix): what GET /api/content adds to each row so the list can show the real video. coverUrl is the /files/ address
// of the cover of the LATEST finished render of the CURRENT version (the render the video page shows), only when that file is on disk
// inside the data folder (else the row shows a placeholder); renderedAt is when that render was made; topic is the title of the topic the
// video came from; editable says whether the v5 Edit screen can open it; cloudRender whether a cloud batch is making it. One query each for the renders,
// the topics, the approvals, the editable versions and the cloud batches, whatever the length of the list. The rows given are not edited.
import fs from 'node:fs';
import { mediaUrl } from './http.js';
import { RECORDING_PROVIDER } from '../content/recording-origin.js';
import { TAKE_KIND } from '../content/takes-job.js';
import { LOCKED, planHeldFor } from '../content/presenter-actions.js';
import { editsWaiting } from '../content/waiting-edit.js';
import { filesMissing } from '../content/files-missing.js';
import { hearings } from '../content/hears.js';
import { getSettings } from '../core/settings.js';
import { parseJson } from '../core/util.js';
import { asideOf } from '../content/set-aside.js';
import { filmGone } from '../media/film-gone.js';

const marks = (n) => Array.from({ length: n }, () => '?').join(',');

function latestRenders(db, versionIds) {
  if (!versionIds.length) return new Map();
  const rows = db.all(`SELECT version_id, dir, video_path, cover_path, created_at FROM renders WHERE status = 'succeeded' AND version_id IN (${marks(versionIds.length)}) ORDER BY created_at DESC, rowid DESC`, ...versionIds);
  const latest = new Map();
  for (const r of rows) if (!latest.has(r.version_id)) latest.set(r.version_id, r);
  return latest;
}

function topicTitles(db, topicIds) {
  if (!topicIds.length) return new Map();
  return new Map(db.all(`SELECT id, title FROM topics WHERE id IN (${marks(topicIds.length)})`, ...topicIds).map((t) => [t.id, t.title]));
}

// The approval a publish or a retry is bound to: the newest approval of the video that is approved and not revoked (store.js activeApproval).
function activeApprovals(db, contentIds) {
  if (!contentIds.length) return new Map();
  const rows = db.all(`SELECT id, content_id FROM approvals WHERE decision = 'approved' AND revoked_at IS NULL AND content_id IN (${marks(contentIds.length)}) ORDER BY created_at DESC, rowid DESC`, ...contentIds);
  const latest = new Map();
  for (const r of rows) if (!latest.has(r.content_id)) latest.set(r.content_id, r.id);
  return latest;
}

// The versions the v5 Edit screen can open: made from his recording (recording-origin.js) or split into lines. -> Map version id ->
// true when it starts from his recording (false for a lines video from a script); a version that is not editable is not in it.
const FROM_RECORDING = "(json_extract(package_json, '$.generation.method') = 'manual' AND json_extract(package_json, '$.generation.provider') = ?)";
export function editableVersions(db, versionIds) {
  if (!versionIds.length) return new Map();
  // CASE + json_valid: a damaged package is simply not editable, never an error for the whole list.
  const sql = `SELECT id, CASE WHEN json_valid(package_json) THEN COALESCE(${FROM_RECORDING}, 0) ELSE 0 END AS recording FROM content_versions
    WHERE id IN (${marks(versionIds.length)}) AND CASE WHEN json_valid(package_json) THEN ${FROM_RECORDING} OR json_extract(package_json, '$.takePlan.engine') = 'lines' ELSE 0 END`;
  return new Map(db.all(sql, RECORDING_PROVIDER, ...versionIds, RECORDING_PROVIDER).map((r) => [r.id, r.recording === 1]));
}

// The videos in a cloud batch that has not ended. Its jobs carry only the batch, so nothing on the video itself says it is being rendered.
// -> Map content id -> 'queued' (the batch is still collecting) or 'running'.
function cloudRenders(db) {
  const rows = db.all("SELECT status, content_ids_json FROM cloud_batches WHERE status NOT IN ('done', 'failed')");
  const waits = (r) => r.status.startsWith('collecting');
  const inOrder = [...rows.filter(waits), ...rows.filter((r) => !waits(r))]; // running wins
  return new Map(inOrder.flatMap((r) => parseJson(r.content_ids_json, []).map((id) => [id, waits(r) ? 'queued' : 'running'])));
}

// The versions whose picture plan is made and waits for his OK (an AI-voice video is not made before it). -> Set of version ids.
function plansWaiting(db, versionIds) {
  if (!versionIds.length) return new Set();
  const rows = db.all(`SELECT id, content_id, package_json FROM content_versions WHERE id IN (${marks(versionIds.length)})
    AND CASE WHEN json_valid(package_json) THEN json_type(package_json, '$.fullAi') = 'object' AND json_type(package_json, '$.storyboard') = 'object' ELSE 0 END`, ...versionIds);
  const settings = rows.length ? getSettings(db) : null;
  return new Set(rows.filter((r) => planHeldFor(db, settings, r.content_id, parseJson(r.package_json, {}))).map((r) => r.id));
}

const coverOf = (render, dataDir) => (render?.cover_path && fs.existsSync(render.cover_path) ? mediaUrl(dataDir, render.cover_path) : null);

// His own press deleted the film (src/ops/films.js): the row says when, and where to watch. No field for any other row.
function filmGoneOf(db, contentId, render) {
  const gone = filmGone(db, contentId, render);
  return gone ? { filmDeleted: gone } : {};
}

// The record of a take holds every word of it (100 KB and more): it is opened once, and again only when its size has changed.
const seenTakes = new WeakMap(); // db -> Map take id -> { size, measured }
function isMeasured(db, { id, size }) {
  if (!seenTakes.has(db)) seenTakes.set(db, new Map());
  const seen = seenTakes.get(db);
  if (seen.get(id)?.size !== size) {
    const seconds = db.get("SELECT CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.takeLook.seconds') END AS seconds FROM assets WHERE id = ?", id)?.seconds;
    seen.set(id, { size, measured: seconds > 0 });
  }
  return seen.get(id).measured;
}

// A video with no cover yet: a still of his newest take that has been measured (the Takes screen's own stills, made once and one
// at a time by src/media/take-frames.js). A damaged take record is no still, never an error.
function takeStills(db, contentIds) {
  if (!contentIds.length) return new Map();
  const rows = db.all(`SELECT id, content_id, octet_length(meta_json) AS size FROM assets WHERE kind = ? AND content_id IN (${marks(contentIds.length)}) ORDER BY created_at DESC, id DESC`, TAKE_KIND, ...contentIds);
  const latest = new Map();
  for (const r of rows) if (!latest.has(r.content_id) && isMeasured(db, r)) latest.set(r.content_id, `/api/takes/${r.id}/frame?t=0`);
  return latest;
}

/** listExtras(db, items, dataDir) -> new rows: each item plus { coverUrl, frameUrl, renderedAt, topic, approvalId } (null when unknown), editable, fromRecording, cloudRender ('queued', 'running' or null), planWaits, editWaits (he changed it in Edit after it was made), noWords (files of his that are in no edit: { files, names }) hears (the sentence while his edit waits for the words of a file) and hearsBeside (the same beside his own edit, which waits for nothing). */
export function listExtras(db, items, dataDir) {
  if (!items.length) return [];
  const unique = (pick) => [...new Set(items.map(pick).filter(Boolean))];
  const versionIds = unique((i) => i.current_version_id);
  const renders = latestRenders(db, versionIds);
  const topics = topicTitles(db, unique((i) => i.topic_id));
  const approvals = activeApprovals(db, unique((i) => i.id));
  const editable = editableVersions(db, versionIds);
  const cloud = cloudRenders(db);
  const edits = editsWaiting(db);
  const waiting = plansWaiting(db, unique((i) => (i.state === 'scripted' ? i.current_version_id : null)));
  const his = items.filter((i) => editable.get(i.current_version_id) && !LOCKED.has(i.state)).map((i) => i.id);
  const [missing, heard] = [filesMissing(db, his), hearings(db, his)];
  const aside = asideOf(db, items);
  const covers = new Map(items.map((i) => [i.id, coverOf(renders.get(i.current_version_id), dataDir)]));
  const stills = takeStills(db, items.filter((i) => !covers.get(i.id)).map((i) => i.id));
  return items.map((i) => {
    const render = renders.get(i.current_version_id) ?? null;
    return { ...i, aside: aside.get(i.id), coverUrl: covers.get(i.id), frameUrl: stills.get(i.id) ?? null, renderedAt: render?.created_at ?? null, topic: topics.get(i.topic_id) ?? null, approvalId: approvals.get(i.id) ?? null, editable: editable.has(i.current_version_id), fromRecording: editable.get(i.current_version_id) === true, cloudRender: cloud.get(i.id) ?? null, planWaits: waiting.has(i.current_version_id), editWaits: edits.has(i.id), soundWaits: edits.get(i.id) === 'sound', noWords: missing.get(i.id) ?? null, hears: heard.get(i.id)?.hears ?? null, hearsBeside: heard.get(i.id)?.beside ?? null, ...filmGoneOf(db, i.id, render) };
  });
}
