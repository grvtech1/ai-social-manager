// A missed slot he may still post (W0.4 F3): the words and the button of one offer. The server decides what is offered and
// checks the key again on the click; this only says it in plain English.
import { STRINGS } from '../../strings/en.js';
import { fmt } from '../../ui/button.js';

const T = STRINGS.videos.destinations.catchUp;
const CLOCK = { hour: 'numeric', minute: '2-digit', hour12: true };

const DAY = { day: 'numeric', month: 'short' };

function format(t, tz, options) {
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: tz }).format(t);
  } catch {
    return new Intl.DateTimeFormat('en-US', options).format(t);
  }
}

/** "4:45 PM" on his clock (the app's time zone), "12 Nov, 4:45 PM" when that is not today, '' when the time cannot be read. */
function clock(iso, tz, now) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const time = format(t, tz, CLOCK).replace(/[  ]/g, ' ');
  const day = format(t, tz, DAY);
  if (day === format(now, tz, DAY)) return time;
  const [month, num] = day.split(' ');
  return `${num} ${month}, ${time}`;
}

/** The offer of one post, or null. */
export const offerForPost = (offers, postId) => (Array.isArray(offers) ? offers.find((o) => o?.postId === postId) ?? null : null);

/** { postId, key, text, button } for the video page, or null when there is nothing to show. */
export function offerView(offer, tz, now = Date.now()) {
  if (!offer?.key || !offer.postId) return null;
  const slot = clock(offer.slotAt ?? offer.missedAt, tz, now); // the planned time he knows, not when the app noticed
  const until = clock(offer.expiresAt, tz, now);
  if (!slot || !until) return null;
  return Object.freeze({ postId: offer.postId, key: offer.key, text: fmt(T.text, { slot, because: offer.because ?? 'the app was not running', until }), button: T.button });
}
