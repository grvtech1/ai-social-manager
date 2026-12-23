// UI3 D1c: the Facebook cut that waits for his OK (GET /api/content/:id). Pure: no DOM, no network.
import { ownFile } from '../../core/own-path.js';

/**
 * The cut to judge, or null (nothing to show, nothing to press): { renderId, madeAt, url }. renderId and madeAt go back with his OK, so
 * another cut than the one he watched is not confirmed (madeAt null: a cut recorded before it was stamped). The url's version makes a
 * remade cut load again (the file keeps its name).
 */
export function fbCut(detail) {
  const renderId = detail?.render?.id;
  if (detail?.urls?.fbNeedsReview !== true || !ownFile(detail.urls.fb) || typeof renderId !== 'string' || !renderId) return null;
  const stamp = detail.render.timings?.fbVersion?.madeAt;
  const madeAt = typeof stamp === 'string' && stamp ? stamp : null;
  return Object.freeze({ renderId, madeAt, url: `${detail.urls.fb}?v=${encodeURIComponent(madeAt ?? renderId)}` });
}
