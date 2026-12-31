// App v5 Ideas: the other views as pure data: trending, other channels, all topics, sources and research runs. Pure: no DOM, no network.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { toStory } from './story.model.js';

const HOUR = 3_600_000;
const HTTP = /^https?:\/\/[^\s"'<>]+$/i;
const str = (v) => String(v ?? '').trim();
const link = (v) => (HTTP.test(str(v)) ? str(v) : '');
const hoursSince = (at, now) => { const t = Date.parse(at ?? ''); return Number.isFinite(t) ? Math.max(0, (now - t) / HOUR) : null; };

/** GET /api/research/trending as three lists. Each row: { key, title, url, topicId, ageHours, searches, sites, views, source }. */
export function trendingRows(data, now = Date.now()) {
  const part = (signal, row) => Object.freeze({
    failed: str(signal?.error),
    skipped: str(signal?.skipped),
    rows: Object.freeze((signal?.items ?? []).map((item, i) => Object.freeze({ topicId: item.topicId ?? '', ...row(item, i) }))),
  });
  return Object.freeze({
    fetchedAt: data?.fetchedAt ?? null,
    google: part(data?.google, (t, i) => ({
      key: `g${i}`, title: str(t.query), url: link(t.news?.[0]?.url), source: str(t.news?.[0]?.source), newsTitle: str(t.news?.[0]?.title),
      searches: str(t.trafficLabel) || (t.traffic ? String(t.traffic) : ''), ageHours: hoursSince(t.startedAt, now),
    })),
    news: part(data?.gnews, (s, i) => ({ key: `n${i}`, title: str(s.title), url: link(s.url), source: str(s.source), sites: Number(s.sites) || 0, ageHours: hoursSince(s.publishedAt, now) })),
    youtube: part(data?.youtube, (v, i) => ({ key: `y${i}`, title: str(v.title), url: link(v.url), source: str(v.channel), views: Number(v.views) || 0, ageHours: hoursSince(v.publishedAt, now) })),
  });
}

/** GET /api/competitors videos: views per hour since each came out. */
export function channelRows(videos, now = Date.now()) {
  return Object.freeze((Array.isArray(videos) ? videos : []).map((v) => {
    const hours = hoursSince(v.published_at, now);
    const views = Number(v.views) || 0;
    return Object.freeze({ id: str(v.video_id), title: str(v.title), channel: str(v.channel), url: link(v.url), ageHours: hours, perHour: Math.round(views / Math.max(1, hours ?? 1)), above: Boolean(v.outlier) });
  }));
}

export const TOPIC_FILTERS = Object.freeze(['all', 'strong', 'news', 'tutorial', 'experiment']);
export const TOPIC_PART = 30;

/** Everything found, filtered by the search words and the chosen part; strongest first (the server's order). */
export function topicRows(topics, { q = '', filter = 'all', hidden = new Set(), now = Date.now() } = {}) {
  const needle = str(q).toLowerCase();
  return (Array.isArray(topics) ? topics : [])
    .filter((t) => t && !hidden.has(t.id))
    .map((t) => toStory(t, { now }))
    .filter((s) => (filter === 'all' ? true : filter === 'strong' ? s.word === 'strong' : s.pillar === filter))
    .filter((s) => !needle || `${s.title} ${s.publishers.join(' ')}`.toLowerCase().includes(needle));
}

/** A source's last read in plain parts: { state: 'never' | 'ok' | 'failed', items, error: { key, n } }. */
export function sourceHealth(source) {
  const status = str(source?.last_status);
  if (!source?.last_fetched_at) return Object.freeze({ state: 'never', at: null, items: 0, error: null });
  const ok = status.match(/^ok \((\d+) items?\)/);
  if (ok) return Object.freeze({ state: 'ok', at: source.last_fetched_at, items: Number(ok[1]), error: null });
  const http = status.match(/HTTP (\d{3})/);
  const key = http ? 'http' : /timeout|timed out|aborted/i.test(status) ? 'time' : /ENOTFOUND|ECONN|EAI_AGAIN|fetch failed|network/i.test(status) ? 'reach'
    : /feed|xml|parse/i.test(status) ? 'format' : 'other';
  return Object.freeze({ state: 'failed', at: source.last_fetched_at, items: 0, error: Object.freeze({ key, n: http ? Number(http[1]) : 0 }) });
}

/** The research line on top: from GET /api/research/runs (newest first). */
export function researchState(runs) {
  if (!Array.isArray(runs)) return Object.freeze({ state: 'unread', at: null, found: 0, failed: 0, why: '' });
  const last = runs[0];
  if (!last) return Object.freeze({ state: 'never', at: null, found: 0, failed: 0, why: '' });
  const at = last.finished_at ?? last.started_at;
  if (last.status === 'running') return Object.freeze({ state: 'running', at: last.started_at, found: 0, failed: 0, why: '' });
  if (last.status === 'failed') {
    const why = str(last.error).split('\n')[0].slice(0, 160);
    // retryAt: the app tries again by itself, so he is not asked to
    return Object.freeze(last.retryAt ? { state: 'waiting', at, retryAt: last.retryAt, found: 0, failed: 0, why } : { state: 'failed', at, found: 0, failed: 0, why });
  }
  return Object.freeze({ state: 'done', at, found: Number(last.stats?.topicsCreated) || 0, failed: last.stats?.failedSources?.length ?? 0, why: '' });
}

/** The topics on his subjects, and the ones off them (the server marks the lane): { topics, offTopics }. */
export function splitByLane(rows) {
  const isOff = (t) => t.demand?.fit?.lane === 'off';
  return { topics: rows.filter((t) => !isOff(t)), offTopics: rows.filter(isOff) };
}

/** What a finished "Write new ideas" job really did, in words: { say, bad }. */
export function refillOutcome(result, now = Date.now()) {
  const D = W.drafts;
  if (result?.skipped) {
    const why = String(result.skipped);
    if (/AI provider/i.test(why)) return { say: D.noAi, bad: true };
    if (/stored evidence/i.test(why)) return { say: D.noNews, bad: true };
    return { say: fmt(D.noneWritten, { why }), bad: true };
  }
  if (result?.quotaDeferred) {
    const hours = Math.max(1, Math.ceil((Date.parse(result.retryAfter) - now) / HOUR));
    if (!Number.isFinite(hours)) return { say: D.askLater, bad: false };
    return { say: hours === 1 ? D.quotaHour : fmt(D.quotaHours, { n: hours }), bad: false };
  }
  if (result?.retryDeferred) return { say: D.retrySoon, bad: false };
  return { say: D.askDone, bad: false };
}
