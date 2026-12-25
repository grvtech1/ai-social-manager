// App v5 Post: a free day pressed on Home comes along in the address (?day=): Post opens on "Pick a time" with that day and his usual time, and says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { homeDayNote, pickedFromHome } from '../public/v5/features/post/from-home.model.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { goLine } from '../public/v5/features/post/plan.model.js';
import { headView, whenView } from '../public/v5/features/post/post.view.js';
import { mainAction } from '../public/v5/features/post/post.model.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z');

const at = { tz: TZ, now };

test('the pressed day comes with his usual time; anything that is not a real day is left out', () => {
  assert.deepEqual({ ...pickedFromHome('2026-12-25', '18:30', at) }, { date: '2026-12-25', time: '18:30' });
  for (const bad of [undefined, '', 'friday', '2026-02-31', '2026-13-01', '25-12-2026', '2026-12-25x']) assert.equal(pickedFromHome(bad, '18:30', at), null, String(bad));
});

test('only a day of the week on Home is taken: today and the six days after it, in the publishing time zone', () => {
  const date = (day, when = now) => pickedFromHome(day, '18:30', { tz: TZ, now: when })?.date ?? null;
  assert.deepEqual(['2026-12-22', '2026-12-23', '2026-12-29', '2026-12-30', '2027-12-24'].map((d) => date(d)), [null, '2026-12-23', '2026-12-29', null, null]);
  const pastMidnight = Date.parse('2026-12-23T19:00:00Z'); // 00:30 on the 24th in India
  assert.deepEqual([date('2026-12-23', pastMidnight), date('2026-12-30', pastMidnight)], [null, '2026-12-30']);
});

test('today after his usual time cannot be scheduled', () => {
  const rows = [{ key: 'youtube', on: true, canPost: true }];
  const later = Date.parse('2026-12-23T14:00:00Z'); // 19:30 in India
  const a = mainAction({ rows, choice: 'pick', picked: pickedFromHome('2026-12-23', '18:30', { tz: TZ, now: later }), tz: TZ, now: later, approvalId: 'ap' });
  assert.equal(a.disabled, true);
});

test('the usual time is the one in the settings, else the app default', () => {
  const data = (publishing) => fromDetail({ detail: { item: { id: 'a' } }, settings: { publishing: { timezone: TZ, ...publishing } }, now });
  assert.equal(data({ postTimes: { youtube: '17:15' } }).usualTime, '17:15');
  assert.equal(data({}).usualTime, '18:30');
});

test('it is a time he can send at once: the sentence beside the button names the day', () => {
  const rows = [{ key: 'youtube', on: true, canPost: true }];
  const a = mainAction({ rows, choice: 'pick', picked: pickedFromHome('2026-12-25', '18:30', at), tz: TZ, now, approvalId: 'ap' });
  assert.equal(goLine({ rows, choice: 'pick', picked: pickedFromHome('2026-12-25', '18:30', at), tz: TZ, now }), 'Goes to YouTube on Fri, 6:30 pm.');
  assert.deepEqual([a.disabled, a.body.date, a.body.time], [false, '2026-12-25', '18:30']);
  assert.match(String(whenView({ choice: 'pick', picked: pickedFromHome('2026-12-25', '18:30', at) })), /id="pick-date" type="date" value="2026-12-25"[\s\S]*id="pick-time" type="time" value="18:30"/);
});

test('the note says which day, and goes when he takes another day or another choice', () => {
  const on = { day: '2026-12-25', choice: 'pick', picked: { date: '2026-12-25', time: '18:30' } };
  assert.match(homeDayNote(on), /Friday, 25 December/);
  assert.match(homeDayNote({ ...on, picked: { date: '2026-12-25', time: '09:00' } }), /Friday, 25 December/);
  assert.equal(homeDayNote({ ...on, choice: 'now' }), '');
  assert.equal(homeDayNote({ ...on, picked: { date: '2026-12-26', time: '18:30' } }), '');
  assert.equal(homeDayNote({ ...on, day: '' }), '');
  const action = { label: 'Go', disabled: false, reason: '', mode: 'scheduled' };
  assert.match(String(headView({ line: 'Ready.', action, note: 'From <Home>' })), /class="from-home">From &lt;Home&gt;</);
  assert.doesNotMatch(String(headView({ line: 'Ready.', action })), /from-home/);
});

test('the Post screen reads the day from its address on the first load only (a reload of the data keeps what he picked)', () => {
  const src = fs.readFileSync(new URL('../public/v5/features/post/post.route.js', import.meta.url), 'utf8');
  assert.match(src, /st\.data \? null : pickedFromHome\(route\.params\?\.day, data\.usualTime, \{ tz: data\.tz, now: Date\.now\(\), from: route\.params\?\.from \}\)/);
});

test('a day pressed on the Calendar may be any day of the next three months, and says so', () => {
  const far = '2027-02-10'; // 49 days ahead
  assert.equal(pickedFromHome(far, '18:30', at), null, 'Home offers the week only');
  assert.deepEqual({ ...pickedFromHome(far, '18:30', { ...at, from: 'calendar' }) }, { date: far, time: '18:30' });
  assert.equal(pickedFromHome('2027-06-01', '18:30', { ...at, from: 'calendar' }), null, 'not further than three months');
  assert.equal(pickedFromHome('2026-12-22', '18:30', { ...at, from: 'calendar' }), null, 'never a day that has passed');
  const picked = { date: far, time: '18:30' };
  assert.match(homeDayNote({ day: far, choice: 'pick', picked, from: 'calendar' }), /Calendar/);
  assert.match(homeDayNote({ day: far, choice: 'pick', picked }), /Home/);
});
