// "Abhi trending" (19 Oct, his ask: "ek trending content wala section"): what is trending right now, kept to what the
// channel covers (research.scope), from three free signals, each item saying why it trends in numbers:
//   - Google searches in India: the public daily-trends feed (no account, no key), with each trend's news links;
//   - Google News India's top Technology stories: Google's own ranking across outlets (how many carry each story);
//   - YouTube India's most popular Science & Technology videos: his YouTube Data API key, 1 unit a check.
// Both Google feeds are for "a personal feed reader": the app only shows him headlines and links in his own dashboard
// and never republishes them. A research topic a trend matches gets it as demand (demand_json.trend): its score and
// "trending" label follow (score.js), so the picks and the AI & Tech News posts take it first. A trend never becomes a
// fact in a video by itself: its news is researched like any source (the real article, read by the app).
import { XMLParser } from 'fast-xml-parser';
import { safeFetch } from './fetch.js';
import { AI_TERMS, inScope, isTechStory } from './scope.js';
import { trendIsFresh } from './score.js';
import { rescoreTopic } from './collector.js';
import { htmlToText, isHttpUrl, keywords, nowIso, parseJson } from '../core/util.js';

export const TRENDS_URL = 'https://trends.google.com/trending/rss?geo=IN';
export const GNEWS_URL = 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en';
export const SNAPSHOT_KEY = 'trending_snapshot';
// When the trends refresh (local time); the scheduler runs only the latest slot passed (a late start runs one).
export const TREND_SLOTS = Object.freeze(['08:00', '12:00', '16:00', '20:00']);
const NEWS_MAX_HOURS = 72; // a top story older than this is no longer "now"
const MATCH = 0.5; // shared words over the shorter side's words
const KEEP = 8; // items shown per signal
// Feed text is capped before any pattern runs on it (core/util.js does the same for pages): a hostile or broken feed
// must not stall the app, whose jobs share the server's thread.
const MAX_URL = 2048; // a longer link is not a real article's
const MAX_DESCRIPTION = 20_000; // Google News' related-articles list is a few thousand characters
// Word games the tech section carries every day: never a story ("Leak hints at…" is one, so "hints" alone is not this).
const PUZZLE = /\b(wordle|quordle|nyt strands|strands hints|nyt connections|connections hints|spelling bee|crossword|sudoku|mini crossword)\b|\bhints?,? (and|&) answers?\b/i;

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', processEntities: true, htmlEntities: true, trimValues: true });
const asArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const textOf = (v) => (v && typeof v === 'object' ? v['#text'] ?? '' : v ?? '');
const hoursSince = (iso, now) => Math.max(0, (now.getTime() - Date.parse(iso)) / 3_600_000);
const isoOf = (v) => {
  const t = Date.parse(textOf(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const errText = (err) => String(err?.message ?? err).slice(0, 200);
// An outlet named by its address ("https://tech-insider.org/") reads as its name ("tech-insider.org").
const outlet = (name) => htmlToText(String(name ?? ''), 80).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');

/** "20K+" → 20000, "2.5K+" → 2500, "1M+" → 1000000, "200+" → 200; anything else null. */
export function parseTraffic(label) {
  const m = /^(\d[\d,]*(?:\.\d+)?) ?([KkMm])?\+?$/.exec(String(label ?? '').trim().slice(0, 20));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Math.round(n * (/k/i.test(m[2] ?? '') ? 1e3 : /m/i.test(m[2] ?? '') ? 1e6 : 1));
}

/** The daily-trends feed as [{ query, traffic, trafficLabel, startedAt, news: [{ title, url, source }] }]. */
export function parseTrendsRss(xml) {
  const doc = parser.parse(String(xml ?? ''));
  return asArray(doc?.rss?.channel?.item).map((i) => ({
    query: htmlToText(textOf(i.title), 120),
    trafficLabel: htmlToText(textOf(i['ht:approx_traffic']), 20),
    traffic: parseTraffic(textOf(i['ht:approx_traffic'])),
    startedAt: isoOf(i.pubDate),
    news: asArray(i['ht:news_item']).map((n) => ({
      title: htmlToText(textOf(n['ht:news_item_title']), 200),
      url: String(textOf(n['ht:news_item_url'])).trim(),
      source: outlet(textOf(n['ht:news_item_source'])),
    })).filter((n) => n.title && n.url.length <= MAX_URL && isHttpUrl(n.url)).slice(0, 3),
  })).filter((t) => t.query);
}

/**
 * Google News' top stories feed as [{ title, source, url, publishedAt, sites, outlets }]: the headline without its
 * " - Outlet" ending, and the distinct outlets of the related articles Google groups under it.
 */
export function parseGoogleNewsRss(xml) {
  const doc = parser.parse(String(xml ?? ''));
  return asArray(doc?.rss?.channel?.item).map((i) => {
    const source = outlet(textOf(i.source));
    const raw = htmlToText(textOf(i.title), 300);
    const cut = raw.lastIndexOf(' - ');
    const title = cut > 0 && outlet(raw.slice(cut + 3)) === source ? raw.slice(0, cut) : raw;
    // The related articles: "<font …>Outlet</font>" after each link in the description's list. (A tag's match stops
    // at the next "<" or ">", so the scan stays linear.)
    const description = String(textOf(i.description)).slice(0, MAX_DESCRIPTION);
    const outlets = [...new Set([...description.matchAll(/<font\b[^<>]*>([^<]{1,80})<\/font>/gi)].map((m) => outlet(m[1])).filter(Boolean))];
    const url = String(textOf(i.link)).trim();
    return { title: title.slice(0, 200), source, url: url.length <= MAX_URL && isHttpUrl(url) ? url : null, publishedAt: isoOf(i.pubDate), sites: Math.max(1, outlets.length), outlets: outlets.slice(0, 5) };
  }).filter((s) => s.title && s.url);
}

/**
 * Google searches trending in India now, kept to the channel: the search itself names AI or tech, or two of its news
 * stories are tech stories. { ok, items, total, error? }.
 */
export async function googleTrending({ fetchImpl = safeFetch, scope = 'ai_tech' } = {}) {
  try {
    const res = await fetchImpl(TRENDS_URL, { accept: 'application/rss+xml, application/xml, text/xml', timeoutMs: 20_000, maxBytes: 2_000_000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const all = parseTrendsRss(res.text);
    const items = all.filter((t) => inScope(t.query, scope, t.news.map((n) => n.title).join(' '))
      || (scope === 'ai_tech' && t.news.filter((n) => isTechStory(n.title)).length >= 2));
    return { ok: true, total: all.length, items: items.slice(0, KEEP) };
  } catch (err) {
    return { ok: false, total: 0, items: [], error: errText(err) };
  }
}

/** Google News India's top Technology stories now, kept to the channel, no word games, at most 72 hours old. */
export async function googleNewsTrending({ fetchImpl = safeFetch, scope = 'ai_tech', now = new Date() } = {}) {
  try {
    const res = await fetchImpl(GNEWS_URL, { accept: 'application/rss+xml, application/xml, text/xml', timeoutMs: 20_000, maxBytes: 3_000_000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const all = parseGoogleNewsRss(res.text);
    const items = all
      .filter((s) => !PUZZLE.test(s.title) && inScope(s.title, scope) && (!s.publishedAt || hoursSince(s.publishedAt, now) <= NEWS_MAX_HOURS))
      .slice(0, KEEP)
      .map((s, i) => ({ ...s, rank: i + 1 }));
    return { ok: true, total: all.length, items };
  } catch (err) {
    return { ok: false, total: 0, items: [], error: errText(err) };
  }
}

/** YouTube India's most popular Science & Technology videos now (AI titles only under the AI-only scope). */
export async function youtubeTrending({ yt, scope = 'ai_tech', now = new Date() } = {}) {
  if (!yt) return { ok: false, items: [], skipped: 'No YouTube Data API key (Settings → Secrets): YouTube trends are off.' };
  try {
    const videos = await yt.trendingVideos({ regionCode: 'IN', categoryId: '28', max: 25 });
    const items = videos
      .filter((v) => scope !== 'ai' || AI_TERMS.test(v.title))
      .slice(0, KEEP)
      .map((v) => {
        const hours = v.publishedAt ? Math.max(1, hoursSince(v.publishedAt, now)) : null;
        return { rank: v.rank, videoId: v.videoId, title: v.title, channel: v.channel, views: v.views, publishedAt: v.publishedAt, url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`, perHour: hours ? Math.round(v.views / hours) : null };
      });
    return { ok: true, items };
  } catch (err) {
    return { ok: false, items: [], error: errText(err) };
  }
}

/** How well two word lists match: shared words over the shorter list (2 shared at least, or one long word alone). */
export function matchStrength(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  const shared = [...A].filter((w) => B.has(w));
  if (shared.length >= 2) return shared.length / Math.min(A.size, B.size);
  return Math.min(A.size, B.size) === 1 && shared.length === 1 && shared[0].length >= 5 ? 1 : 0;
}

/** The live research topic a trend is about, or null. */
function topicFor(topics, text) {
  const kw = keywords(text);
  let best = null;
  for (const t of topics) {
    const s = matchStrength(kw, t.kw);
    if (s >= MATCH && (!best || s > best.s)) best = { id: t.id, s };
  }
  return best?.id ?? null;
}

const liveTopics = (db, now) => db.all("SELECT id, title, demand_json FROM topics WHERE status IN ('candidate', 'selected') AND (expires_at IS NULL OR expires_at > ?)", now.toISOString())
  .map((t) => ({ ...t, kw: keywords(t.title) }));

const save = (db, snapshot) => db.run(
  'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  SNAPSHOT_KEY, JSON.stringify(snapshot), nowIso(),
);

/**
 * Job 'research.trending': the three signals now, matched to research topics, saved for the Ideas page.
 * `yt`: createYoutubePublic() or null (no key). Returns { google, gnews, youtube, matched, cooled } (counts).
 */
export async function collectTrending({ db, settings, fetchImpl = safeFetch, yt = null, now = new Date(), log = () => {} }) {
  const scope = settings.research.scope ?? 'ai_tech';
  const [g, n, y] = await Promise.all([googleTrending({ fetchImpl, scope }), googleNewsTrending({ fetchImpl, scope, now }), youtubeTrending({ yt, scope, now })]);
  const topics = liveTopics(db, now);
  const seenAt = now.toISOString();
  const withTopic = (signal, text) => ({ ...signal, items: signal.items.map((i) => ({ ...i, topicId: topicFor(topics, text(i)) })) });
  const google = withTopic(g, (i) => i.query);
  const gnews = withTopic(n, (i) => i.title);
  const youtube = withTopic(y, (i) => i.title);
  // Each matched topic takes its strongest trend of this run: a Google search (the most searched), else a Google News
  // top story (the highest), else a YouTube India video.
  const best = new Map();
  for (const i of google.items.filter((x) => x.topicId)) {
    if ((best.get(i.topicId)?.traffic ?? -1) < (i.traffic ?? 0)) best.set(i.topicId, { source: 'google', query: i.query, traffic: i.traffic, trafficLabel: i.trafficLabel, seenAt });
  }
  for (const i of gnews.items.filter((x) => x.topicId && !best.has(x.topicId))) best.set(i.topicId, { source: 'gnews', title: i.title, rank: i.rank, sites: i.sites, seenAt });
  for (const i of youtube.items.filter((x) => x.topicId && !best.has(x.topicId))) best.set(i.topicId, { source: 'youtube', title: i.title, rank: i.rank, views: i.views, seenAt });
  for (const [id, trend] of best) {
    const demand = parseJson(topics.find((t) => t.id === id).demand_json, {}) ?? {};
    rescoreTopic(db, id, settings, { demand: { ...demand, trend }, now });
  }
  // A trend no longer seen cools down once it is older than score.js allows: the trend leaves the topic's demand and
  // the topic is scored again without it. (Left in place, it would be cooled again on every run, and each rescore
  // marks the topic updated, so an old topic would keep passing for this week's in the picks.)
  const cooled = topics.filter((t) => !best.has(t.id) && parseJson(t.demand_json, {})?.trend && !trendIsFresh(parseJson(t.demand_json, {}).trend, now));
  for (const t of cooled) {
    const { trend: _stale, ...rest } = parseJson(t.demand_json, {}) ?? {};
    rescoreTopic(db, t.id, settings, { demand: rest, now });
  }
  save(db, { fetchedAt: seenAt, scope, google, gnews, youtube });
  const out = { google: google.items.length, gnews: gnews.items.length, youtube: youtube.items.length, matched: best.size, cooled: cooled.length };
  const failed = [['Google', google], ['Google News', gnews], ['YouTube', youtube]].filter(([, s]) => s.error).map(([name, s]) => `${name}: ${s.error}`);
  log(`trending: ${out.google} Google search(es), ${out.gnews} Google News stor(ies), ${out.youtube} YouTube video(s) in scope; ${out.matched} research topic(s) now trending${failed.length ? `; ${failed.join('; ')}` : ''}`);
  return out;
}

/** The latest refresh slot passed at local time `hhmm`, or null before the first. */
export const trendSlot = (hhmm) => [...TREND_SLOTS].reverse().find((s) => hhmm >= s) ?? null;

/**
 * What the Ideas page shows: the last snapshot with each item's topic only while it is live.
 * { fetchedAt, scope, google, gnews, youtube }.
 */
export function trendingView(db, { settings, now = new Date() }) {
  const snap = parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', SNAPSHOT_KEY)?.value_json, null);
  const live = new Set(liveTopics(db, now).map((t) => t.id));
  const keep = (signal) => (signal ? { ...signal, items: (signal.items ?? []).map((i) => ({ ...i, topicId: i.topicId && live.has(i.topicId) ? i.topicId : null })) } : { ok: false, items: [] });
  return { fetchedAt: snap?.fetchedAt ?? null, scope: settings.research.scope ?? 'ai_tech', google: keep(snap?.google), gnews: keep(snap?.gnews), youtube: keep(snap?.youtube) };
}
