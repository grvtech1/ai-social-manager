// A missed slot he may still post (W0.4 F3): the words and the button of one offer. The server decides what is offered and
// checks the key again on the click; this only says it in plain English.
import { STRINGS } from '../../strings/en.js';
import { fmt } from '../../ui/button.js';

const T = STRINGS.videos.destinations.catchUp;
const CLOCK = { hour: 'numeric', minute: '2-digit', hour12: true };

/** "4:45 PM" on his clock (the app's time zone), or '' when the time cannot be read. */
function clock(iso, tz) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  let text;
  try {
    text = new Intl.DateTimeFormat('en-US', { ...CLOCK, timeZone: tz }).format(t);
  } catch {
    text = new Intl.DateTimeFormat('en-US', CLOCK).format(t);
  }
  return text.replace(/[  ]/g, ' ');
}

/** The offer of one post, or null. */
export const offerForPost = (offers, postId) => (Array.isArray(offers) ? offers.find((o) => o?.postId === postId) ?? null : null);

/** { postId, key, text, button } for the video page, or null when there is nothing to show. */
export function offerView(offer, tz) {
  if (!offer?.key || !offer.postId) return null;
  const slot = clock(offer.missedAt, tz);
  const until = clock(offer.expiresAt, tz);
  if (!slot || !until) return null;
  return Object.freeze({ postId: offer.postId, key: offer.key, text: fmt(T.text, { slot, because: offer.because ?? 'the app was not running', until }), button: T.button });
}
