// UI3 step 9: the places a picture post can go, as the same row shape the video Post screen uses ({ key, name, note, canPost, on, reason }), plus
// posted and url. Pure. A row that cannot post is Off and says why in the server's own words: the first line of what that place is missing.
// A place that may already show the post (the app is not sure it went out) is never offered the plain button again.
import { safeLink } from '../../../v2/features/posts/posts.api.js';
import { NAME, notConfirmedLine, publishWords } from '../../../v2/features/posts/publish-words.js';
import { PIC } from '../../strings/en.pictures.js';

const R = PIC.rows;
export const PLACES = Object.freeze(['instagram', 'facebook']); // the two the app posts to by itself; YouTube is posted by hand
const FIELDS = Object.freeze({ instagram: ['igPostedAt', 'igUrl'], facebook: ['fbPostedAt', 'fbUrl'] });

/** Fewer than 2 pictures, or a single, is not a carousel (the server refuses it: store.js assertCarousel). */
export const isCarousel = (d) => d?.spec?.format !== 'single' && Math.max(d?.spec?.slides?.length ?? 0, Array.isArray(d?.slideFiles) ? d.slideFiles.length : 0) >= 2;

/** Has this place got the post? (the same rule as the older Posts screen: a time or a link.) */
export const isPosted = (d, key) => (key === 'youtube' ? Boolean(d.ytPostedAt || d.ytUrl) : FIELDS[key].some((f) => Boolean(d[f])));

function blockOf(d, key, unconfirmed) {
  if (unconfirmed.includes(key)) return notConfirmedLine([key]);
  if (!d.spec) return R.noSpec; // no saved text: the caption and the approval snapshot would be read from nothing
  if (!isCarousel(d)) return R.single;
  const place = d[key] ?? {};
  if (place.ready === true) return '';
  return String(place.missing?.[0] ?? '') || R.notReady;
}

/** The two rows. `off` = the places he switched off. */
export function rowsOf(d, { off = [] } = {}) {
  const { unconfirmed } = publishWords(d);
  return Object.freeze(PLACES.map((key) => {
    const posted = isPosted(d, key);
    const reason = posted ? '' : blockOf(d, key, unconfirmed);
    const canPost = !posted && reason === '';
    return Object.freeze({
      key, name: NAME[key], posted, url: posted ? safeLink(d[FIELDS[key][1]]) : null, canPost, on: canPost && !off.includes(key), reason,
      note: posted ? R.posted : canPost ? R.ready : '',
    });
  }));
}
