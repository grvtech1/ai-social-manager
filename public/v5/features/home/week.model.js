// App v5 Home: the week strip. Today and the next 6 days on the wall clock of the settings time zone, from the posts the shared snapshot
// already has. A day with a planned or published post shows it; a day with none is free at his usual time (settings.postTimes.youtube: every
// platform goes out at it). Pure and immutable: no DOM, no network, no clock except `now`.
import { localParts, zonedMs } from '../../../js/publish-spacing.js';

const DAYS = 7;
const ORDER = Object.freeze(['instagram', 'youtube', 'facebook']);
const ON_ITS_WAY = new Set(['pending', 'scheduled', 'scheduled_remote', 'uploading', 'processing_remote']);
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

/** Where a post stands on the strip: { kind, at } or null (a failed post fills no day: it is in the card above). */
function placeOf(post) {
  if (post.state === 'published') return { kind: 'posted', at: Date.parse(post.publishedAt ?? '') };
  if (post.manualCheck) return { kind: 'check', at: Date.parse(post.scheduledAt ?? '') };
  if (!ON_ITS_WAY.has(post.state)) return null;
  return { kind: post.state === 'uploading' ? 'going' : 'planned', at: Date.parse(post.scheduledAt ?? '') };
}

/** One video on one day: its first time, and each platform (with its own time when that is later). */
function entryOf(video, placed, tz) {
  const at = Math.min(...placed.map((p) => p.at));
  const clock = (ms) => timeText(localParts(ms, tz).time);
  const kind = ['check', 'going', 'planned', 'posted'].find((k) => placed.some((p) => p.kind === k));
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
  const placed = videos.flatMap((video) => video.posts.map((post) => ({ video, key: post.platform, ...placeOf(post) })))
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
