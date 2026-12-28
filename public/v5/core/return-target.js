// App v5 (UI3 U1a): the return target. A link from one screen to a Settings field can carry where he came from, so Settings can offer
// "Back to shot 3 of your video" and "Save and go back":  #/settings/reel-engine?field=engineReels.enabled&back=<encoded in-app address>
// The address is untrusted input (anyone can type or paste a link). Only one small, exact shape is accepted: an in-app address '#/<screen>'
// with an optional id and, for Make, an optional shot (line id) and shot number. Everything else is ignored (null) and Settings behaves as
// before. The value is decoded once by the address parser, so a '%' left in it means it was encoded twice: refused, never decoded again.
// Pure: no DOM, no network.
import { ROUTES } from './routes.js';
import { fmt } from '../strings/en.js';
import { returnWords as R } from '../strings/en.return.js';

export const RETURN_PARAM = 'back';

const KNOWN = Object.freeze(Object.keys(ROUTES).filter((name) => name !== 'settings')); // Settings never returns to itself
const SHAPE = /^#\/([a-z]+)(?:\/([\w-]{1,80}))?(?:\?shot=([\w-]{1,80})(?:&n=([1-9]\d{0,2}))?)?$/;
const SETTINGS_HREF = /^#\/settings(?:[/?]|$)/;
const HAS_BACK = new RegExp(`[?&]${RETURN_PARAM}=`);

/** { hash, route, id, shot, n } for an accepted return address, else null. `hash` is the address to go to (without the shot number). */
export function parseReturn(value) {
  if (typeof value !== 'string' || value.length > 240) return null;
  const m = SHAPE.exec(value);
  if (!m) return null;
  const [, route, id = null, shot = null, n = null] = m;
  if (!KNOWN.includes(route)) return null;
  if (route === 'make' && id === null) return null; // Make without a video has nowhere to go
  if (shot !== null && route !== 'make') return null;
  const hash = `#/${route}${id === null ? '' : `/${id}`}${shot === null ? '' : `?shot=${shot}`}`;
  return Object.freeze({ hash, route, id, shot, n: n === null ? null : Number(n) });
}

/** The value to carry in the link for { route, id, shot, n }, or null when it would not be accepted. `n` is the number the words will say. */
export function makeReturn(spec) {
  const word = (v) => (typeof v === 'string' ? v : '');
  const { route, id, shot, n } = spec ?? {};
  const number = Number.isInteger(n) && n > 0 ? `&n=${n}` : '';
  const text = `#/${word(route)}${word(id) ? `/${word(id)}` : ''}${word(shot) ? `?shot=${word(shot)}${number}` : ''}`;
  return parseReturn(text) ? text : null;
}

/** An address inside the new Settings with the return value added (once, encoded); any other address, or a bad value, leaves it as it was. */
export function withReturn(href, value) {
  if (typeof href !== 'string' || !SETTINGS_HREF.test(href) || HAS_BACK.test(href) || !parseReturn(value)) return href;
  return `${href}${href.includes('?') ? '&' : '?'}${RETURN_PARAM}=${encodeURIComponent(value)}`;
}

/** The accepted return target of a Settings address (its query parts as the router parsed them), or null. */
export const returnOf = (params) => parseReturn(params?.[RETURN_PARAM]);

/** The words of the link back, from the target: "Back to shot 3 of your video", else "Back to your video". */
export function backLabel(target) {
  if (target?.route === 'make' && target.shot !== null && target.n !== null) return fmt(R.toShot, { n: target.n });
  if (target?.route === 'home') return R.toHome;
  if (target?.route === 'videos') return R.toVideos;
  if (target?.route === 'results') return R.toResults;
  if (target?.route === 'recording') return R.toRecording;
  return R.toVideo;
}
