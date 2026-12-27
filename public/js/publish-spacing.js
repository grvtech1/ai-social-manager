// One video a day (20 Oct views audit: four videos went out on 18 Oct within ten hours; with few followers, each new one
// competes with the last for the same first viewers). For the publish pop-up: the other videos posted or going out
// close to the chosen time. No side effects, no imports: used by the browser view and by Node tests.

export const SPACING_HOURS = 20;

const EARLY_LIMIT_MS = 15 * 60_000;
/** "Upload early": YouTube gets the video now and opens it at `at` (ms). Only for a time more than 15 minutes away; a nearer one goes up at its time. */
export const uploadsEarly = (on, at, now = Date.now()) => on === true && at > now + EARLY_LIMIT_MS;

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

// ---- R4-W1: the rules behind the Publish dialog and the Approve button (plain functions, tested in Node) ----

/** Facebook Reels are 90 s at most. Keep in step with REEL_MAX_SECONDS in src/publishing/facebook.js. */
export const FB_REEL_MAX_SECONDS = 90;
const SLOT_MARGIN_MS = 5 * 60_000; // a slot closer than this is too close (the server refuses a time more than 5 min in the past)
const SLOT_SEARCH_DAYS = 60;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** { date: 'YYYY-MM-DD', time: 'HH:MM' } on the wall clock of time zone `tz` at moment `ms`. */
export function localParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const addDays = (date, n) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/**
 * The time the Publish dialog offers first, never empty: his planned time when it is still ahead, otherwise the usual
 * `time` on the first day (today or later) that has no other video within `hours`. `posts` = GET /api/posts rows.
 * { date, time, ms, planned }. R4-W1 review fix (F3): when no day can be worked out (the usual time is empty or unreadable) it returns
 * a safe empty slot { date: '', time: '', ms: NaN, planned: false }, never null: slotText() reads it as '' and buildPublishRequest() refuses it.
 */
export function nextFreeSlot(posts, { contentId, now = Date.now(), time = '18:30', tz, plannedAt = null, hours = SPACING_HOURS, notBefore = 0 }) {
  const earliest = Math.max(now + SLOT_MARGIN_MS, notBefore); // notBefore: a platform that can take nothing until then
  const planned = Date.parse(plannedAt ?? '');
  if (Number.isFinite(planned) && planned > earliest) return { ...localParts(planned, tz), ms: planned, planned: true };
  let first = null;
  let date = localParts(now, tz).date;
  for (let i = 0; i < SLOT_SEARCH_DAYS; i++, date = addDays(date, 1)) {
    const ms = zonedMs(date, time, tz);
    if (!(ms > earliest)) continue;
    first ??= { date, time, ms, planned: false };
    if (nearbyVideos(posts, { contentId, at: ms, hours }).length === 0) return { date, time, ms, planned: false };
  }
  return first ?? { date: '', time: '', ms: NaN, planned: false }; // every day was taken: the first day ahead (the dialog still shows its one-a-day nudge)
}

/** 'today, 6:30 PM' · 'tomorrow, 9:05 AM' · 'Mon 9 Nov, 12:00 AM'; '' when there is no readable date and time. */
export function slotText({ date, time }, { now = Date.now(), tz }) {
  const [y, m, d] = String(date ?? '').split('-').map(Number);
  const [h, mi] = String(time ?? '').split(':').map(Number);
  if (![y, m, d, h, mi].every(Number.isFinite)) return '';
  const today = localParts(now, tz).date;
  const day = date === today ? 'today' : date === addDays(today, 1) ? 'tomorrow' : `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
  return `${day}, ${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * R4-W1 review fix (F4): the request the Publish dialog sends, as { body } or { error, field }. Only the choice 'now' leaves out
 * the date and time (src/web/api-growth.js reads "no date" as "publish now"); 'slot' sends the slot, anything else sends the picked
 * day and time. field: 'pf' | 'date' | 'time' | 'slot' ('slot' = the offered slot has passed or none was found: the dialog looks again).
 * slot and picked are { date, time }; tz = the time zone of that date and time; now = ms.
 */
export function buildPublishRequest({ choice, slot = null, picked = null, platforms = [], trial = null, tz, now = Date.now() }) {
  if (!platforms.length) return { error: 'Pick at least one platform.', field: 'pf' };
  const head = { platforms, ...(trial ? { instagramTrial: trial } : {}) };
  if (choice === 'now') return { body: head };
  const w = choice === 'slot' ? slot : picked;
  const date = w?.date ?? '';
  const time = w?.time ?? '';
  const at = date && time ? zonedMs(date, time, tz) : NaN;
  if (choice === 'slot') return slotAhead(slot, tz, now) ? { body: { ...head, date, time } } : { error: 'That time has passed.', field: 'slot' };
  if (!Number.isFinite(at)) return { error: 'Pick a day and time.', field: date && !time ? 'time' : 'date' };
  if (at <= now) return { error: 'Pick a time in the future.', field: 'date' };
  return { body: { ...head, date, time } };
}

/** True when the slot ({ date, time }) is readable and still ahead of `now` (ms). */
const slotAhead = (slot, tz, now) => Boolean(slot?.date && slot?.time) && zonedMs(slot.date, slot.time, tz) > now;

/**
 * R4-W1 review change (F2): what the Publish button does on a click, before anything is sent.
 * 'send'    = go on (the choice is not the slot, or the slot he was shown is still ahead);
 * 'refresh' = the shown slot has passed but a fresh one is ahead (`fresh`): show the new time and send NOTHING, he presses again;
 * 'pick'    = the shown slot has passed and there is no fresh one: switch to "Pick a time" and ask.
 * It never says 'send' for a slot that buildPublishRequest() would refuse.
 */
export function staleSlotAction({ choice, slot = null, fresh = null, tz, now = Date.now() }) {
  if (choice !== 'slot' || slotAhead(slot, tz, now)) return 'send';
  return slotAhead(fresh, tz, now) ? 'refresh' : 'pick';
}

/** The status line after a click on a slot that has passed; `text` = slotText() of the new slot. */
export const slotPassedText = (text) => `That time has passed. The next free slot is ${text}. Press the button again to confirm.`;

/** The Publish dialog's button says what will happen: "Publish now to 2 platforms" · "Schedule for today, 6:30 PM". */
export function publishButtonLabel({ choice, platformCount = 0, whenText = '' }) {
  if (choice === 'now') return platformCount > 0 ? `${publishButtonText(true)} to ${platformCount} ${platformCount === 1 ? 'platform' : 'platforms'}` : publishButtonText(true);
  return whenText ? `${publishButtonText(false)} for ${whenText}` : publishButtonText(false);
}

/**
 * Whether Facebook may be ticked in the Publish dialog. A video over 90 s goes to Facebook only as its Facebook version,
 * once he has confirmed it (the server refuses otherwise: publishFacebook in src/publishing/publisher.js).
 * fix: 'make' = the "Make Facebook version" action exists for this; 'review' = he must watch and confirm it first.
 */
export function facebookBlock({ durationS, fbReady, fbNeedsReview }) {
  const free = { blocked: false, reason: '', fix: null };
  if (!(durationS > FB_REEL_MAX_SECONDS)) return free;
  if (fbReady && !fbNeedsReview) return free;
  if (fbReady) return { blocked: true, reason: `The ${FB_REEL_MAX_SECONDS} s Facebook version is made but not confirmed yet. Watch it next to the video and press "Facebook version looks good" first.`, fix: 'review' };
  return { blocked: true, reason: `This video is ${Math.round(durationS)} s. Facebook Reels can be ${FB_REEL_MAX_SECONDS} s at most, and the ${FB_REEL_MAX_SECONDS} s Facebook version is not made yet.`, fix: 'make' };
}

const checks = (n) => `${n} ${n === 1 ? 'check' : 'checks'}`;
/** Why the Approve button is grey, in the order he can act on it; '' when it may be pressed. */
export function approveReason({ mustFix = 0, needReason = 0, needTick = 0, unticked = 0 } = {}) {
  if (mustFix > 0) return `Fix ${checks(mustFix)} to approve`;
  // QC single tick: the failing checks he may accept wait for his one "I watched this version" box (needReason: older callers).
  if (needTick > 0) return "Tick 'I watched this version' to approve";
  if (needReason > 0) return `Write a reason for ${checks(needReason)} to approve`;
  if (unticked > 0) return `Tick ${checks(unticked)} to approve`;
  return '';
}

const APPROVED_STATES = new Set(['approved', 'scheduled', 'uploading', 'published', 'failed']);
/** The Approve button on the Checks card: gone once approved, grey with a reason while it cannot be pressed. */
export function approveCardState({ state, allowed, mustFix = 0, qcFresh = true }) {
  if (APPROVED_STATES.has(state)) return { hidden: true, reason: '' };
  if (allowed) return { hidden: false, reason: '' };
  if (state !== 'review_required') return { hidden: false, reason: 'Approve opens when the video is rendered and checked' };
  if (!qcFresh) return { hidden: false, reason: 'Run the latest quality checks first' };
  return { hidden: false, reason: approveReason({ mustFix }) || 'Run the latest quality checks first' };
}
