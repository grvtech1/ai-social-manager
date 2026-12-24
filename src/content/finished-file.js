// Whether the video is a finished file (a reel made outside the app) right now, by the render that is in use and not only by who made the
// current version. A caption-only version from the Post screen is made by 'user', yet its render is a copy of the finished one (render.js
// reuseRender copies timings_json), so `timings.imported` follows the video where `created_by` does not. Both reel makers write that flag
// (reels-render.js, riso/file/import-finished.js). The answer:
//   - the version was made by a reel maker                      -> finished
//   - a render of this version is marked imported                -> finished
//   - this version has its own app render                        -> not finished (the app replaced the file)
//   - no render of this version yet (one is queued): the newest finished render of the video decides, so the file is not treated as
//     an app video while its replacement has not come
import { parseJson } from '../core/util.js';
import { isBakedCreator } from './baked.js';

const isImported = (row) => Boolean(parseJson(row?.timings_json, null)?.imported);

/** `version` = the current version row ({ id, created_by }). */
export function isFinishedFile(db, contentId, version) {
  if (!version) return false;
  if (isBakedCreator(version.created_by)) return true;
  const own = db.all("SELECT timings_json FROM renders WHERE version_id = ? AND status = 'succeeded'", version.id);
  if (own.length) return own.some(isImported);
  return isImported(db.get("SELECT timings_json FROM renders WHERE content_id = ? AND status = 'succeeded' ORDER BY created_at DESC, rowid DESC LIMIT 1", contentId));
}
