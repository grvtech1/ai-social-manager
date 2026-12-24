// His saved edit of a package (PUT /api/content/:id/package) when the video in use is a finished reel, made outside the app's own
// render: only the words around it may change, and the new version keeps its file. An edit of its picture or sound would replace it
// with an app render, so it is refused here with the app's own words for that; the Edit screen says so before Apply (baked.js).
import { addVersion, getItem, latestRender } from './store.js';
import { REFUSAL } from './edit-propose/policy.js';
import { conflict } from '../core/errors.js';
import { finishedRenderOf, reusableFinishedRender } from '../media/render.js';
import { isFinishedRender } from '../media/finished-render.js';

/** The current version's video is a finished reel: by its own render, or (its render job still waiting) by the one it will keep. */
function finishedInUse(db, settings, contentId) {
  const { current_version_id: versionId } = getItem(db, contentId);
  const own = versionId ? latestRender(db, versionId) : null;
  return own ? isFinishedRender(own) : Boolean(finishedRenderOf(db, settings, contentId));
}

/** Store his edit as a new version: { version, keepsReel }. Refused edits store nothing (his OK and the posts stay). */
export function saveOwnerEdit(db, settings, contentId, pkg, note) {
  return db.tx(() => {
    const finished = finishedInUse(db, settings, contentId);
    const version = addVersion(db, contentId, pkg, { createdBy: 'user', note, actor: 'owner' });
    const keepsReel = Boolean(reusableFinishedRender(db, settings, contentId));
    if (finished && !keepsReel) {
      throw finishedRenderOf(db, settings, contentId)
        ? conflict('The finished video file is missing', 'Import the finished video again, then change its words.')
        : conflict(REFUSAL.baked, 'Here you can change its title, description, caption and hashtags: the finished video stays as it is.');
    }
    return { version, keepsReel };
  });
}
