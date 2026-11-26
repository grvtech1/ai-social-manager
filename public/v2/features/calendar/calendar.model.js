// R4-V2 P6-CAL: the Calendar model. Pure and immutable: no DOM, no network, no clock except where `now` is a parameter.
// One week (Monday to Sunday, on the wall clock of his time zone) of the videos the shared app data already knows: published ones on the day they
// went out, scheduled ones on their planned day, uploads that need one tap, free slots at the usual time, and the open slots of the 30-day plan.
// Free slots follow the same one-a-day rule as the Publish sheet (public/js/publish-spacing.js nearbyVideos), so both say the same thing.
import { zonedMs, nextFreeSlot, nearbyVideos } from '../../../js/publish-spacing.js';
import { failures, stage as stageOf } from '../../shared/status-model.js';
import { STRINGS } from '../../strings/en.js';

const T = STRINGS.calendar;
const DAYS = 7;
const PHONE_DAYS = 3; // a phone shows this many days first; the rest of the week is one tap away
export const DEFAULT_TZ = 'Asia/Kolkata';
export const DEFAULT_TIME = '18:30';
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const OPEN_POST = new Set(['pending', 'scheduled', 'scheduled_remote', 'uploading']);
const ONE_TAP_POST = new Set(['failed', 'missed', 'held_for_review']);
const PLAN_OPEN = new Set(['planned', 'in_production']);
const MOVES = Object.freeze({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, PageUp: -DAYS, PageDown: DAYS });

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms) => fmt(forms[n === 1 ? 'one' : 'other'], { n });
const parts = (date) => String(date).split('-').map(Number);
const utcDay = (date) => { const [y, m, d] = parts(date); return new Date(Date.UTC(y, m - 1, d)); };

// ---------- dates ----------
export const addDays = (date, n) => { const [y, m, d] = parts(date); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
/** The Monday of the week that holds `date` ('YYYY-MM-DD'). */
export const weekStartOf = (date) => addDays(date, -((utcDay(date).getUTCDay() + 6) % 7));
export const weekdayOf = (date) => WEEKDAYS[utcDay(date).getUTCDay()];

/** { date: 'YYYY-MM-DD', time: 'HH:MM' } on the wall clock of `tz` at moment `ms`. */
export function localParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export const todayOf = (ms, tz = DEFAULT_TZ) => localParts(ms, tz).date;

/** '18:30' -> '6:30 PM'; '' when unreadable. */
export function timeText(time) {
  const [h, m] = String(time ?? '').split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const dayLabel = (date) => { const [, m, d] = parts(date); return `${d} ${MONTHS[m - 1]}`; };
/** '2 – 8 Nov' · '30 Nov – 6 Dec'. */
export function rangeText(start) {
  const end = addDays(start, DAYS - 1);
  const [, m1, d1] = parts(start);
  const [, m2, d2] = parts(end);
  return m1 === m2 ? `${d1} – ${d2} ${MONTHS[m2 - 1]}` : `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]}`;
}

// ---------- the videos on the days ----------
/** The oldest video that is ready to go out (the one the free slot offers), or null. A video with a failed upload is not: its fix is on its own day. */
export function oldestReady(videos) {
  const list = videos.filter((v) => stageOf(v) === 'ready' && failures(v).length === 0);
  const ms = (v) => Date.parse(v.updatedAt ?? '') || 0;
  return list.length ? list.reduce((a, b) => (ms(b) < ms(a) ? b : a)) : null;
}

const postRows = (videos) => videos.flatMap((v) => v.posts.map((p) => ({ content_id: v.id, title: v.title, state: p.state, scheduled_at: p.scheduledAt, published_at: p.publishedAt })));

/** One entry per (video, kind, day): the earliest time of its posts and the platforms in their order. */
function videoItems(videos, tz) {
  const out = new Map();
  const add = (kind, video, post, at) => {
    if (!Number.isFinite(at)) return;
    const where = localParts(at, tz);
    const key = `${kind}|${video.id}|${where.date}`;
    const have = out.get(key);
    if (have) {
      out.set(key, { ...have, platforms: have.platforms.includes(post.platform) ? have.platforms : [...have.platforms, post.platform], at: Math.min(have.at, at), time: timeText(localParts(Math.min(have.at, at), tz).time) });
      return;
    }
    const why = kind === 'fix' ? failures(video).find((f) => f.platform === post.platform || f.platform === null)?.why ?? '' : '';
    out.set(key, { kind, date: where.date, videoId: video.id, title: video.title, lang: video.lang ?? '', platforms: [post.platform], at, time: timeText(where.time), why });
  };
  for (const v of videos) {
    for (const p of v.posts) {
      if (p.state === 'published') add('live', v, p, Date.parse(p.publishedAt ?? ''));
      else if (ONE_TAP_POST.has(p.state) || p.manualCheck) add('fix', v, p, Date.parse(p.scheduledAt ?? ''));
      else if (OPEN_POST.has(p.state)) add('scheduled', v, p, Date.parse(p.scheduledAt ?? ''));
    }
  }
  return [...out.values()];
}

function planItems(plan, shownVideoIds) {
  return plan.filter((s) => PLAN_OPEN.has(s.status) && !(s.content_id && shownVideoIds.has(s.content_id))).map((s) => {
    const canMake = Boolean(s.topic_id) && !s.content_id;
    return { kind: 'plan', date: s.date, slotId: s.id, title: s.title ?? '', hook: s.hook ?? '', notes: s.notes ?? '', topicId: s.topic_id ?? null, status: s.status, contentId: s.content_id ?? null, canMake, reason: s.content_id || s.topic_id ? '' : T.item.needsTopic };
  });
}

const slotAhead = (date, time, tz, now) => { const ms = zonedMs(date, time, tz); return Number.isFinite(ms) && ms > now; };

/**
 * buildWeek({ videos, plan, now, tz, time, weekStart, ready }) -> frozen week.
 * `ready` (the video the free slot offers) is shown on the first free slot there is, the same one the Publish sheet offers first.
 */
export function buildWeek({ videos = [], plan = [], now = Date.now(), tz = DEFAULT_TZ, time = DEFAULT_TIME, weekStart, ready = null } = {}) {
  const start = weekStartOf(weekStart ?? todayOf(now, tz));
  const today = todayOf(now, tz);
  const rows = postRows(videos);
  const placed = videoItems(videos, tz);
  const firstFree = ready ? nextFreeSlot(rows, { contentId: ready.id, now, time, tz }).date : null;
  const shown = new Set(placed.map((i) => i.videoId));
  const planned = planItems(plan, shown);
  const todayAt = Math.round((utcDay(today) - utcDay(start)) / 86_400_000);
  const firstShown = todayAt >= 0 && todayAt < DAYS ? Math.min(todayAt, DAYS - PHONE_DAYS) : 0;
  const days = Array.from({ length: DAYS }, (_, i) => {
    const date = addDays(start, i);
    const items = [
      ...placed.filter((x) => x.date === date),
      ...planned.filter((x) => x.date === date),
    ];
    if (slotAhead(date, time, tz, now) && nearbyVideos(rows, { contentId: '', at: zonedMs(date, time, tz) }).length === 0) {
      items.push({ kind: 'slot', date, time: timeText(time), ready: date === firstFree ? ready : null });
    }
    const order = { fix: 0, live: 1, scheduled: 1, plan: 2, slot: 3 };
    const sorted = items.sort((a, b) => order[a.kind] - order[b.kind] || (a.at ?? 0) - (b.at ?? 0));
    return Object.freeze({ date, weekday: weekdayOf(date), label: dayLabel(date), isToday: date === today, isPast: date < today, later: i < firstShown || i >= firstShown + PHONE_DAYS, items: Object.freeze(sorted.map((x) => Object.freeze(x))) });
  });
  const all = days.flatMap((d) => d.items);
  const summary = Object.freeze({ scheduled: all.filter((i) => i.kind === 'scheduled').length, live: all.filter((i) => i.kind === 'live').length, free: all.filter((i) => i.kind === 'slot').length });
  return Object.freeze({ weekStart: start, weekEnd: addDays(start, DAYS - 1), rangeText: rangeText(start), days: Object.freeze(days), laterCount: days.filter((d) => d.later).length, summary });
}

/** "1 video scheduled · 1 video went out · 3 free slots at 6:30 PM. One a day works best." */
export function summaryText(summary, time = DEFAULT_TIME) {
  const S = T.summary;
  const bits = [
    summary.scheduled ? plural(summary.scheduled, S.scheduled) : '',
    summary.live ? plural(summary.live, S.live) : '',
    summary.free ? `${plural(summary.free, S.free)} ${fmt(S.at, { time: timeText(time) })}` : '',
  ].filter(Boolean);
  return bits.length ? `${bits.join(' · ')}. ${S.hint}` : S.nothing;
}

// ---------- keyboard ----------
/** The day a key moves to, or null when the key is not a movement. */
export function moveDay(date, key) {
  if (key === 'Home') return weekStartOf(date);
  if (key === 'End') return addDays(weekStartOf(date), DAYS - 1);
  return key in MOVES ? addDays(date, MOVES[key]) : null;
}

/** The date of the day button the key was pressed on (the focus may arrive from outside the page's own moves); `fallback` when it is not on one. */
export function focusedDate(target, fallback) {
  const day = target?.closest?.('[data-day]')?.dataset?.day;
  return /^\d{4}-\d{2}-\d{2}$/.test(day ?? '') ? day : fallback;
}

/** What a key press means on the calendar, or null: { type: 'move', key } | { type: 'today' }. */
export function calendarKey(ev, { singleKeys = true, typing = false, dialogOpen = false, onDay = false } = {}) {
  if (typing || dialogOpen || ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  if (onDay && (ev.key in MOVES || ev.key === 'Home' || ev.key === 'End')) return { type: 'move', key: ev.key };
  if (singleKeys && String(ev.key).toLowerCase() === 't') return { type: 'today' };
  return null;
}

/** What Enter on a day does: open its fix or video, the Schedule sheet on the free slot, the planned video; else nothing. */
export function dayAction(day) {
  const href = (id) => `#/videos/${encodeURIComponent(id)}`;
  const pick = (...kinds) => day.items.find((i) => kinds.includes(i.kind));
  const first = pick('fix') ?? pick('live', 'scheduled');
  if (first) return { type: 'open', href: href(first.videoId) };
  const slot = pick('slot');
  if (slot?.ready) return { type: 'schedule', videoId: slot.ready.id };
  const made = day.items.find((i) => i.kind === 'plan' && i.contentId);
  if (made) return { type: 'open', href: href(made.contentId) };
  return { type: 'none' };
}
