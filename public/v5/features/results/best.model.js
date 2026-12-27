// Results: what the page opens with: the best video of the last 28 days, against the usual one of that platform. Pure.
import { median } from '../../../v2/features/stats/charts.js';
import { defaultPick, measured, MIN_USUAL } from './draw.model.js';

export const BEST_DAYS = 28;
const DAY = 86_400_000;
const MIN_COMPARE = 20; // under this usual value "3 times your usual" says nothing

/** { kind: 'best', platform, id, title, publishedAt, views, usual, times } | { kind: 'few', have, need } | { kind: 'old' } */
export function bestModel(posts, now) {
  const { platform } = defaultPick(posts);
  const { rows } = measured(posts, platform, 'views');
  if (rows.length < MIN_USUAL) return { kind: 'few', platform, have: rows.length, need: MIN_USUAL - rows.length };
  const recent = rows.filter(r => now - Date.parse(r.publishedAt) <= BEST_DAYS * DAY);
  if (!recent.length) return { kind: 'old', platform };
  const best = recent.reduce((a, b) => (b.value > a.value ? b : a));
  const usual = median(rows.map(r => r.value));
  return { kind: 'best', platform, id: best.id, title: best.title, publishedAt: best.publishedAt, views: best.value, usual,
    times: usual >= MIN_COMPARE ? best.value / usual : null };
}
