// Where the face of a face-first video stands for its captions, as the render will have it (src/media/render.js captionClearance, face-caption-zone.js). The render
// measures it on the cut-out it makes of him, for the studio or for his look with depth; without one the captions keep Setup's bottom safe area. Read by the player
// of the Edit screen (cap.sample.js captionSpot) and by the still of Captions and sound.
import { parseJson } from '../core/util.js';
import { faceFirstVideo } from '../looks/shot-blocks.js';
import { faceCaptionZone } from '../media/face-caption-zone.js';
import { lookOf } from '../media/look.js';

const RECENT = 8;
const cutOut = (pkg) => pkg.presenter?.background === 'studio' || lookOf(pkg) === 'depth';

/** { safeBottom, faceTop?, faceBottom? } in px of the 1080x1920 frame (head and neck once it was made that way), or null: this video does not measure his face. */
export function captionFace(db, settings, contentId, pkg) {
  if (!faceFirstVideo(settings, pkg) || !cutOut(pkg)) return null;
  const last = db.all(
    `SELECT r.timings_json, v.package_json FROM renders r JOIN content_versions v ON v.id = r.version_id
     WHERE r.content_id = ? AND r.status IN ('succeeded', 'preview') ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
    contentId, RECENT,
  ).find((r) => cutOut(parseJson(r.package_json, {})));
  const { status, faceTop, faceBottom } = parseJson(last?.timings_json, {}).captionClearance ?? {};
  if (status === 'unknown') return null; // the cut-out did not work on this computer
  const { safeBottom } = faceCaptionZone(settings, { face: true, faceMeasured: true });
  return { safeBottom, ...(status === 'measured' ? { faceTop, faceBottom } : {}) };
}
