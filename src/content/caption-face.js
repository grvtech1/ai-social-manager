// Where the face of a face-first video stands for its captions, as the render will have it (src/media/render.js captionClearance, face-caption-zone.js): in his place
// in the frame, when his head was measured in his takes; else as the render measures it on the cut-out it makes of him, for the studio or for his look with depth.
// Without either the captions keep Setup's bottom safe area. Read by the player of the Edit screen (cap.sample.js captionSpot) and by the still of Captions and sound.
import { chinAt, guessedChin } from '../../public/v5/features/edit/place.rule.js';
import { parseJson } from '../core/util.js';
import { withEditSettings } from '../media/edit-settings.js';
import { placing } from '../media/his-place.js';
import { JUMP_ZOOM } from '../media/split.js';
import { withHisTakes } from './editor-source.js';
import { currentVersion } from './store.js';
import { faceFirstVideo } from '../looks/shot-blocks.js';
import { faceCaptionZone } from '../media/face-caption-zone.js';
import { lookOf } from '../media/look.js';

const RECENT = 8;
const cutOut = (pkg) => pkg.presenter?.background === 'studio' || lookOf(pkg) === 'depth';

/** His hair and the lowest row of his chin in his place, and the bottom safe area of captions under it; while nobody measured his head only that area, where he stands
 * so low that they would lie on his mouth, else null. */
function inHisPlace(settings, pkg, his) {
  const place = his.at();
  const edited = withEditSettings(settings, pkg);
  const zone = (chin) => faceCaptionZone(edited, { face: true, faceMeasured: true, chin });
  if (!place.measured) {
    const low = zone(guessedChin(place));
    return low.capped ? { safeBottom: low.safeBottom } : null;
  }
  const faceBottom = chinAt(place, edited.presenter.jumpZoom ? JUMP_ZOOM : 0);
  return { safeBottom: zone(faceBottom).safeBottom, faceTop: place.hairAt, faceBottom };
}

/**
 * { safeBottom, faceTop?, faceBottom? } in px of the 1080x1920 frame (head and neck once they are known), or null: this video does not measure his face.
 * `his`: his place in it (src/media/his-place.js), when the caller has it already.
 */
export function captionFace(db, settings, contentId, saved, his = null) {
  const pkg = withHisTakes(saved);
  if (!faceFirstVideo(settings, pkg)) return null;
  const known = inHisPlace(settings, pkg, his ?? placing({ db, settings, version: currentVersion(db, contentId), pkg }));
  if (known?.faceBottom || !cutOut(pkg)) return known;
  const last = db.all(
    `SELECT r.timings_json, v.package_json FROM renders r JOIN content_versions v ON v.id = r.version_id
     WHERE r.content_id = ? AND r.status IN ('succeeded', 'preview') ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
    contentId, RECENT,
  ).find((r) => cutOut(parseJson(r.package_json, {})));
  const { status, faceTop, faceBottom } = parseJson(last?.timings_json, {}).captionClearance ?? {};
  if (status === 'unknown') return known; // the cut-out did not work on this computer
  const { safeBottom } = faceCaptionZone(settings, { face: true, faceMeasured: true, ...(status === 'measured' ? { chin: faceBottom } : {}) });
  return { safeBottom, ...(status === 'measured' ? { faceTop, faceBottom } : {}) };
}
