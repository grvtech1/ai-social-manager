// The upload an earlier try made, kept as session.earlier when a post is scheduled again with a new cover or Trial
// Reel choice: what the platform says about it, asked before anything new is sent.
import { instagramContainerStatus, instagramFindRecent, instagramMedia, instagramToken } from './instagram.js';
import { facebookReelStatus, facebookToken } from './facebook.js';

// Instagram's container codes that say "not published". Any other code (PUBLISHED, a new or a missing one) does not.
const CONTAINER_NOT_PUBLISHED = Object.freeze(['FINISHED', 'IN_PROGRESS', 'ERROR', 'EXPIRED']);

/** What a changed choice leaves of the saved progress: the earlier upload to check, or null when none was ever made. */
export function keptForCheck(platform, session) {
  const earlier = session?.earlier ?? session;
  const made = platform === 'instagram' ? earlier?.containerId || earlier?.mediaId : platform === 'facebook' ? earlier?.videoId : null;
  return made ? { earlier } : null;
}

async function checkInstagram({ db, secrets, settings, earlier, caption, lookup }) {
  const { access_token: token, user_id: userId } = await instagramToken({ db, secrets });
  const version = settings.publishing.instagram.graphVersion;
  if (earlier.mediaId) {
    const media = await instagramMedia({ token, version, mediaId: earlier.mediaId });
    return { found: { remoteId: earlier.mediaId, url: media.permalink } };
  }
  const { code } = await instagramContainerStatus({ token, version, containerId: earlier.containerId });
  if (code !== 'PUBLISHED' && !CONTAINER_NOT_PUBLISHED.includes(code)) return { unsure: `Instagram did not say whether the earlier upload was published (status: ${code ?? 'none'})` };
  // Reconciliation's rule: whatever the container says, this post's Reel found on the account is the answer.
  const media = await instagramFindRecent({ token, version, userId, caption, ...lookup });
  if (media) return { found: { remoteId: media.id, url: media.permalink } };
  return code === 'PUBLISHED' ? { unsure: 'Instagram says the earlier upload was published, but the app could not find it' } : { notPublished: true };
}

async function checkFacebook({ secrets, settings, earlier }) {
  const { page_token: token } = await facebookToken({ secrets });
  const { videoId } = earlier;
  const st = await facebookReelStatus({ token, version: settings.publishing.facebook.graphVersion, videoId });
  if (['published', 'scheduled'].includes(st.publishStatus)) return { found: { remoteId: videoId, url: st.permalink ?? `https://www.facebook.com/reel/${videoId}/` } };
  if (['in_progress', 'complete'].includes(st.publishingPhase)) return { unsure: 'Facebook is still publishing the earlier upload' };
  // A finish that went out (finishSent) may still take effect, so no status then counts as "not published". Without
  // one, a video Facebook could not take, or a publishing step that never started, was not published.
  if (!earlier.finishSent && !earlier.finished && (st.error || st.publishingPhase === 'not_started')) return { notPublished: true };
  return { unsure: 'Facebook did not say whether the earlier upload was published' };
}

/**
 * The saved progress of an earlier upload the platform has: it names the post that is there (Instagram's media id; a
 * finished Facebook Reel), so a publish step run again after a later failure sends nothing of that upload.
 */
export const adoptedProgress = (platform, earlier, remoteId) => ({
  ...earlier,
  ...(platform === 'instagram' ? { mediaId: remoteId } : { videoId: remoteId, uploaded: true, finishSent: true, finished: true }),
});

const CHECKS = Object.freeze({ instagram: checkInstagram, facebook: checkFacebook });

/**
 * { found: { remoteId, url } }: live or scheduled there, so it is recorded and nothing is uploaded.
 * { notPublished: true }: the platform says clearly it was not published, so a new upload is safe.
 * { unsure }: anything else, for the owner to check. A check that fails throws.
 * `lookup`: { sinceIso, exclude } for the search by caption (see instagramFindRecent).
 */
export function checkEarlierUpload({ platform, ...args }) {
  return CHECKS[platform](args);
}
