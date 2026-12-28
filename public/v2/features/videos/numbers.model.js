// 14 Nov 2026: the Numbers block on a video's page. Pure: it reads the answer of GET /api/analytics/why-views (each published video with the
// newest reading of every platform it is on) and says what to show. A platform that has no reading yet is "not in yet", never a made-up 0;
// views of different platforms are shown side by side and never added.
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.videos.numbers;
const PLATFORM_ORDER = Object.freeze(['youtube', 'instagram', 'facebook']);
const NUMBER = new Intl.NumberFormat('en-IN');

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const finite = (x) => (Number.isFinite(x) ? x : null);
const count = (x) => (finite(x) === null ? null : NUMBER.format(x));
const percent = (x) => (finite(x) === null ? null : `${Math.round(x)}%`);
const shareOf = (x) => (finite(x) === null ? null : `${Math.round(x * 100)}%`);
const seconds = (x) => (finite(x) !== null && Math.round(x) > 0 ? `${Math.round(x)} s` : null);
const plural = (n, forms) => fmt(forms[n === 1 ? 'one' : 'other'], { n });

/** A small count for a small chip: 999, 1.3K, 12K, 1.2M. null when there is no number (never a made-up 0). */
export function compactCount(x) {
  if (!Number.isFinite(x) || x < 0) return null;
  if (x < 999.5) return String(Math.round(x));
  const k = x < 10_000 ? Math.round(x / 100) / 10 : Math.round(x / 1000);
  if (k < 1000) return `${k}K`;
  return `${x < 10_000_000 ? Math.round(x / 100_000) / 10 : Math.round(x / 1_000_000)}M`;
}

/** The newest views of every platform for every video: { contentId: { youtube: 1337, instagram: null, ... } } (null = no reading yet). */
export function viewsByVideo(why) {
  const out = {};
  for (const v of Array.isArray(why?.videos) ? why.videos : []) {
    if (!v?.contentId) continue;
    out[v.contentId] = Object.fromEntries(Object.entries(v.platforms ?? {}).map(([platform, s]) => [platform, finite(s?.views)]));
  }
  return out;
}

/** "just now", "16 minutes ago", "2 hours ago", "3 days ago": whole units that have passed; from 48 hours on it is counted in days. null when the time is not known. */
export function readingAgo(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return null;
  const minutes = Math.max(0, Math.floor((now - t) / 60_000));
  if (minutes < 1) return T.ago.now;
  if (minutes < 60) return plural(minutes, T.ago.minute);
  return minutes < 2880 ? plural(Math.floor(minutes / 60), T.ago.hour) : plural(Math.floor(minutes / 1440), T.ago.day);
}

// What each platform tells besides views (only the ones that have a number are shown).
const FACTS = Object.freeze({
  youtube: (s) => [[T.facts.stayed, percent(s.stayed)], [T.facts.avg, shareOf(s.share) ?? seconds(s.avgS)], [T.facts.likes, count(s.likes)], [T.facts.comments, count(s.comments)]],
  instagram: (s) => [[T.facts.reach, count(s.reach)], [T.facts.skip, percent(s.skip)], [T.facts.avg, shareOf(s.share) ?? seconds(s.avgS)], [T.facts.shares, count(s.shares)], [T.facts.saves, count(s.saves)]],
  facebook: (s) => [[T.facts.avgWatch, seconds(s.avgS)]],
});

/** The Numbers block of one video: { rows: [{ platform, name, viewsText, facts, ago }], any, asOf } or null when the video has no numbers entry. */
export function numbersModel(why, contentId, { now = Date.now() } = {}) {
  const video = (why?.videos ?? []).find((v) => v.contentId === contentId);
  if (!video) return null;
  const rows = PLATFORM_ORDER.filter((p) => video.platforms?.[p]).map((platform) => {
    const s = video.platforms[platform];
    return Object.freeze({
      platform,
      name: STRINGS.videos.platforms[platform] ?? platform,
      views: finite(s.views),
      viewsText: count(s.views),
      facts: Object.freeze(FACTS[platform](s).filter(([, text]) => text !== null).map(([label, text]) => Object.freeze({ label, text }))),
      ago: readingAgo(s.at, now),
      at: s.at ?? null,
    });
  });
  if (!rows.length) return null;
  const newest = rows.map((r) => r.at).filter(Boolean).sort().at(-1) ?? null;
  return Object.freeze({ rows: Object.freeze(rows), any: rows.some((r) => r.viewsText !== null), asOf: readingAgo(newest, now) });
}
