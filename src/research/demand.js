// Demand signals. Only identifiable signals count; without one a topic is labelled an
// editorial recommendation, never "trending".
import { safeFetch } from './fetch.js';
import { jaccard, keywords } from '../core/util.js';

/** Hacker News (Algolia API, no key). Developer-skewed: a weak proxy for general learners. */
export async function hnDemand(title, { hours = 72, now = new Date() } = {}) {
  const kw = keywords(title).slice(0, 5);
  if (kw.length < 2) return { provider: 'hn_algolia', available: false, reason: 'title too short to search' };
  const since = Math.floor((now.getTime() - hours * 3_600_000) / 1000);
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(kw.join(' '))}&tags=story&numericFilters=created_at_i>${since}&hitsPerPage=20`;
  const res = await safeFetch(url, { accept: 'application/json', timeoutMs: 12000, maxBytes: 1_000_000 });
  if (!res.ok) return { provider: 'hn_algolia', available: false, reason: `HTTP ${res.status}` };
  let body;
  try {
    body = JSON.parse(res.text);
  } catch {
    return { provider: 'hn_algolia', available: false, reason: 'invalid response' };
  }
  const matches = (body.hits ?? []).filter((h) => jaccard(kw, keywords(h.title)) >= 0.25);
  return {
    provider: 'hn_algolia',
    available: true,
    retrievedAt: new Date().toISOString(),
    windowHours: hours,
    matches: matches.length,
    points: matches.reduce((s, h) => s + (h.points ?? 0), 0),
    comments: matches.reduce((s, h) => s + (h.num_comments ?? 0), 0),
    samples: matches.slice(0, 3).map((h) => ({ title: h.title, points: h.points, url: `https://news.ycombinator.com/item?id=${h.objectID}` })),
    note: 'Hacker News audience skews to developers; treat as a weak proxy for general learners.',
  };
}
