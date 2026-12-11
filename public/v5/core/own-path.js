// App v5: the one allow-list for an address that reaches an <img> or <video> src. Only a path under a known folder of this app:
// never another site, a protocol, a parent folder (..), a backslash, a space, or an encoded way around those (%2e, %2f, %5c, %25).
export const FRAME_PREFIXES = Object.freeze(['/files/', '/api/takes/', '/v5/looks/']);

const SAFE = /^\/[^\s\\]*$/;
const ENCODED_TRICK = /%2e|%2f|%5c|%25|(^|\/)\.\.(\/|\?|#|$)|\/\//i; // ".." only as a whole segment: my..cut.mp4 is a fine name

/** The address itself when it is allowed, else null. */
export function ownPath(url, prefixes = FRAME_PREFIXES) {
  if (typeof url !== 'string' || !SAFE.test(url) || ENCODED_TRICK.test(url)) return null;
  return prefixes.some((p) => url.startsWith(p) && url.length > p.length) ? url : null;
}

/** The Post screen's video and cover files all live under /files/. */
export const ownFile = (url) => ownPath(url, ['/files/']) !== null;
