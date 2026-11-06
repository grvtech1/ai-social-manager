// R4-V2 P6-CAL: the Calendar page logic (R4-B-V6-DELTAS.md: calendarWeek). Dependency-free: node built-ins only, no DOM.
// Covers public/v2/features/calendar/calendar.model.js (the week of scheduled and live videos, free slots at the usual time, the 30-day plan,
// the keyboard map) and calendar.api.js (the calls). Fixtures are made by the real status model, so the page and the Today strip read the same posts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toVideo } from '../public/v2/shared/status-model.js';
import { STRINGS } from '../public/v2/strings/en.js';
import * as M from '../public/v2/features/calendar/calendar.model.js';
import * as api from '../public/v2/features/calendar/calendar.api.js';
import * as S from '../public/v2/features/calendar/calendar.slot.js';

const TZ = 'Asia/Kolkata';
// Thu 5 Nov 2026, 5:30 PM India time: today's 6:30 PM slot is still ahead.
const NOW = Date.parse('2026-11-05T12:00:00.000Z');
const SLOT_UTC = (day) => `2026-11-${day}T13:00:00.000Z`; // 6:30 PM India time on that day
let n = 0;
const post = (contentId, over = {}) => ({ id: `p${++n}`, content_id: contentId, platform: 'youtube', state: 'scheduled', scheduled_at: null, published_at: null, updated_at: '2026-11-04T10:00:00.000Z', last_error: '', ...over });
const video = (id, title, state, posts = []) => toVideo({ id, title, state, updated_at: '2026-11-04T10:00:00.000Z', target_platforms_json: '["youtube","instagram"]' }, { posts });
const live = (id, day, title = `Live ${id}`) => video(id, title, 'published', [post(id, { state: 'published', published_at: SLOT_UTC(day) })]);
const sched = (id, day, title = `Sched ${id}`) => video(id, title, 'scheduled', [post(id, { state: 'scheduled', scheduled_at: SLOT_UTC(day) })]);
const ready = (id, title = `Ready ${id}`) => video(id, title, 'approved');
const plan = (over = {}) => ({ id: `s${++n}`, date: '2026-11-07', status: 'planned', title: 'Plan title', topic_id: 'topic1', content_id: null, pillar: 'tutorial', ...over });
const week = (extra = {}) => M.buildWeek({ videos: [], now: NOW, tz: TZ, time: '18:30', weekStart: '2026-11-02', ...extra });
const day = (w, date) => w.days.find((d) => d.date === date);
const kinds = (d) => d.items.map((i) => i.kind);

// ---------- dates ----------
test('the week starts on Monday: a Sunday, a Monday and a month boundary', () => {
  assert.equal(M.weekStartOf('2026-11-08'), '2026-11-02'); // Sunday
  assert.equal(M.weekStartOf('2026-11-02'), '2026-11-02'); // Monday
  assert.equal(M.weekStartOf('2026-12-01'), '2026-11-30'); // Tuesday, previous month
  assert.equal(M.addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(M.addDays('2026-01-01', -1), '2025-12-31');
});

test('the range text names both months only when they differ', () => {
  assert.equal(M.rangeText('2026-11-02'), '2 – 8 Nov');
  assert.equal(M.rangeText('2026-11-30'), '30 Nov – 6 Dec');
});

test('the time text is a 12-hour clock', () => {
  assert.equal(M.timeText('18:30'), '6:30 PM');
  assert.equal(M.timeText('00:05'), '12:05 AM');
  assert.equal(M.timeText('12:00'), '12:00 PM');
  assert.equal(M.timeText('nonsense'), '');
});

test('today is the day on the wall clock of his time zone, not of UTC', () => {
  assert.equal(M.todayOf(Date.parse('2026-11-05T20:00:00.000Z'), TZ), '2026-11-06'); // 1:30 AM next day in India
  assert.equal(M.todayOf(Date.parse('2026-11-05T20:00:00.000Z'), 'UTC'), '2026-11-05');
});

// ---------- the week ----------
test('a week has 7 days, Monday first; today and the past are marked', () => {
  const w = week();
  assert.deepEqual(w.days.map((d) => d.weekday), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(w.days[0].date, '2026-11-02');
  assert.equal(w.days[6].date, '2026-11-08');
  assert.deepEqual(w.days.map((d) => d.isToday), [false, false, false, true, false, false, false]);
  assert.deepEqual(w.days.map((d) => d.isPast), [true, true, true, false, false, false, false]);
  assert.equal(w.rangeText, '2 – 8 Nov');
  assert.equal(w.days[0].label, '2 Nov');
});

test('a published video sits on the day it went out; a scheduled one on its planned day; each with the time and the platforms', () => {
  const w = week({ videos: [live('a', '03'), sched('b', '07'), ready('c')] });
  const tue = day(w, '2026-11-03');
  assert.deepEqual(kinds(tue), ['live']);
  assert.equal(tue.items[0].videoId, 'a');
  assert.equal(tue.items[0].time, '6:30 PM');
  assert.deepEqual(tue.items[0].platforms, ['youtube']);
  const sat = day(w, '2026-11-07');
  assert.deepEqual(kinds(sat), ['scheduled']);
  assert.equal(sat.items[0].videoId, 'b');
  assert.equal(w.days.flatMap((d) => d.items).some((i) => i.videoId === 'c'), false, 'a ready video has no day yet');
});

test('two platforms of one video on one day are one item with both platforms', () => {
  const v = video('m', 'Both', 'scheduled', [
    post('m', { platform: 'youtube', scheduled_at: SLOT_UTC('07') }),
    post('m', { platform: 'instagram', scheduled_at: '2026-11-07T13:05:00.000Z' }),
  ]);
  const sat = day(week({ videos: [v] }), '2026-11-07');
  assert.equal(sat.items.filter((i) => i.videoId === 'm').length, 1);
  assert.deepEqual(sat.items[0].platforms, ['youtube', 'instagram']);
  assert.equal(sat.items[0].time, '6:30 PM', 'the earliest time');
});

test('the same video on two days is two items', () => {
  const v = video('m', 'Split', 'scheduled', [
    post('m', { platform: 'youtube', scheduled_at: SLOT_UTC('06') }),
    post('m', { platform: 'instagram', scheduled_at: SLOT_UTC('08') }),
  ]);
  const w = week({ videos: [v] });
  assert.equal(day(w, '2026-11-06').items.filter((i) => i.videoId === 'm').length, 1);
  assert.equal(day(w, '2026-11-08').items.filter((i) => i.videoId === 'm').length, 1);
});

test('an upload that needs one tap shows as a fix item on its planned day, with the reason', () => {
  const v = video('f', 'Failed one', 'failed', [post('f', { state: 'failed', scheduled_at: SLOT_UTC('04'), last_error: 'Instagram refused the video' })]);
  const wed = day(week({ videos: [v] }), '2026-11-04');
  assert.deepEqual(kinds(wed), ['fix']);
  assert.equal(wed.items[0].videoId, 'f');
  assert.ok(wed.items[0].why.length > 0);
});

test('a time in the late evening UTC lands on the next day in India', () => {
  const v = video('late', 'Late', 'scheduled', [post('late', { scheduled_at: '2026-11-06T20:30:00.000Z' })]); // 2:00 AM Sat 7 Nov India time
  const w = week({ videos: [v] });
  assert.equal(day(w, '2026-11-06').items.some((i) => i.videoId === 'late'), false);
  const sat = day(w, '2026-11-07');
  assert.equal(sat.items[0].time, '2:00 AM');
});

// ---------- free slots ----------
test('a free slot is at the usual time on each day that is still ahead and has no other video near it', () => {
  const w = week({ videos: [live('a', '03'), live('w', '04'), sched('b', '06')] });
  assert.deepEqual(w.days.map((d) => d.items.some((i) => i.kind === 'slot')), [false, false, false, true, false, true, true]);
  const slot = day(w, '2026-11-07').items.find((i) => i.kind === 'slot');
  assert.equal(slot.time, '6:30 PM');
});

test('no free slot in the past, and none today once the usual time has passed', () => {
  const late = week({ now: Date.parse('2026-11-05T14:00:00.000Z') }); // 7:30 PM India time
  assert.equal(day(late, '2026-11-05').items.some((i) => i.kind === 'slot'), false);
  assert.equal(day(late, '2026-11-06').items.some((i) => i.kind === 'slot'), true);
  assert.equal(day(late, '2026-11-04').items.some((i) => i.kind === 'slot'), false);
});

test('a video within 20 hours of a slot takes the slot away (one a day works best)', () => {
  const v = video('n', 'Night', 'scheduled', [post('n', { scheduled_at: '2026-11-06T17:30:00.000Z' })]); // 11:00 PM Fri
  const w = week({ videos: [v] });
  assert.equal(day(w, '2026-11-06').items.some((i) => i.kind === 'slot'), false, 'same day');
  assert.equal(day(w, '2026-11-07').items.some((i) => i.kind === 'slot'), false, 'the next evening is 19.5 h later: too near');
  const edge = week({ videos: [video('e', 'Edge', 'scheduled', [post('e', { scheduled_at: '2026-11-06T17:00:00.000Z' })])] }); // exactly 20 h before Sat 6:30 PM
  assert.equal(day(edge, '2026-11-07').items.some((i) => i.kind === 'slot'), true, 'exactly 20 h is allowed, as in the Publish sheet');
});

test('the Schedule button is on the first free slot only, and only when a video is ready (the oldest one)', () => {
  const older = video('r1', 'Older ready', 'approved');
  const newer = toVideo({ id: 'r2', title: 'Newer ready', state: 'approved', updated_at: '2026-11-05T10:00:00.000Z' });
  const w = week({ videos: [newer, older], ready: M.oldestReady([newer, older]) });
  const slots = w.days.flatMap((d) => d.items.filter((i) => i.kind === 'slot'));
  assert.equal(slots.length, 4);
  assert.equal(slots[0].ready?.id, 'r1');
  assert.deepEqual(slots.slice(1).map((s) => s.ready), [null, null, null]);
  assert.equal(M.oldestReady([live('a', '03')]), null);
});

test('a video whose upload failed is not offered for a free slot (its fix is on the day it failed), a clean ready one is', () => {
  const broken = video('x', 'Upload failed', 'failed', [post('x', { state: 'failed', scheduled_at: SLOT_UTC('04'), last_error: 'Instagram refused the video' })]);
  const clean = ready('ok', 'Clean one');
  assert.equal(M.oldestReady([broken]), null);
  assert.equal(M.oldestReady([broken, clean]).id, 'ok');
});

// ---------- the 30-day plan ----------
test('planned slots show as plan items; done and skipped ones do not; a plan already made into a shown video is not doubled', () => {
  const w = week({
    videos: [sched('b', '07')],
    plan: [plan({ id: 'p1', date: '2026-11-06', title: 'Open plan', topic_id: 'x' }), plan({ id: 'p2', date: '2026-11-06', status: 'done' }), plan({ id: 'p3', date: '2026-11-07', content_id: 'b' }), plan({ id: 'p4', date: '2026-11-08', status: 'skipped' })],
  });
  const fri = day(w, '2026-11-06');
  assert.deepEqual(fri.items.filter((i) => i.kind === 'plan').map((i) => i.slotId), ['p1']);
  assert.equal(fri.items.find((i) => i.kind === 'plan').canMake, true);
  assert.equal(day(w, '2026-11-07').items.some((i) => i.kind === 'plan'), false);
  assert.equal(day(w, '2026-11-08').items.some((i) => i.kind === 'plan'), false);
});

test('a plan slot without a topic cannot be made yet and says why', () => {
  const w = week({ plan: [plan({ id: 'p9', date: '2026-11-06', topic_id: null })] });
  const item = day(w, '2026-11-06').items.find((i) => i.kind === 'plan');
  assert.equal(item.canMake, false);
  assert.ok(item.reason.length > 0);
});

// ---------- the summary ----------
test('the summary counts what is scheduled, what went out, and the free slots of the week', () => {
  const w = week({ videos: [live('a', '03'), sched('b', '07')] });
  assert.deepEqual(w.summary, { scheduled: 1, live: 1, free: 3 }); // free: Thu, Fri, Sun
  assert.equal(M.summaryText(w.summary, '18:30'), '1 video scheduled · 1 video went out · 3 free slots at 6:30 PM. One a day works best.');
  assert.equal(M.summaryText({ scheduled: 0, live: 0, free: 0 }, '18:30'), 'Nothing is planned this week.');
  assert.equal(M.summaryText({ scheduled: 2, live: 0, free: 1 }, '18:30'), '2 videos scheduled · 1 free slot at 6:30 PM. One a day works best.');
});

// ---------- keyboard ----------
test('arrow keys move one day, Home and End go to the ends of the week, PageUp and PageDown move a week', () => {
  assert.equal(M.moveDay('2026-11-05', 'ArrowRight'), '2026-11-06');
  assert.equal(M.moveDay('2026-11-05', 'ArrowLeft'), '2026-11-04');
  assert.equal(M.moveDay('2026-11-05', 'ArrowDown'), '2026-11-06');
  assert.equal(M.moveDay('2026-11-05', 'ArrowUp'), '2026-11-04');
  assert.equal(M.moveDay('2026-11-05', 'Home'), '2026-11-02');
  assert.equal(M.moveDay('2026-11-05', 'End'), '2026-11-08');
  assert.equal(M.moveDay('2026-11-05', 'PageUp'), '2026-10-29');
  assert.equal(M.moveDay('2026-11-05', 'PageDown'), '2026-11-12');
  assert.equal(M.moveDay('2026-11-08', 'ArrowRight'), '2026-11-09', 'past Sunday is the next week');
  assert.equal(M.moveDay('2026-11-05', 'q'), null);
});

test('arrows move from the day button that has the focus, not from the date the page last stored', () => {
  const target = (date) => ({ closest: (sel) => (sel === '[data-day]' ? { dataset: { day: date } } : null) });
  assert.equal(M.focusedDate(target('2026-11-07'), '2026-11-05'), '2026-11-07');
  assert.equal(M.moveDay(M.focusedDate(target('2026-11-07'), '2026-11-05'), 'ArrowRight'), '2026-11-08');
  assert.equal(M.focusedDate({ closest: () => null }, '2026-11-05'), '2026-11-05', 'not on a day: the stored date');
  assert.equal(M.focusedDate(null, '2026-11-05'), '2026-11-05');
  assert.equal(M.focusedDate(target('not-a-date'), '2026-11-05'), '2026-11-05', 'a bad value is ignored');
});

test('the key map: arrows only on a day, T only with single keys on, nothing while typing or with a dialog open', () => {
  const base = { singleKeys: true, typing: false, dialogOpen: false, onDay: true };
  const key = (k, over = {}, mods = {}) => M.calendarKey({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }, { ...base, ...over });
  assert.deepEqual(key('ArrowRight'), { type: 'move', key: 'ArrowRight' });
  assert.deepEqual(key('PageDown'), { type: 'move', key: 'PageDown' });
  assert.deepEqual(key('t'), { type: 'today' });
  assert.equal(key('ArrowRight', { onDay: false }), null);
  assert.equal(key('t', { singleKeys: false }), null);
  assert.deepEqual(key('ArrowRight', { singleKeys: false }), { type: 'move', key: 'ArrowRight' }, 'arrows are not single-character shortcuts');
  assert.equal(key('ArrowRight', { typing: true }), null);
  assert.equal(key('t', { dialogOpen: true }), null);
  assert.equal(key('ArrowRight', {}, { ctrlKey: true }), null);
  assert.equal(key('t', {}, { metaKey: true }), null);
});

test('Enter on a day opens its main thing: a fix, a video, the Schedule sheet, or a plan; an empty day says so', () => {
  const w = week({ videos: [live('a', '03'), sched('b', '07')], ready: ready('r'), plan: [plan({ id: 'pc', date: '2026-11-08', content_id: 'pcv' })] });
  assert.deepEqual(M.dayAction(day(w, '2026-11-03')), { type: 'open', href: '#/videos/a' });
  assert.deepEqual(M.dayAction(day(w, '2026-11-07')), { type: 'open', href: '#/videos/b' });
  assert.deepEqual(M.dayAction(day(w, '2026-11-05')), { type: 'schedule', videoId: 'r' });
  assert.deepEqual(M.dayAction(day(w, '2026-11-08')), { type: 'open', href: '#/videos/pcv' });
  assert.deepEqual(M.dayAction(day(w, '2026-11-02')), { type: 'none' });
  const f = video('f', 'Fix', 'failed', [post('f', { state: 'failed', scheduled_at: SLOT_UTC('04') })]);
  const w2 = week({ videos: [f, live('a', '04')] });
  assert.deepEqual(M.dayAction(day(w2, '2026-11-04')), { type: 'open', href: '#/videos/f' }, 'a fix comes first');
});

test('a video id is encoded in the link', () => {
  const w = week({ videos: [live('a b/c', '03')] });
  assert.equal(M.dayAction(day(w, '2026-11-03')).href, '#/videos/a%20b%2Fc');
});

test('the week is frozen: nothing downstream can change it', () => {
  const w = week({ videos: [live('a', '03')] });
  assert.ok(Object.isFrozen(w) && Object.isFrozen(w.days) && Object.isFrozen(w.days[0]) && Object.isFrozen(w.days[1].items));
});

// ---------- strings ----------
test('every word of the page is in strings/en.js block `calendar`', () => {
  const T = STRINGS.calendar;
  for (const key of ['title', 'strip', 'loadFailed', 'retry', 'nav', 'summary', 'item', 'platforms', 'note', 'plan', 'keys', 'announce', 'toasts']) assert.ok(T[key], `calendar.${key}`);
  assert.equal(STRINGS.titles.calendar, 'Calendar');
});

// ---------- the data calls ----------
const appDataWith = (videos) => ({ load: async () => {}, store: { get: () => ({ snapshot: { videos } }) } });
const ask = (key, fetcher) => fetcher();

test('loadCalendar reads the plan for the shown week once, takes the videos from the shared snapshot, and the usual time and zone from the settings', async () => {
  const calls = [];
  const settings = { publishing: { timezone: 'Asia/Kolkata', postTimes: { youtube: '19:00' } } };
  const out = await api.loadCalendar({ appData: appDataWith([live('a', '03')]), ask, api: async (m, p) => { calls.push(`${m} ${p}`); return [plan()]; }, settings, weekStart: '2026-11-02' });
  assert.deepEqual(calls, ['GET /api/calendar?from=2026-11-02&to=2026-11-08']);
  assert.equal(out.videos.length, 1);
  assert.equal(out.plan.length, 1);
  assert.equal(out.tz, 'Asia/Kolkata');
  assert.equal(out.time, '19:00');
});

test('loadCalendar falls back to the usual time 6:30 PM and India time, and a failing plan never blanks the week', async () => {
  const out = await api.loadCalendar({ appData: appDataWith([]), ask, api: async () => { throw new Error('plan down'); }, settings: null, weekStart: '2026-11-02' });
  assert.equal(out.tz, 'Asia/Kolkata');
  assert.equal(out.time, '18:30');
  assert.deepEqual(out.plan, []);
  assert.equal(out.planFailed, true);
});

test('loadCalendar rejects when the videos cannot be read (no snapshot), and passes a route change (AbortError) on', async () => {
  const none = { load: async () => { throw new Error('down'); }, store: { get: () => ({ snapshot: null, error: 'down' }) } };
  await assert.rejects(() => api.loadCalendar({ appData: none, ask, api: async () => [], settings: null, weekStart: '2026-11-02' }), /down/);
  const abort = Object.assign(new Error('x'), { name: 'AbortError' });
  await assert.rejects(() => api.loadCalendar({ appData: appDataWith([]), ask, api: async () => { throw abort; }, settings: null, weekStart: '2026-11-02' }), (e) => e.name === 'AbortError');
});

test('the plan actions use the v1 endpoints: fill, re-plan (overwrite), make a video', async () => {
  const calls = [];
  const send = async (m, p, b) => { calls.push([m, p, b]); return { created: 4, start: '2026-11-05', end: '2026-12-04', item: { id: 'v9' } }; };
  await api.fillPlan(send, { overwrite: false });
  await api.fillPlan(send, { overwrite: true });
  const made = await api.makeFromSlot(send, 's 1');
  assert.deepEqual(calls, [['POST', '/api/calendar/generate', { days: 30, overwrite: false }], ['POST', '/api/calendar/generate', { days: 30, overwrite: true }], ['POST', '/api/calendar/s%201/produce', undefined]]);
  assert.equal(made.item.id, 'v9');
});

test('the Schedule sheet input is made from one video, its checks, the accounts, the settings and the posts', () => {
  const input = api.publishInput(ready('r'), { detail: { render: { duration_s: 95 }, urls: { fb: 'x', fbNeedsReview: true } }, accounts: [{ platform: 'youtube' }], settings: { publishing: {} }, posts: [] });
  assert.deepEqual(input.video, { id: 'r', title: 'Ready r', targetPlatforms: ['youtube', 'instagram'], plannedAt: null, durationS: 95, fbReady: true, fbNeedsReview: true });
  assert.deepEqual(input.accounts, [{ platform: 'youtube' }]);
  const bare = api.publishInput(ready('r'), {});
  assert.equal(bare.video.durationS, null);
  assert.equal(bare.video.fbReady, false);
});

// ---------- wave 4: a phone shows 3 days first ----------
test('a phone shows 3 days first: from today (never fewer than 3), or from Monday in another week; the rest are "later"', () => {
  const later = (w) => w.days.map((d) => d.later);
  const thu = week();
  assert.deepEqual(later(thu), [true, true, true, false, false, false, true]);
  assert.equal(thu.laterCount, 4);
  assert.deepEqual(later(week({ weekStart: '2026-11-09' })), [false, false, false, true, true, true, true], 'next week starts at Monday');
  const sun = M.buildWeek({ videos: [], now: Date.parse('2026-11-08T12:00:00.000Z'), tz: TZ, time: '18:30', weekStart: '2026-11-02' });
  assert.deepEqual(later(sun), [true, true, true, true, false, false, false], 'on Sunday it still shows 3 days (Fri, Sat, Sun)');
  const past = M.buildWeek({ videos: [], now: Date.parse('2026-11-20T12:00:00.000Z'), tz: TZ, time: '18:30', weekStart: '2026-11-02' });
  assert.deepEqual(later(past), [false, false, false, true, true, true, true]);
  assert.equal(past.laterCount, 4);
});

test('a plan item carries what the Edit and Pick topic sheets need', () => {
  const w = week({ plan: [plan({ id: 'pz', date: '2026-11-06', title: 'T1', hook: 'A hook', notes: 'A note', status: 'in_production', topic_id: 'tp' })] });
  const item = day(w, '2026-11-06').items.find((i) => i.kind === 'plan');
  assert.deepEqual({ slotId: item.slotId, title: item.title, hook: item.hook, notes: item.notes, date: item.date, status: item.status, topicId: item.topicId }, { slotId: 'pz', title: 'T1', hook: 'A hook', notes: 'A note', date: '2026-11-06', status: 'in_production', topicId: 'tp' });
  const bare = day(week({ plan: [plan({ id: 'pq', date: '2026-11-06' })] }), '2026-11-06').items.find((i) => i.kind === 'plan');
  assert.equal(bare.hook, '');
  assert.equal(bare.notes, '');
});

// ---------- wave 4: Pick topic and Edit slot ----------
test('the Edit sheet starts from the slot: a missing hook or note is empty text', () => {
  assert.deepEqual(S.slotForm({ title: 'T', hook: null, notes: undefined, date: '2026-11-06', status: 'planned' }), { title: 'T', hook: '', notes: '', date: '2026-11-06', status: 'planned' });
});

test('the Edit sheet checks title, date and status before anything is sent', () => {
  const ok = { title: 'A title', hook: '', notes: '', date: '2026-11-06', status: 'planned' };
  assert.deepEqual(S.slotProblems(ok), {});
  assert.deepEqual(S.slotProblems({ ...ok, title: '   ' }), { title: 'empty' });
  assert.deepEqual(S.slotProblems({ ...ok, date: '' }), { date: 'bad' });
  assert.deepEqual(S.slotProblems({ ...ok, date: '2026-02-30' }), { date: 'bad' }, 'a day that does not exist');
  assert.deepEqual(S.slotProblems({ ...ok, date: '6 Nov' }), { date: 'bad' });
  assert.deepEqual(S.slotProblems({ ...ok, status: 'done?' }), { status: 'bad' });
  assert.deepEqual(S.slotProblems({ ...ok, title: '', date: 'x' }), { title: 'empty', date: 'bad' });
  assert.deepEqual(S.STATUSES, ['planned', 'in_production', 'done', 'skipped']);
});

test('the Edit sheet sends the five fields v1 sent, trimmed', () => {
  assert.deepEqual(S.slotPatch({ title: '  T  ', hook: ' H ', notes: ' N\n', date: '2026-11-06', status: 'done' }), { title: 'T', hook: 'H', notes: 'N', date: '2026-11-06', status: 'done' });
});

test('topic choices keep the server order, name the pillar, and mark Hinglish titles', () => {
  const rows = [{ id: 't1', title: 'Gemini mein Gmail search: purana email', pillar: 'tutorial', score: 0.9 }, { id: 't2', title: 'ChatGPT can now read your screen', pillar: 'news', score: 0.5 }, { id: 't3', title: 'No pillar here', score: 0.1 }];
  assert.deepEqual(S.topicOptions(rows), [
    { value: 't1', label: 'Gemini mein Gmail search: purana email · tutorial', lang: 'hi-Latn' },
    { value: 't2', label: 'ChatGPT can now read your screen · news', lang: '' },
    { value: 't3', label: 'No pillar here', lang: '' },
  ]);
  assert.deepEqual(S.topicOptions([]), []);
  assert.deepEqual(S.topicOptions(null), []);
  assert.equal(S.topicOptions([{ id: 'x', title: 'a'.repeat(120), pillar: 'p' }])[0].label.length <= 90, true, 'long titles are cut');
});

test('Pick topic and Edit slot use the v1 endpoints; the topics are the candidates', async () => {
  const calls = [];
  const send = async (m, p, b) => { calls.push([m, p, b]); return [{ id: 't1' }]; };
  const topics = await api.loadTopics(send);
  await api.pickTopic(send, 's 1', 't1');
  await api.saveSlot(send, 's 1', { title: 'T', hook: '', notes: '', date: '2026-11-06', status: 'planned' });
  assert.equal(topics.length, 1);
  assert.deepEqual(calls, [['GET', '/api/topics?status=candidate', undefined], ['PUT', '/api/calendar/s%201', { topic_id: 't1' }], ['PUT', '/api/calendar/s%201', { title: 'T', hook: '', notes: '', date: '2026-11-06', status: 'planned' }]]);
});

const STATUSES_SHOWN = ['planned', 'in_production', 'done', 'skipped'];
test('the sheets have their words in strings/en.js block `calendar`', () => {
  const T = STRINGS.calendar;
  for (const key of ['pick', 'edit']) assert.ok(T.sheets[key], `calendar.sheets.${key}`);
  for (const key of ['pickTopic', 'changeTopic', 'edit', 'pickLabel', 'changeLabel', 'editLabel']) assert.ok(T.item[key], `calendar.item.${key}`);
  assert.ok(T.more.open.one && T.more.open.other && T.more.shut, 'calendar.more');
  for (const s of STATUSES_SHOWN) assert.ok(T.sheets.edit.statuses[s], `status ${s}`);
});
