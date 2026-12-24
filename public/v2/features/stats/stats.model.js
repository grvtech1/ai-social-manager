// R4-V2 P6-B3: the Stats page as pure data (no DOM, no network, no timer at import: runs under node --test).
// Input = GET /api/analytics/why-views (every published video with the newest views each platform gave, who spoke, and a verdict).
// Rules (the audit corrections): every number comes with its own n; a lesson is a hint unless BOTH kinds have 10 or more videos and their
// middle halves do not overlap; the views of YouTube, Instagram and Facebook are never added together; a missing number carries its reason;
// nothing says what caused a result. "Real face = 3-6x views" is not a rule and appears nowhere.
import { STRINGS } from '../../strings/en.js';
import { isHinglish } from '../ideas/ideas.model.js';
import { median, videoCount } from './charts.js';

const T = STRINGS.stats;
export const TABS = Object.freeze(['week', 'videos', 'compare', 'learning', 'more']);
export const DEFAULT_TAB = 'week';
export const MIN_KIND_N = 3; // the server's WHY.minGroup; why.rules.minGroup wins when it sends one
export const FIRM_N = 10; // fewer videos in a kind than this: its median is a rough guide
const WEEK_DAYS = 7;
const BAR_VIDEOS = 12;
const DAY_MS = 86_400_000;
const PLATFORMS = Object.freeze(['youtube', 'instagram', 'facebook']);

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const num = (n) => Number(n).toLocaleString('en-IN');

export const resolveTab = (tab) => (TABS.includes(tab) ? tab : DEFAULT_TAB);

/** { q1, q3 } by linear interpolation, or null under 4 values (a "middle half" of fewer is not a thing). */
export function quartiles(values) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length < 4) return null;
  const at = (p) => { const i = (s.length - 1) * p; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
  return { q1: at(0.25), q3: at(0.75) };
}

const viewsOf = (video, platform) => { const x = video.platforms?.[platform]?.views; return Number.isFinite(x) ? x : null; };
const ageDays = (video, now) => (now - Date.parse(video.publishedAt)) / DAY_MS;

/** One table cell: the number, or null with the reason it is missing. A real 0 is a number. */
function cellOf(video, platform, { now, failed }) {
  const value = viewsOf(video, platform);
  if (value !== null) return { value, note: null };
  if (failed.has(`${video.contentId}:${platform}`)) return { value: null, note: T.missing.failed };
  if (!video.platforms?.[platform]) return { value: null, note: T.missing.notPosted };
  return { value: null, note: ageDays(video, now) < 1 ? T.missing.under24 : T.missing.notIn };
}

function groupOf(kind, label, values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const q = quartiles(sorted);
  return { key: kind, label, values: sorted, n: sorted.length, median: median(sorted), q1: q?.q1 ?? null, q3: q?.q3 ?? null };
}

/** YouTube views by who spoke: one group for every kind in the data (an empty one is shown as "no numbers yet"). */
function groupsOf(videos, speakers) {
  const kinds = [...new Set(videos.map((v) => v.speaker ?? 'unknown'))];
  return kinds
    .map((kind) => groupOf(kind, speakers?.[kind] ?? kind, videos.filter((v) => (v.speaker ?? 'unknown') === kind).map((v) => viewsOf(v, 'youtube')).filter((x) => x !== null)))
    .sort((a, b) => (b.median ?? -1) - (a.median ?? -1) || b.n - a.n);
}

function lessonOf(groups, minKind, published) {
  const ytN = groups.reduce((sum, g) => sum + g.n, 0);
  const ranked = groups.filter((g) => g.n >= minKind);
  if (ranked.length < 2) return { kind: 'none', text: fmt(T.lesson.none, { count: videoCount(ytN) }), n: ytN, groups: [] };
  const [a, b] = ranked;
  const firm = a.n >= FIRM_N && b.n >= FIRM_N && a.q1 !== null && b.q3 !== null && a.q1 > b.q3;
  const pair = fmt(T.lesson.pair, { a: a.label, am: num(a.median), an: videoCount(a.n), b: b.label, bm: num(b.median), bn: videoCount(b.n) });
  const used = fmt(T.lesson.from, { n: a.n + b.n, all: published });
  const leftOut = minKind > 1 ? ` ${fmt(T.lesson.leftOut, { min: minKind })}` : ''; // plural-safe: it is not said for a minimum of 1
  const text = `${pair} ${firm ? T.lesson.gap : T.lesson.hint} ${used}${leftOut} ${T.lesson.swing}`;
  return { kind: firm ? 'gap' : 'hint', text, n: a.n + b.n, groups: [a, b] };
}

/** The best video of the last 7 days, ranked on ONE platform: YouTube if any of them has a YouTube number, else Instagram, else Facebook. */
function bestOf(week, now) {
  for (const platform of PLATFORMS) {
    const ranked = week.filter((v) => viewsOf(v, platform) !== null).sort((a, b) => viewsOf(b, platform) - viewsOf(a, platform) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    if (!ranked.length) continue;
    const v = ranked[0];
    return { id: v.contentId, title: v.title, lang: isHinglish(v.title) ? 'hi-Latn' : '', platform, views: viewsOf(v, platform), days: Math.max(0, Math.floor(ageDays(v, now))), verdict: v.verdict?.text ?? '' };
  }
  return null;
}

function summaryOf(n, withNumbers, due) {
  if (n === 0) return T.summary.empty;
  const base = fmt(T.summary.some, { with: withNumbers, n });
  if (!(due > 0)) return base;
  return `${base} ${fmt(due === 1 ? T.summary.dueOne : T.summary.dueMany, { n: due })}`;
}

/**
 * why = the why-views answer; opts = { now, failed: ['<contentId>:<platform>', ...] (uploads that failed), due: number|null (check-ins due) }.
 * Returns { status, n, withNumbers, summary, week: { count, best, none }, lesson, rows, bars, strip }.
 */
export function buildStats(why, { now = Date.now(), failed = [], due = null, published = null } = {}) {
  const videos = (Array.isArray(why?.videos) ? why.videos : []).filter((v) => v && typeof v === 'object');
  const all = Number.isInteger(published) ? published : videos.length; // "published" is the shared count (P4-B3 DEFINITIONS.live); this page's own list when it is not known
  const ctx = { now, failed: new Set(failed) };
  const newestFirst = videos.slice().sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
  const withNumbers = videos.filter((v) => PLATFORMS.some((p) => viewsOf(v, p) !== null)).length;
  const week = videos.filter((v) => ageDays(v, now) <= WEEK_DAYS);
  const best = bestOf(week, now);
  const groups = groupsOf(videos, why?.speakers);
  const minKind = Number(why?.rules?.minGroup) || MIN_KIND_N;
  const rows = newestFirst.map((v) => {
    const days = ageDays(v, now);
    return {
      id: v.contentId, title: v.title, lang: isHinglish(v.title) ? 'hi-Latn' : '', who: why?.speakers?.[v.speaker] ?? v.speaker ?? '',
      days: Number.isFinite(days) ? Math.max(0, Math.floor(days)) : null, cells: Object.fromEntries(PLATFORMS.map((p) => [p, cellOf(v, p, ctx)])),
    };
  });
  const bars = newestFirst.filter((v) => viewsOf(v, 'youtube') !== null || viewsOf(v, 'instagram') !== null).slice(0, BAR_VIDEOS).map((v) => {
    const youtube = cellOf(v, 'youtube', ctx);
    const instagram = cellOf(v, 'instagram', ctx);
    return { id: v.contentId, title: v.title, lang: isHinglish(v.title) ? 'hi-Latn' : '', values: { youtube: youtube.value, instagram: instagram.value }, reasons: { youtube: youtube.note, instagram: instagram.note } };
  });
  return Object.freeze({
    status: videos.length ? 'ready' : 'empty',
    n: videos.length,
    withNumbers,
    summary: summaryOf(all, withNumbers, due),
    week: { count: week.length, best, none: best ? null : T.week.none },
    lesson: lessonOf(groups, minKind, all),
    rows,
    bars,
    strip: groups,
  });
}
