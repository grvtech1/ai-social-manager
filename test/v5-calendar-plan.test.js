// App v5 Calendar: "Fill empty days" and "Plan again" show exactly which days would change, and never a day that has a script, a video or a post.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { PLAN_DAYS, notStarted, previewChange } from '../public/v5/features/calendar/plan.model.js';
import { perDayOf } from '../public/v5/features/calendar/calendar.api.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z');
const START = '2026-12-24'; // tomorrow
const slot = (id, date, over = {}) => ({ id, date, slot_index: 0, title: `Plan ${id}`, topic_id: `t_${id}`, content_id: null, status: 'planned', ...over });
const item = (id) => ({ id, title: `Clip ${id}`, state: 'scheduled', updated_at: '2026-12-20', current_version_id: `ver_${id}`, coverUrl: '/x.png' });
const post = (id, at) => ({ id: `p_${id}`, content_id: id, platform: 'youtube', state: 'scheduled', version_id: `ver_${id}`, scheduled_at: at });
const preview = (over = {}) => previewChange({ mode: 'fill', start: START, slots: [], videos: [], now, tz: TZ, time: '18:30', perDay: 1, ...over });
const dates = (p) => p.days.map((d) => d.date);

test('Fill: with nothing planned, all 30 days from tomorrow are new plans', () => {
  const p = preview();
  assert.equal(p.count, PLAN_DAYS);
  assert.equal(p.start, '2026-12-24');
  assert.equal(p.end, '2027-01-22');
  assert.deepEqual(p.skipDates, []);
  assert.ok(p.days.every((d) => d.adds === 1 && d.replaces.length === 0));
});

test('Fill: a day that has a plan stays as it is, whatever the plan says', () => {
  const p = preview({ slots: [slot('a', '2026-12-25'), slot('b', '2026-12-26', { status: 'skipped' })] });
  assert.equal(p.count, 28);
  assert.equal(dates(p).includes('2026-12-25') || dates(p).includes('2026-12-26'), false);
});

test('Fill: a day with a post is never touched, and the server is told to leave it alone', () => {
  const videos = buildVideos({ items: [item('v')], posts: [post('v', '2026-12-26T13:00:00Z')] });
  const p = preview({ videos });
  assert.deepEqual([...p.skipDates], ['2026-12-26']);
  assert.equal(dates(p).includes('2026-12-26'), false);
  assert.equal(p.count, 29);
});

test('a day with a slot that has a video (a script) is never touched, in either mode', () => {
  const slots = [slot('a', '2026-12-25', { content_id: 'c1', status: 'in_production' }), slot('b', '2026-12-27', { status: 'done' }), slot('c', '2026-12-28', { status: 'in_production' })];
  for (const mode of ['fill', 'again']) {
    const p = preview({ mode, slots });
    assert.deepEqual([...p.skipDates], ['2026-12-25', '2026-12-27', '2026-12-28'], mode);
    assert.equal(dates(p).some((d) => p.skipDates.includes(d)), false, mode);
  }
});

test('Plan again: unstarted plans are replaced and named; Fill leaves them alone', () => {
  const slots = [slot('a', '2026-12-25', { title: 'Old idea' }), slot('b', '2026-12-26', { status: 'skipped' })];
  const again = preview({ mode: 'again', slots });
  const day = again.days.find((d) => d.date === '2026-12-25');
  assert.deepEqual([day.adds, [...day.replaces]], [1, ['Old idea']]);
  assert.equal(dates(again).includes('2026-12-26'), false, 'a skipped plan is not unstarted: its day is left alone');
  assert.equal(again.count, 29);
  assert.equal(dates(preview({ mode: 'fill', slots })).includes('2026-12-25'), false);
});

test('Plan again: a plan with a video made from it is not unstarted', () => {
  assert.equal(notStarted(slot('a', '2026-12-25')), true);
  assert.equal(notStarted(slot('a', '2026-12-25', { content_id: 'c1' })), false);
  assert.equal(notStarted(slot('a', '2026-12-25', { status: 'in_production' })), false);
});

test('two plans a day: a day with one plan gets the second; a full day does not change', () => {
  const slots = [slot('a', '2026-12-25'), slot('b', '2026-12-26'), slot('c', '2026-12-26', { slot_index: 1 })];
  const p = preview({ slots, perDay: 2 });
  assert.equal(p.days.find((d) => d.date === '2026-12-25').adds, 1);
  assert.equal(p.days.find((d) => d.date === '2026-12-24').adds, 2);
  assert.equal(dates(p).includes('2026-12-26'), false);
  const again = preview({ mode: 'again', slots, perDay: 2 });
  assert.equal(again.days.find((d) => d.date === '2026-12-26').adds, 2, 'both unstarted plans are replaced');
});

test('when every day is taken there is nothing to change', () => {
  const slots = Array.from({ length: PLAN_DAYS }, (_, i) => slot(`s${i}`, new Date(Date.UTC(2026, 11, 24 + i)).toISOString().slice(0, 10)));
  assert.equal(preview({ slots }).count, 0);
  assert.equal(preview({ mode: 'again', slots }).count, PLAN_DAYS, 'Plan again would replace them all');
});

test('perDayOf: at least one plan a day, whatever the settings say', () => {
  assert.equal(perDayOf({ production: { ideasPerDay: 2 } }), 2);
  for (const bad of [undefined, {}, { production: {} }, { production: { ideasPerDay: 0 } }, { production: { ideasPerDay: 'x' } }]) assert.equal(perDayOf(bad), 1);
});

test('Fill: a day that already has a plan is not "empty", whichever place the plan has in the day; it is left alone, and it is not counted as busy', () => {
  const p = preview({ slots: [slot('a', '2026-12-25', { slot_index: 1 })] }); // only plan of the day sits at index 1, e.g. after a move
  assert.equal(dates(p).includes('2026-12-25'), false);
  assert.ok(p.skipDates.includes('2026-12-25'), 'the server is told to leave it alone, so the list and the planner agree');
  assert.equal(p.untouched, 0, 'it is not a day with a script, a video or a post');
  const busy = preview({ slots: [slot('a', '2026-12-25', { content_id: 'c', status: 'in_production' })] });
  assert.equal(busy.untouched, 1);
});
