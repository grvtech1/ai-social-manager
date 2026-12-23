// App v5 Home: the week strip. Today and the next 6 days on the wall clock of the settings time zone, from the posts the shared snapshot
// already has. A day with a planned or published post shows it; a day with none is free at his usual time (settings.postTimes.youtube: every
// platform goes out at it). Pure and immutable: no DOM, no network, no clock except `now`.
import { localParts, zonedMs } from '../../../js/publish-spacing.js';

const DAYS = 7;
const ORDER = Object.freeze(['instagram', 'youtube', 'facebook']);
const KINDS = Object.freeze(['check', 'checking', 'going', 'planned', 'hidden', 'posted']); // a day's video says the first of these its posts have
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

const utc = (date, plus = 0) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + plus)); };

/** '18:30' -> '6:30 pm'; '' when unreadable. */
export function timeText(time) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(time ?? ''));
  return m ? `${Number(m[1]) % 12 || 12}:${m[2]} ${Number(m[1]) < 12 ? 'am' : 'pm'}` : '';
}

/** 'Wednesday, 23 December' in the time zone. */
export function dayLine(now, tz) {
  const part = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(new Date(now));
  return `${part({ weekday: 'long' })}, ${part({ day: 'numeric', month: 'long' })}`;
}

/**
 * Where a post stands on the strip: { kind, at }, or null (a failed post fills no day: it is in the card above). Everything the platform has or may
 * have takes its day, so the day is not offered again: 'checking' = the app is still finding out, 'hidden' = it is there but not public.
 */
function placeOf(post, now) {
  const planned = Date.parse(post.scheduledAt ?? '');
  const ahead = planned > now;
  switch (post.state) {
    case 'published': return { kind: 'posted', at: Date.parse(post.publishedAt ?? '') };
    case 'needs_reconciliation': return { kind: post.manualCheck ? 'check' : 'checking', at: planned };
    case 'uploading': case 'processing_remote': return { kind: ahead ? 'planned' : 'going', at: planned };
    case 'scheduled_remote': return { kind: ahead ? 'planned' : 'checking', at: planned };
    case 'uploaded_private': case 'uploaded_unlisted': return { kind: 'hidden', at: Number.isFinite(planned) ? planned : Date.parse(post.updatedAt) };
    case 'pending': case 'scheduled': return { kind: 'planned', at: planned };
    default: return null;
  }
}

/** One video on one day: its first time, and each platform (with its own time when that is later). */
function entryOf(video, placed, tz) {
  const at = Math.min(...placed.map((p) => p.at));
  const clock = (ms) => timeText(localParts(ms, tz).time);
  const kind = KINDS.find((k) => placed.some((p) => p.kind === k));
  const platforms = placed.toSorted((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key))
    .map((p) => Object.freeze({ key: p.key, time: clock(p.at) === clock(at) ? '' : clock(p.at) }));
  return Object.freeze({ id: video.id, title: video.title, lang: video.lang, coverUrl: video.coverUrl, kind, at, time: clock(at), platforms: Object.freeze(platforms) });
}

/**
 * -> 7 days { date, day: '23', weekday: 'Wed', isToday, entries, free }. free = { time } on an empty day whose usual time is still ahead
 * (time '' when the settings could not be read), else null.
 */
export function buildStrip({ videos = [], now, tz, time = '' }) {
  const today = localParts(now, tz).date;
  const placed = videos.flatMap((video) => video.posts.map((post) => ({ video, key: post.platform, ...placeOf(post, now) })))
    .filter((p) => Number.isFinite(p.at)).map((p) => ({ ...p, date: localParts(p.at, tz).date }));
  return Object.freeze(Array.from({ length: DAYS }, (_, i) => {
    const day = utc(today, i);
    const date = day.toISOString().slice(0, 10);
    const here = placed.filter((p) => p.date === date);
    const entries = [...new Set(here.map((p) => p.video))].map((video) => entryOf(video, here.filter((p) => p.video === video), tz)).sort((a, b) => a.at - b.at);
    const passed = time !== '' && zonedMs(date, time, tz) <= now;
    const free = entries.length || passed ? null : Object.freeze({ time: timeText(time) });
    return Object.freeze({ date, day: String(day.getUTCDate()), weekday: WEEKDAYS[day.getUTCDay()], isToday: i === 0, entries: Object.freeze(entries), free });
  }));
}
