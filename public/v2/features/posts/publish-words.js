// Image posts: the words for a platform that was tried and is not live, from what the API derives (publishStatus,
// publishLive, publishMissing, publishUnconfirmed, publishNotes: src/imageposts/publish-status.js). An unconfirmed
// platform may already show the post, so the page says to look first, shows the saved note as it is, and never says it
// "is not yet" live. Pure: no DOM, no network.
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.posts;
export const NAME = Object.freeze({ instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' });
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const SHOWN = new Set(['review', 'approved', 'publishing', 'published']);
const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const known = (list) => (Array.isArray(list) ? list : []).filter((k) => NAME[k]);
const be = (list) => (list.length > 1 ? 'are' : 'is');

/** 'Not confirmed: open your Instagram profile before you publish again' (both platforms: 'profiles'). */
export const notConfirmedLine = (platforms) => fill(T.notConfirmed[platforms.length > 1 ? 'other' : 'one'], { names: LIST.format(platforms.map((k) => NAME[k])) });

/**
 * @param {object} r a list row or the post
 * @returns {{ unconfirmed: string[], warning: string|null, partial: string|null, line: string|null, tag: string|null, checkNotes: string[], otherNotes: string[] }}
 */
export function publishWords(r) {
  const shown = SHOWN.has(r.state);
  const unconfirmed = shown ? known(r.publishUnconfirmed) : [];
  const [live, missing] = [known(r.publishLive), known(r.publishMissing)];
  const partly = r.state === 'published' && r.publishStatus === 'partial' && live.length > 0 && missing.length > 0;
  const warning = unconfirmed.length ? notConfirmedLine(unconfirmed) : null;
  const partial = partly && !warning ? fill(T.partial, { live: LIST.format(live.map((k) => NAME[k])), liveIs: be(live), missing: LIST.format(missing.map((k) => NAME[k])), missingIs: be(missing) }) : null;
  const notes = shown ? known(Object.keys(r.publishNotes ?? {})) : [];
  return Object.freeze({
    unconfirmed, warning, partial, line: warning ?? partial,
    tag: partly ? 'partial' : warning ? 'unconfirmed' : null,
    checkNotes: unconfirmed.map((k) => r.publishNotes?.[k]).filter(Boolean),
    otherNotes: notes.filter((k) => !unconfirmed.includes(k)).map((k) => r.publishNotes[k]),
  });
}
