// UI3 D1c: which catch-up offers (GET /api/content/:id/catch-up, src/publishing/catch-up.js) get a "Post it now" button. Pure: no DOM,
// no network. It leads to a real publish, so anything that is not exactly an offer for a missed post shown on this screen is no offer.
import { postExtra } from '../../strings/en.post-extra.js';

const W = postExtra.catchUp;

/**
 * answer = the route's answer as it came; states = postStates() entries; rows = platformRows(). -> [{ key, postId, platform }].
 * A platform that cannot take the video now gets no button (its row already says why), and neither does a repeat on YouTube: the main button has his yes.
 */
export function offersFor(answer, { contentId, states = [], rows = [] }) {
  const list = Array.isArray(answer?.offers) ? answer.offers : [];
  return list.filter((o) => typeof o?.key === 'string' && typeof o.postId === 'string' && o.key.startsWith(`${o.postId}@`) && o.contentId === contentId
    && states.some((s) => s.postId === o.postId && s.key === o.platform && s.state === 'missed')
    && rows.some((r) => r.key === o.platform && r.canPost && !r.repeatOk))
    .map((o) => Object.freeze({ key: o.key, postId: o.postId, platform: o.platform }));
}

/**
 * A post that "Post it now" is offered for gets no "Try again" beside it (that one publishes with no question), and its line names the
 * button that is there. entries = the states as shown; postIds = the offered posts.
 */
export const withoutTryAgain = (entries, postIds) => entries.map((e) => {
  if (!postIds.includes(e.postId)) return e;
  const keep = (a) => (a && a.kind !== 'tryAgain' ? a : null);
  const act = Object.freeze({ ...e.act, primary: keep(e.act.primary), secondary: keep(e.act.secondary) });
  return Object.freeze({ ...e, todo: act.primary ? W.missedMove : W.missedOnly, act });
});

/** Only a missed post can have an offer: with none, there is nothing to ask the server for. */
export const hasMissed = (states) => states.some((s) => s.state === 'missed');
