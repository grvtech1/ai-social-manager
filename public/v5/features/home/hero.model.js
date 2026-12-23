// App v5 Home: what the card says about its video, from the Review screen's own reading of GET /api/content/:id (one call, the hero video only).
// Nothing is made up: no finished video gives no length, and checks that have not run on this file give no count. Pure: no DOM, no network.
import { reviewModel } from '../review/review.model.js';

const LOOK_AT = Object.freeze(['fix', 'okNeeded', 'yours']); // the groups that hold Approve

/** { seconds, passed, total, open }: seconds null when unknown; total 0 when there are no checks to count. */
export function factsOf(detail) {
  const { groups } = reviewModel(detail);
  const size = (keys) => groups.filter((g) => keys.includes(g.key)).reduce((n, g) => n + g.checks.length, 0);
  const seconds = Number(detail?.render?.duration_s);
  return Object.freeze({
    seconds: seconds > 0 ? seconds : null, passed: size(['passed']), open: size(LOOK_AT), total: groups.reduce((n, g) => n + g.checks.length, 0),
  });
}

/** 41.3 -> '0:41'. */
export const lengthText = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
