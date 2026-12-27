// Why a video with a screen recording cannot be approved yet. Once approved it is never made again, so the version with
// a detail still visible would be the one posted: approve() (content/store.js) and the auto-publish rules ask here first.
import { parseJson } from '../core/util.js';
import { isDrawn } from '../media/screen-analyze.js';

const WAITS = 'A screen recording or this video is still being made again. Approve it when that is done.';
const CHANGED = 'A screen recording changed after this video was made. Make the video again, then approve it.';

/** Map(assetId → the sha of the hidden copy the render played, null for the recording itself). */
function played(render) {
  const listed = parseJson(render.assets_json, []).filter((a) => a.kind === 'screen_recording' && a.assetId).map((a) => [a.assetId, null]);
  const noted = (parseJson(render.timings_json, {})?.screen ?? []).map((e) => [e.assetId, e.cleanSha ?? null]);
  return new Map([...listed, ...noted]);
}

const waiting = (db, type, key, value) => Boolean(db.get(
  `SELECT 1 AS yes FROM jobs WHERE type = ? AND status IN ('queued', 'running', 'paused') AND json_extract(payload_json, '$.${key}') = ? LIMIT 1`,
  type, value,
));

/** A plain sentence, or null when nothing holds the video. `render` = the renders row he would approve. */
export function screenHold(db, contentId, render) {
  const recordings = played(render);
  if (!recordings.size) return null;
  if (waiting(db, 'content.render', 'contentId', contentId)) return WAITS;
  for (const [assetId, sha] of recordings) {
    if (waiting(db, 'screen.analyze', 'assetId', assetId)) return WAITS;
    const row = db.get('SELECT meta_json FROM assets WHERE id = ?', assetId);
    if (!row) continue;
    const scan = parseJson(row.meta_json, {})?.screen;
    if ((scan?.clean?.sha ?? null) !== sha || (scan && !isDrawn(scan))) return CHANGED;
  }
  return null;
}
