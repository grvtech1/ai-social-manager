// App v5 Home: the week strip. Today and the next 6 days on the wall clock of the settings time zone: what went out or goes out, or a free day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { buildStrip, dayLine } from '../public/v5/features/home/week.model.js';
import { timeText } from '../public/v5/core/clock.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z'); // Wednesday, 3:30 pm in India
const item = (id, state = 'scheduled') => ({ id, title: `Clip ${id}`, state, updated_at: '2026-12-20', current_version_id: `ver_${id}`, coverUrl: `/files/${id}.png` });
const post = (id, platform, state, at, over = {}) => ({ id: `p_${id}_${platform}`, content_id: id, platform, state, version_id: `ver_${id}`, [state === 'published' ? 'published_at' : 'scheduled_at']: at, ...over });
const strip = (items, posts, over = {}) => buildStrip({ videos: buildVideos({ items, posts }), now, tz: TZ, time: '18:30', ...over });

test('seven days from today, in the settings time zone', () => {
  const days = strip([], []);
  assert.deepEqual(days.map((d) => `${d.weekday} ${d.day}`), ['Wed 23', 'Thu 24', 'Fri 25', 'Sat 26', 'Sun 27', 'Mon 28', 'Tue 29']);
  assert.deepEqual(days.map((d) => d.isToday), [true, false, false, false, false, false, false]);
  const late = Date.parse('2026-12-23T20:00:00Z'); // already the 24th in India, still the 23rd in New York
  assert.equal(strip([], [], { now: late })[0].date, '2026-12-24');
  assert.equal(strip([], [], { now: late, tz: 'America/New_York' })[0].date, '2026-12-23');
  assert.equal(strip([], [], { now: Date.parse('2026-12-30T10:00:00Z') })[2].date, '2027-01-01', 'over the end of the year');
});

test('a scheduled video sits on its own day once, with its first time; a platform that goes later says its own time', () => {
  const days = strip([item('a')], [
    post('a', 'youtube', 'scheduled', '2026-12-23T13:30:00Z'), post('a', 'instagram', 'scheduled', '2026-12-23T13:00:00Z'), post('a', 'facebook', 'scheduled', '2026-12-23T13:00:00Z'),
  ]);
  assert.equal(days[0].entries.length, 1);
  const [e] = days[0].entries;
  assert.deepEqual([e.id, e.title, e.kind, e.time, e.coverUrl], ['a', 'Clip a', 'planned', '6:30 pm', '/files/a.png']);
  assert.deepEqual(e.platforms.map((p) => ({ ...p })), [{ key: 'instagram', time: '' }, { key: 'youtube', time: '7:00 pm' }, { key: 'facebook', time: '' }]);
  assert.equal(days[0].free, null, 'a taken day is not free');
});

test('the day is the day in the time zone, not in UTC', () => {
  const days = strip([item('a')], [post('a', 'instagram', 'scheduled', '2026-12-24T20:00:00Z')]); // 1:30 am on the 25th in India
  assert.deepEqual(days.map((d) => d.entries.length), [0, 0, 1, 0, 0, 0, 0]);
});

test('a video that went out today is posted; one half out is still planned; one the app cannot tell about says check', () => {
  const kind = (posts) => strip([item('a')], posts)[0].entries[0].kind;
  assert.equal(kind([post('a', 'instagram', 'published', '2026-12-23T04:00:00Z')]), 'posted');
  assert.equal(kind([post('a', 'instagram', 'published', '2026-12-23T04:00:00Z'), post('a', 'youtube', 'scheduled', '2026-12-23T13:00:00Z')]), 'planned');
  assert.equal(kind([post('a', 'instagram', 'uploading', '2026-12-23T04:00:00Z')]), 'going');
  assert.equal(kind([post('a', 'instagram', 'needs_reconciliation', '2026-12-23T04:00:00Z', { needsManualCheck: true })]), 'check');
});

test('an upload that is still checked, or is on the platform but not public, takes its day: the day is not offered again', () => {
  const only = (state, at, over) => strip([item('a')], [post('a', 'youtube', state, at, over)]);
  const today = '2026-12-23T04:00:00Z';
  const ahead = '2026-12-25T13:00:00Z';
  const kind = (days, i) => [days[i].entries[0]?.kind, days[i].free];
  assert.deepEqual(kind(only('needs_reconciliation', today), 0), ['checking', null]);
  assert.deepEqual(kind(only('needs_reconciliation', ahead), 2), ['checking', null]);
  assert.deepEqual(kind(only('uploading', ahead), 2), ['planned', null], 'sent early for a later day');
  assert.deepEqual(kind(only('uploading', today), 0), ['going', null]);
  assert.deepEqual(kind(only('processing_remote', today), 0), ['going', null], 'its time has passed: not "planned"');
  assert.deepEqual(kind(only('scheduled_remote', today), 0), ['checking', null]);
  assert.deepEqual(kind(only('scheduled_remote', ahead), 2), ['planned', null]);
  for (const state of ['uploaded_private', 'uploaded_unlisted']) {
    assert.deepEqual(kind(only(state, today), 0), ['hidden', null], state);
    assert.deepEqual(kind(only(state, null, { updated_at: today }), 0), ['hidden', null], `${state} sent without a planned time`);
  }
});

test('a failed or missed post does not fill its day; a post without a readable time is on no day', () => {
  for (const [state, at] of [['failed', '2026-12-24T13:00:00Z'], ['missed', '2026-12-24T13:00:00Z'], ['scheduled', null], ['scheduled', 'soon']]) {
    const days = strip([item('a')], [post('a', 'instagram', state, at)]);
    assert.equal(days.flatMap((d) => d.entries).length, 0, `${state} ${at}`);
  }
});

test('two videos on one day come in the order of their times', () => {
  const days = strip([item('late'), item('early')], [post('late', 'instagram', 'scheduled', '2026-12-24T13:00:00Z'), post('early', 'instagram', 'scheduled', '2026-12-24T04:00:00Z')]);
  assert.deepEqual(days[1].entries.map((e) => e.id), ['early', 'late']);
});

test('a free day shows the usual time; today is not free once that time has passed; without the settings there is no made-up time', () => {
  assert.deepEqual(strip([], []).map((d) => d.free?.time), Array(7).fill('6:30 pm'));
  const evening = strip([], [], { now: Date.parse('2026-12-23T14:00:00Z') });
  assert.equal(evening[0].free, null);
  assert.equal(evening[1].free.time, '6:30 pm');
  assert.deepEqual(strip([], [], { time: '' }).map((d) => d.free?.time), Array(7).fill(''));
});

test('times and the date line read like people write them', () => {
  assert.deepEqual(['00:05', '09:00', '12:00', '18:30'].map(timeText), ['12:05 am', '9:00 am', '12:00 pm', '6:30 pm']);
  assert.equal(timeText('later'), '');
  assert.equal(dayLine(now, TZ), 'Wednesday, 23 December');
});
