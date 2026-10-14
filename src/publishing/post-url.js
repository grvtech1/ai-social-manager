// The post ID inside a YouTube, Instagram or Facebook link. Shared by manual posts (Studio) and tracked
// links (Results → Published links), so both accept the same links and give the same errors.
import { invalid } from '../core/errors.js';

const YOUTUBE_HOST = /(^|\.)youtube\.com$|^youtu\.be$/;
const INSTAGRAM_HOST = /(^|\.)instagram\.com$/;
const FACEBOOK_HOST = /(^|\.)facebook\.com$/;

/** A Facebook Reel/video id: /reel/<id>, /<page>/videos/<id>, /watch/?v=<id>. */
function facebookId(u) {
  return u.pathname.match(/\/reel\/(\d{5,})(\/|$)/)?.[1] ?? u.pathname.match(/\/videos\/(?:[^/]+\/)?(\d{5,})(\/|$)/)?.[1]
    ?? (/^\/watch\/?$/.test(u.pathname) ? u.searchParams.get('v')?.match(/^\d{5,}$/)?.[0] : null) ?? null;
}

function youtubeId(u) {
  if (u.hostname === 'youtu.be') return u.pathname.slice(1);
  // A YouTube Studio link (studio.youtube.com/video/<id>/…) is what you copy while checking analytics.
  if (u.hostname === 'studio.youtube.com') return u.pathname.match(/^\/video\/([\w-]{11})(\/|$)/)?.[1] ?? null;
  return u.pathname.match(/\/shorts\/([\w-]{6,})/)?.[1] ?? u.searchParams.get('v');
}

/** { remoteId, url } for a post link; throws a user-facing error for anything else. */
export function parsePostUrl(platform, url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw invalid('Enter the full post URL');
  }
  if (parsed.protocol !== 'https:') throw invalid('Use the https:// link of the post');
  let remoteId = null;
  if (platform === 'youtube') {
    if (!YOUTUBE_HOST.test(parsed.hostname)) throw invalid('That is not a YouTube URL');
    remoteId = youtubeId(parsed);
  } else if (platform === 'instagram') {
    if (!INSTAGRAM_HOST.test(parsed.hostname)) throw invalid('That is not an Instagram URL');
    remoteId = parsed.pathname.match(/\/(reel|p)\/([\w-]+)/)?.[2] ?? null;
  } else if (platform === 'facebook') {
    if (parsed.hostname === 'fb.watch') throw invalid('Open that short fb.watch link and copy the full facebook.com/reel/… address instead');
    if (!FACEBOOK_HOST.test(parsed.hostname)) throw invalid('That is not a Facebook URL');
    remoteId = facebookId(parsed);
  } else throw invalid('Unknown platform');
  if (!remoteId) throw invalid('Could not find the post ID in that URL');
  // A Studio link only opens for the channel owner: keep the public link of the same video instead.
  const publicUrl = parsed.hostname === 'studio.youtube.com' ? `https://www.youtube.com/shorts/${remoteId}` : parsed.toString();
  return { remoteId, url: publicUrl };
}
