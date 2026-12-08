// v2 Videos fix (9 Nov): the logic of the Newest view, the default of the Videos list. The owner could not find what he had just made
// or posted ("recent videos do not show first"): every video is listed by when it last moved forward (made, rendered or posted), the
// newest first, and the chips filter it by the snapshot's own sets. Pure (no document, no network); videos.api.js re-exports it.
import { frameOf, partition, needsYou, stage as stageOf } from '../../shared/status-model.js';

const ms = (iso) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? t : 0; };

/** The Newest view shows this many rows before "Show N older" (a search or a chip shows every match). */
export const RECENT_CAP = Object.freeze({ wide: 40, phone: 15 });
/** The chips above the Newest list: ?show=<key>. */
export const SHOW_KEYS = Object.freeze(['needs', 'working', 'scheduled', 'live']);

/** The time of the video's last post (a published one), 0 when it is not posted. */
export const postedMs = (video) => Math.max(0, ...video.posts.filter((p) => p.state === 'published').map((p) => ms(p.publishedAt)));

/** When the video last moved forward: the newest of made (created), rendered and posted; the last change when none is known. */
export function recentAt(video) {
  return Math.max(ms(video.createdAt), ms(video.renderedAt), postedMs(video)) || ms(video.updatedAt);
}
/** Newest first; equal times keep the order they came in. */
export const newestFirst = (list) => list.map((v, i) => ({ v, i, t: recentAt(v) })).sort((a, b) => b.t - a.t || a.i - b.i).map((x) => x.v);

/** The search (title or topic, any case) and the strip frame. */
export function filterVideos(videos, { query: text = '', stage = null } = {}) {
  const q = String(text).trim().toLowerCase();
  const hit = (v) => String(v.title).toLowerCase().includes(q) || String(v.topic ?? '').toLowerCase().includes(q);
  return videos.filter((v) => (!q || hit(v)) && (!stage || frameOf(v) === stage));
}

/** The numbers on the chips: all from the snapshot (the header, Today and the badge say the same). */
export const chipCounts = (snapshot) => Object.freeze({ all: snapshot.listed, needs: snapshot.needsYou, working: snapshot.parts.working, scheduled: snapshot.counts.scheduled, live: snapshot.live });

function inShow(videos, show) {
  const ids = (list) => { const set = new Set(list.map((v) => v.id)); return (v) => set.has(v.id); };
  if (show === 'needs') return ids(needsYou(videos));
  if (show === 'working') return ids(partition(videos).working);
  if (show === 'scheduled' || show === 'live') return (v) => frameOf(v) === show;
  return () => true;
}

/** The Newest view: every listed video (the ideas only for the Idea frame), narrowed by the search, the strip frame and the chip, newest first. */
export function recentVideos(videos, { query: text = '', stage = null, show = null } = {}) {
  const listed = stage === 'idea' ? videos : videos.filter((v) => frameOf(v) !== 'idea');
  return newestFirst(filterVideos(listed, { query: text, stage }).filter(inShow(videos, show)));
}

/** The videos that have a script and are not approved yet, newest first. */
export const unfinishedVideos = (videos) => newestFirst(videos.filter((v) => ['record', 'editing', 'review'].includes(stageOf(v))));

/** What the Newest view draws: the newest RECENT_CAP rows, the rest (the oldest) behind "Show N older"; a filter never hides a row. */
export function recentPlan(list, { phone = false, showAll = false, filtered = false } = {}) {
  const cap = phone ? RECENT_CAP.phone : RECENT_CAP.wide;
  const rows = showAll || filtered ? list : list.slice(0, cap);
  return Object.freeze({ rows: Object.freeze(rows), total: list.length, hidden: list.length - rows.length });
}

const words = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The topic under the title, only when it says something the title does not. */
export function topicLine(video) {
  const topic = words(video.topic);
  const title = words(video.title);
  return !topic || title.includes(topic) || topic.includes(title) ? '' : String(video.topic).trim();
}

const PLATFORM_ORDER = Object.freeze(['youtube', 'instagram', 'facebook']);
/** The platforms that have the video (a published post), in a fixed order. */
export const livePlatforms = (video) => PLATFORM_ORDER.filter((p) => video.posts.some((x) => x.platform === p && x.state === 'published'));
