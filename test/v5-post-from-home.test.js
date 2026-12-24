// App v5 Post: a free day pressed on Home comes along in the address (?day=): Post opens on "Pick a time" with that day and his usual time, and says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { homeDayNote, pickedFromHome } from '../public/v5/features/post/from-home.model.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { headView, whenView } from '../public/v5/features/post/post.view.js';
import { mainAction } from '../public/v5/features/post/post.model.js';

const TZ = 'Asia/Kolkata';
const now = Date.parse('2026-12-23T10:00:00Z');

test('the pressed day comes with his usual time; anything that is not a real day is left out', () => {
  assert.deepEqual({ ...pickedFromHome('2026-12-25', '18:30') }, { date: '2026-12-25', time: '18:30' });
  for (const bad of [undefined, '', 'friday', '2026-02-31', '2026-13-01', '25-12-2026', '2026-12-25x']) assert.equal(pickedFromHome(bad, '18:30'), null, String(bad));
});

test('the usual time is the one in the settings, else the app default', () => {
  const data = (publishing) => fromDetail({ detail: { item: { id: 'a' } }, settings: { publishing: { timezone: TZ, ...publishing } }, now });
  assert.equal(data({ postTimes: { youtube: '17:15' } }).usualTime, '17:15');
  assert.equal(data({}).usualTime, '18:30');
});

test('it is a time he can send at once: the button names the day', () => {
  const rows = [{ key: 'youtube', on: true, canPost: true }];
  const a = mainAction({ rows, choice: 'pick', picked: pickedFromHome('2026-12-25', '18:30'), tz: TZ, now, approvalId: 'ap' });
  assert.equal(a.label, 'Schedule YouTube · Fri 6:30 pm');
  assert.deepEqual([a.disabled, a.body.date, a.body.time], [false, '2026-12-25', '18:30']);
  assert.match(String(whenView({ choice: 'pick', picked: pickedFromHome('2026-12-25', '18:30') })), /id="pick-date" type="date" value="2026-12-25"[\s\S]*id="pick-time" type="time" value="18:30"/);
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
  assert.match(src, /st\.data \? null : pickedFromHome\(route\.params\?\.day, data\.usualTime\)/);
});
