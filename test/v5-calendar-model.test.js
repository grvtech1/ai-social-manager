// App v5 Calendar: the week model. The videos on the days are the Home week model's own (same words, same free-day rule); the plan is laid over them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { buildStrip } from '../public/v5/features/home/week.model.js';
import { home } from '../public/v5/strings/en.home.js';
import { addDays, addressOf, buildWeek, dayName, isDay, longDay, moveDay, rangeLine, todayIn, viewOfAddress, pageStartOf, takenDays } from '../public/v5/features/calendar/calendar.model.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z'); // Wednesday 23 December, 3:30 pm in India
const item = (id, state = 'scheduled') => ({ id, title: `Clip ${id}`, state, updated_at: '2026-12-20', current_version_id: `ver_${id}`, coverUrl: `/files/${id}.png` });
const post = (id, platform, state, at) => ({ id: `p_${id}_${platform}`, content_id: id, platform, state, version_id: `ver_${id}`, [state === 'published' ? 'published_at' : 'scheduled_at']: at });
const slot = (id, date, over = {}) => ({ id, date, slot_index: 0, title: `Plan ${id}`, hook: null, notes: null, topic_id: `t_${id}`, content_id: null, status: 'planned', ...over });
const week = (over = {}) => buildWeek({ videos: [], plans: [], now, tz: TZ, time: '18:30', start: '2026-12-21', ...over });

test('dates: real days only; the week starts on Monday; ranges read like people write them', () => {
  assert.ok(isDay('2026-12-25'));
  for (const bad of ['', undefined, '2026-02-31', '2026-13-01', '25-12-2026', '2026-12-25x']) assert.equal(isDay(bad), false, String(bad));
  // Polish round (27 Dec): the pages of seven days are counted from today, so no page of this week shows days that are over.
  assert.equal(pageStartOf('2026-12-23', '2026-12-23'), '2026-12-23');
  assert.equal(pageStartOf('2026-12-29', '2026-12-23'), '2026-12-23');
  assert.equal(pageStartOf('2026-12-30', '2026-12-23'), '2026-12-30');
  assert.equal(pageStartOf('2026-12-22', '2026-12-23'), '2026-12-16');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(rangeLine('2026-12-21'), '21 – 27 Dec');
  assert.equal(rangeLine('2026-12-28'), '28 Dec – 3 Jan');
  assert.equal(longDay('2026-12-25'), 'Friday, 25 December');
  assert.equal(todayIn(Date.parse('2026-12-23T20:00:00Z'), TZ), '2026-12-24', 'the day of the time zone, not of UTC');
});

test('the address: a bad week or day falls back to this week; a day outside the week is dropped; this week has the plain address', () => {
  const today = '2026-12-23';
  assert.deepEqual({ ...viewOfAddress({}, today) }, { start: '2026-12-23', day: '' });
  assert.deepEqual({ ...viewOfAddress({ week: '2026-12-31' }, today) }, { start: '2026-12-30', day: '' }, 'any day of a page names that page');
  assert.deepEqual({ ...viewOfAddress({ week: 'next', day: '2026-02-31' }, today) }, { start: '2026-12-23', day: '' });
  assert.deepEqual({ ...viewOfAddress({ day: '2027-01-07' }, today) }, { start: '2027-01-06', day: '2027-01-07' }, 'a day alone opens its own page');
  assert.deepEqual({ ...viewOfAddress({ week: '2026-12-23', day: '2027-01-07' }, today) }, { start: '2026-12-23', day: '' });
  assert.equal(addressOf({ start: '2026-12-23', day: '' }, today), '#/calendar');
  assert.equal(addressOf({ start: '2026-12-30', day: '2026-12-31' }, today), '#/calendar?week=2026-12-30&day=2026-12-31');
  assert.equal(addressOf({ start: '2026-12-23', day: '2026-12-24' }, today), '#/calendar?day=2026-12-24');
});

test('this week is seven days from today, earlier and later move by seven, and days that are over are marked', () => {
  const w = week({ start: '2026-12-23' });
  assert.deepEqual(w.days.map((d) => `${d.weekday} ${d.day}`), ['Wed 23', 'Thu 24', 'Fri 25', 'Sat 26', 'Sun 27', 'Mon 28', 'Tue 29']);
  assert.deepEqual(w.days.map((d) => d.isToday), [true, false, false, false, false, false, false]);
  assert.equal(w.isThisWeek, true);
  assert.equal(w.range, '23 – 29 Dec');
  assert.equal(w.days.some((d) => d.gone), false);
  assert.equal(takenDays(w), 0);
  const before = week({ start: '2026-12-16' });
  assert.equal(before.isThisWeek, false);
  assert.equal(before.days.every((d) => d.gone && !d.free), true, 'a day that is over offers nothing');
  const next = week({ start: '2026-12-30' });
  assert.deepEqual(next.days.slice(0, 3).map((d) => d.date), ['2026-12-30', '2026-12-31', '2027-01-01'], 'over the end of the year');
});

test('a day is posted, planned, free or has no post: the same words and rule as the Home strip', () => {
  const videos = buildVideos({ items: [item('a'), item('b', 'published')], posts: [post('a', 'youtube', 'scheduled', '2026-12-25T13:00:00Z'), post('b', 'youtube', 'published', '2026-12-22T04:00:00Z')] });
  const w = week({ videos });
  const strip = buildStrip({ videos, now, tz: TZ, time: '18:30' }); // Wed 23 .. Tue 29
  assert.equal(w.days[1].entries[0].kind, 'posted');
  assert.equal(w.days[4].entries[0].kind, 'planned');
  assert.equal(w.days[4].entries[0].time, '6:30 pm');
  assert.equal(w.days[0].free, null, 'a day that has passed is not free');
  assert.equal(w.days[1].free, null);
  assert.deepEqual(w.days[3].free, { time: '6:30 pm' });
  assert.equal(w.days[4].free, null, 'a taken day is not free');
  // Wed 23 .. Sun 27 of the calendar are days 0..4 of Home's strip: nothing is worked out twice.
  assert.deepEqual(w.days.slice(2).map((d) => [d.date, d.entries.map((e) => e.id), d.free]), strip.slice(0, 5).map((d) => [d.date, d.entries.map((e) => e.id), d.free]));
});

test('today is free until his usual time, then it has no post', () => {
  assert.deepEqual(week().days[2].free, { time: '6:30 pm' });
  const late = Date.parse('2026-12-23T14:00:00Z'); // 7:30 pm in India
  assert.equal(week({ now: late }).days[2].free, null);
});

test('plan slots sit on their day, open ones first; a slot whose video is on a day of the week is left out; closed slots stay in the day', () => {
  const videos = buildVideos({ items: [item('a')], posts: [post('a', 'youtube', 'scheduled', '2026-12-25T13:00:00Z')] });
  const w = week({
    videos,
    plans: [slot('s1', '2026-12-24'), slot('s2', '2026-12-24', { slot_index: 1, status: 'skipped' }), slot('s0', '2026-12-24', { slot_index: 2, status: 'in_production' }), slot('s3', '2026-12-25', { content_id: 'a', status: 'in_production' })],
  });
  assert.deepEqual(w.days[3].plans.map((p) => [p.id, p.open]), [['s1', true], ['s0', true], ['s2', false]]);
  assert.equal(w.days[4].plans.length, 0, 'its video is already shown on the day');
});

test('each plan has ONE next action: choose a topic, make it, open its video, or edit when it is closed', () => {
  const kind = (over) => week({ plans: [slot('s', '2026-12-24', over)] }).days[3].plans[0].next.kind;
  assert.equal(kind({ topic_id: null }), 'topic');
  assert.equal(kind({}), 'make');
  assert.equal(kind({ status: 'skipped' }), 'edit');
  assert.equal(kind({ status: 'done' }), 'edit');
  assert.equal(kind({ content_id: 'gone', status: 'in_production' }), 'wait', 'a video the app is making, or cannot find: see Videos');
  assert.equal(week({ plans: [slot('s', '2026-12-24', { content_id: 'gone', status: 'in_production' })] }).days[3].plans[0].next.href, '#/videos');
});

test('a free day offers the ready video; a day with a video or a passed day offers nothing', () => {
  const videos = buildVideos({ items: [item('a')], posts: [post('a', 'youtube', 'scheduled', '2026-12-25T13:00:00Z')] });
  const w = week({ videos, readyId: 'r1' });
  assert.deepEqual(w.days.map((d) => d.scheduleId), ['', '', 'r1', 'r1', '', 'r1', 'r1']);
  assert.equal(week({ readyId: '' }).days[3].scheduleId, '');
});

test('what a screen reader hears on a day: the day, the videos with their status, the plans, or that it is free', () => {
  const videos = buildVideos({ items: [item('a')], posts: [post('a', 'youtube', 'scheduled', '2026-12-25T13:00:00Z')] });
  const w = week({ videos, plans: [slot('s1', '2026-12-25', { title: 'Agents explained' }), slot('s2', '2026-12-25', { slot_index: 1, status: 'done', title: 'Closed one' })] });
  assert.equal(w.days[4].name, 'Friday, 25 December. Clip a, planned at 6:30 pm. In the plan, not started: Agents explained.');
  assert.equal(w.days[3].name, 'Thursday, 24 December. Free at 6:30 pm.');
  assert.equal(w.days[2].name.startsWith('Wednesday, 23 December, today.'), true);
  assert.equal(w.days[0].name, `Monday, 21 December. ${home.week.past}.`);
  assert.equal(dayName(w.days[4]), w.days[4].name);
});

test('keys: arrows move a day, Page Up and Page Down a week, Home and End the ends of the week', () => {
  assert.equal(moveDay('2026-12-23', 'ArrowRight'), '2026-12-24');
  assert.equal(moveDay('2026-12-23', 'ArrowDown'), '2026-12-24');
  assert.equal(moveDay('2026-12-23', 'ArrowLeft'), '2026-12-22');
  assert.equal(moveDay('2026-12-27', 'ArrowRight'), '2026-12-28', 'over the end of the week');
  assert.equal(moveDay('2026-12-23', 'PageDown'), '2026-12-30');
  assert.equal(moveDay('2026-12-23', 'PageUp'), '2026-12-16');
  assert.equal(moveDay('2026-12-25', 'Home', '2026-12-23'), '2026-12-23');
  assert.equal(moveDay('2026-12-25', 'End', '2026-12-23'), '2026-12-29');
  assert.equal(moveDay('2026-12-23', 'x'), null);
});

test('the model never changes what it is given', () => {
  const plans = Object.freeze([Object.freeze(slot('s1', '2026-12-24'))]);
  const videos = Object.freeze([]);
  const w = week({ plans, videos });
  assert.ok(Object.isFrozen(w) && Object.isFrozen(w.days) && Object.isFrozen(w.days[0]) && Object.isFrozen(w.days[3].plans[0]));
});

test('Schedule a video is offered only where Post can take the day: today to 89 days ahead, never a day that has passed', () => {
  const w = week({ readyId: 'r1', start: '2026-12-21' });
  assert.deepEqual(w.days.map((d) => d.scheduleId), ['', '', 'r1', 'r1', 'r1', 'r1', 'r1']);
  const edge = week({ readyId: 'r1', start: '2027-03-22' }); // 2026-12-23 + 89 days is 2027-03-22: the last day Post takes
  assert.deepEqual(edge.days.map((d) => [d.scheduleId, d.tooFar]), [['r1', false], ...Array.from({ length: 6 }, () => ['', true])]);
  assert.deepEqual(week({ readyId: 'r1', start: '2027-03-15' }).days.map((d) => d.scheduleId), Array(7).fill('r1'));
  const beyond = week({ readyId: 'r1', start: '2027-03-29' });
  assert.ok(beyond.days.every((d) => d.scheduleId === '' && d.tooFar === true));
});

test('with no usual time known, a day that has passed is still not free and offers nothing', () => {
  const w = week({ time: '', readyId: 'r1' });
  assert.equal(w.days[0].free, null);
  assert.equal(w.days[0].scheduleId, '');
  assert.deepEqual(w.days[3].free, { time: '' });
});
