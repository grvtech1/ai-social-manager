// "Badi khabar" (big story) signal: detect when the same story is covered by 3+ independent outlets
// within ~48h, or attracts 500+ HN points. These signals mean a topic is large enough to matter
// to his audience even without AI terms. Introduced 25 Oct 2026 (news-radar).
//
// Architecture: does NOT fetch anything at runtime — it reads from topics/demand_json already
// populated by runResearch + hnDemand. Call detectBigStories after a research run to surface
// any "badi khabar" that should appear in the app's missed-story alert.
import { AI_TERMS } from './scope.js';
import { parseJson } from '../core/util.js';

/** Minimum publishers for a story to be "big" through corroboration. */
const BIG_PUBLISHER_COUNT = 3;
/** Minimum HN points for a story to be "big" through community signal alone. */
const BIG_HN_POINTS = 500;

/**
 * Format a short cluster label for display in the Ideas UI.
 *   clusterLabel(4, 1200) → '4 outlets · HN 1,200 pts'
 *   clusterLabel(3, 0)    → '3 outlets'
 *   clusterLabel(1, 500)  → 'HN 500 pts'     (single source → only community signal shown)
 *   clusterLabel(1, 0)    → '1 outlet'
 * @param {number} publisherCount
 * @param {number} hnPoints
 * @returns {string}
 */
export function clusterLabel(publisherCount, hnPoints) {
  // Show outlet count only when there are 2+ (a cluster) OR 1 with no HN signal (fallback).
  const showOutlets = publisherCount >= 2 || (publisherCount === 1 && !hnPoints);
  const outlets = showOutlets
    ? `${publisherCount} ${publisherCount === 1 ? 'outlet' : 'outlets'}`
    : '';
  const hn = hnPoints >= 1
    ? `HN ${hnPoints.toLocaleString('en-US')} pts`
    : '';
  if (outlets && hn) return `${outlets} · ${hn}`;
  return outlets || hn || '0 outlets';
}

/**
 * Scan candidate topics and return those that qualify as "big stories":
 * 3+ independent outlets OR 500+ HN points.
 * The cluster data is written to demand_json by the research pipeline when it detects corroboration
 * (publisher set) or via hnDemand (HN points). detectBigStories is read-only.
 *
 * @param {object} db — open database handle
 * @returns {Array<{ id, title, reason, publisherCount, hnPoints }>}
 */
export function detectBigStories(db) {
  const topics = db.all(
    `SELECT id, title, demand_json
     FROM topics
     WHERE kind = 'time_sensitive' AND status IN ('candidate', 'selected')`
  );

  const big = [];
  for (const t of topics) {
    const demand = parseJson(t.demand_json, {});
    const cluster = demand.cluster ?? {};
    const publishers = Array.isArray(cluster.publishers) ? cluster.publishers : [];
    const hnPoints = Number(cluster.hnPoints ?? 0);

    const isBig = publishers.length >= BIG_PUBLISHER_COUNT || hnPoints >= BIG_HN_POINTS;
    if (!isBig) continue;

    const label = clusterLabel(publishers.length, hnPoints);
    // Surface the AI angle in the reason so the creator knows why this matters to his audience.
    const aiNote = AI_TERMS.test(t.title) ? '; AI angle detected' : '';
    const reason = `Big story: ${label}${aiNote}`;

    big.push({ id: t.id, title: t.title, reason, publisherCount: publishers.length, hnPoints });
  }

  return big;
}

/**
 * Convert Hacker News top-item objects (from the HN Algolia /api/v1/search_by_date endpoint)
 * to the standard feed-item shape used by the research pipeline.
 * The HN score is embedded in the summary so downstream scoring can use it as a demand signal.
 *
 * @param {Array<{ id, title, url, score, time, by }>} hnStories
 * @returns {Array<{ title, link, summary, publishedAt }>}
 */
export function hnItemsToFeedItems(hnStories) {
  return hnStories.map((s) => ({
    title: String(s.title ?? ''),
    link: String(s.url ?? `https://news.ycombinator.com/item?id=${s.id}`),
    // Score embedded in summary: "HN score: 1200 pts · by user — title" — parseable by scoreTopic
    // as a demand signal without a separate demand field.
    summary: `HN score: ${s.score ?? 0} pts · by ${s.by ?? 'unknown'} — ${s.title ?? ''}`,
    publishedAt: s.time
      ? new Date(s.time * 1000).toISOString()
      : new Date().toISOString(),
  }));
}
