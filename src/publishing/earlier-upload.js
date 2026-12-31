// The upload an earlier try made, kept as session.earlier when a post is scheduled again with a new cover or Trial
// Reel choice: what the platform says about it, asked before anything new is sent.
import { instagramContainerStatus, instagramFindRecent, instagramMedia, shortcodeOf } from './instagram.js';
import { accessFor, askDirect, idForInstagramLogin, isDirect } from './instagram-direct.js';
import { mayBeLive } from './post-check.js';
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
  const access = await accessFor({ db, secrets, settings, session: earlier });
  const found = async (media, by = access) => ({ found: { remoteId: await idForInstagramLogin({ db, secrets, settings, access: by, media }), url: media.permalink } });
  const live = access && earlier.mediaId ? await askDirect(earlier, instagramMedia({ ...access, mediaId: earlier.mediaId })) : null;
  if (live) return found({ ...live, id: earlier.mediaId });
  const status = access && !earlier.mediaId ? await askDirect(earlier, instagramContainerStatus({ ...access, containerId: earlier.containerId })) : null;
  if (!status) {
    // Nobody can ask that container any more. Without the publish request it never goes live; with it, the account is searched.
    if (!mayBeLive(earlier)) return { notPublished: true };
    const login = await accessFor({ db, secrets, settings, session: {} });
    const media = await instagramFindRecent({ ...login, caption, ...lookup });
    return media ? found(media, login) : { unsure: 'The earlier upload went through the Facebook Page, which is not connected any more' };
  }
  const { code } = status;
  if (code !== 'PUBLISHED' && !CONTAINER_NOT_PUBLISHED.includes(code)) return { unsure: `Instagram did not say whether the earlier upload was published (status: ${code ?? 'none'})` };
  // Reconciliation's rule: whatever the container says, this post's Reel found on the account is the answer.
  const media = await instagramFindRecent({ ...access, caption, ...lookup });
  if (media) return found(media);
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
 * finished Facebook Reel), so a publish step run again after a later failure sends nothing of that upload. The Instagram id
 * is the one the Instagram Login token knows, so the direct way's route goes with it. An id that is still only the shortcode
 * (see idForInstagramLogin) cannot be asked about: the direct progress then stays as it was, marked as maybe live.
 */
export function adoptedProgress(platform, earlier, { remoteId, url }) {
  if (platform !== 'instagram') return { ...earlier, videoId: remoteId, uploaded: true, finishSent: true, finished: true };
  if (isDirect(earlier) && remoteId === shortcodeOf({ permalink: url })) return { ...earlier, sendingAt: earlier.sendingAt ?? new Date().toISOString() };
  return { ...earlier, mediaId: remoteId, route: undefined };
}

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
