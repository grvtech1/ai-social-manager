// UI3 D1c: which catch-up offers (GET /api/content/:id/catch-up, src/publishing/catch-up.js) get a "Post it now" button. Pure: no DOM,
// no network. It leads to a real publish, so anything that is not exactly an offer for a missed post shown on this screen is no offer.

/**
 * answer = the route's answer as it came; states = postStates() entries; rows = platformRows(). -> [{ key, postId, platform }].
 * A platform that cannot take the video now gets no button (its row already says why).
 */
export function offersFor(answer, { contentId, states = [], rows = [] }) {
  const list = Array.isArray(answer?.offers) ? answer.offers : [];
  return list.filter((o) => typeof o?.key === 'string' && typeof o.postId === 'string' && o.key.startsWith(`${o.postId}@`) && o.contentId === contentId
    && states.some((s) => s.postId === o.postId && s.key === o.platform && s.state === 'missed')
    && rows.some((r) => r.key === o.platform && r.canPost))
    .map((o) => Object.freeze({ key: o.key, postId: o.postId, platform: o.platform }));
}

/** Only a missed post can have an offer: with none, there is nothing to ask the server for. */
export const hasMissed = (states) => states.some((s) => s.state === 'missed');
