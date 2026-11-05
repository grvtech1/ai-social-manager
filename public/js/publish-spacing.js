// One video a day (20 Oct views audit: four videos went out on 18 Oct within ten hours; with few followers, each new one
// competes with the last for the same first viewers). For the publish pop-up: the other videos posted or going out
// close to the chosen time. No side effects, no imports: used by the browser view and by Node tests.

export const SPACING_HOURS = 20;

/** The Publish dialog's button: with "Publish now" ticked the post goes out at once, so it must not read "Schedule". */
export const publishButtonText = (publishNow) => (publishNow === true ? 'Publish now' : 'Schedule');

/** The message after the button worked. */
export const publishDoneText = (publishNow) => (publishNow === true ? 'Publishing started' : 'Publishing scheduled');

/** The moment (ms) a wall-clock date ('YYYY-MM-DD') and time ('HH:MM') mean in time zone `tz`; NaN when unreadable. */
export function zonedMs(date, time, tz) {
  const [y, m, d] = String(date ?? '').split('-').map(Number);
  const [h, mi] = String(time ?? '').split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  if (!Number.isFinite(wall)) return NaN;
  const offsetAt = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) - t;
  };
  // Twice: the offset at the guess, then at the answer (a clock change between them).
  return wall - offsetAt(wall - offsetAt(wall));
}
// A post that is out, or on its way out (see OPEN_POST_STATES in src/publishing/publisher.js), or held for his review.
const GOING_OUT = new Set(['published', 'pending', 'scheduled', 'uploading', 'needs_reconciliation', 'processing_remote', 'scheduled_remote', 'held_for_review']);

/**
 * Other videos posted or going out within `hours` of `at` (ms), nearest first: [{ title, at (ISO), published }].
 * `posts` = GET /api/posts rows; one video's posts on several platforms count once, at its earliest.
 */
export function nearbyVideos(posts, { contentId, at, hours = SPACING_HOURS }) {
  const byVideo = new Map();
  for (const p of posts ?? []) {
    if (p.content_id === contentId || !GOING_OUT.has(p.state)) continue;
    const t = Date.parse((p.state === 'published' ? p.published_at : p.scheduled_at) ?? '');
    if (!Number.isFinite(t)) continue;
    const prev = byVideo.get(p.content_id);
    if (!prev || t < prev.t) byVideo.set(p.content_id, { title: p.title, t, published: p.state === 'published' });
  }
  return [...byVideo.values()]
    .filter((v) => Math.abs(v.t - at) < hours * 3_600_000)
    .sort((a, b) => Math.abs(a.t - at) - Math.abs(b.t - at))
    .map((v) => ({ title: v.title, at: new Date(v.t).toISOString(), published: v.published }));
}
