// UI3 "Your files": the rules of a screen recording, without a DOM. The limits are the server's (api-content.js: 250 MB)
// and the mouse tracker's (10 minutes).
export const MAX_MS = 10 * 60_000;
export const MAX_BYTES = 250e6;
/** 3 Mbit a second keeps screen text readable and ten minutes under the server's limit. */
export const BITS_PER_SECOND = 3_000_000;

// H.264 mp4 first, then webm: the server turns any of them into a plain mp4.
const TYPES = Object.freeze(['video/mp4;codecs=avc1', 'video/mp4;codecs=h264', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']);
export const pickType = (supported) => TYPES.find((type) => supported(type)) ?? null;

/** "screen recording 2026-12-20 14.05.mp4": a name that says when, so it is found in the list. */
export function fileNameOf(type, at) {
  const d = new Date(at);
  const two = (n) => String(n).padStart(2, '0');
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`;
  return `screen recording ${when}.${String(type).includes('mp4') ? 'mp4' : 'webm'}`;
}

/** The address of the upload. The mouse data goes with it only when the laptop noted it (a whole screen). */
export const uploadParams = ({ type, startedAt, trackId = null, surface = 'window' }) => ({
  kind: 'screen_recording',
  usage_rights: 'owned',
  filename: fileNameOf(type, startedAt),
  via: 'recorder',
  ...(trackId ? { track: trackId, rec_start: String(startedAt), surface } : {}),
});

/** 65000 -> "1:05" */
export function clockOf(ms) {
  const whole = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
