// App v5 "What the app learned": posts made outside the app and bringing in numbers. Pure models and views, made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addProblem, outsideModel, typedValues } from '../public/v5/features/learned/outside.model.js';
import { outsideView } from '../public/v5/features/learned/outside.view.js';
import { asOfFor, dayValue, importBody, lookModel } from '../public/v5/features/learned/bring.model.js';
import { lookView } from '../public/v5/features/learned/bring.view.js';

const NOW = Date.parse('2026-05-20T12:00:00Z');
const link = (extra = {}) => ({
  id: 'trk1', platform: 'instagram', url: 'https://www.instagram.com/reel/AbC123/', title: 'A made-up post', publishedAt: '2026-05-10T06:00:00Z', videoFile: null,
  fields: [{ key: 'views', label: 'Views' }, { key: 'avgWatchSeconds', label: 'Average watch time (seconds)', metric: 'ig_reels_avg_watch_time', scale: 1000 }],
  latest: { views: { value: 1520, at: '2026-05-17T12:00:00Z' }, ig_reels_avg_watch_time: { value: 8200, at: '2026-05-19T12:00:00Z' }, odd_metric: { value: 1, at: '2026-05-19T12:00:00Z' } },
  unavailable: [], ...extra,
});

test('each number of an outside post is shown with its name and its age, watch time in seconds', () => {
  const m = outsideModel({ links: [link()], myVideos: [{ name: 'mine.mp4' }, { name: 'app-cnt1', source: 'app' }], sources: { youtubeKey: true, instagramConnected: false } }, { now: NOW });
  assert.deepEqual(m.links[0].numbers, [{ label: 'Views', value: '1,520', age: '3 days ago' }, { label: 'Average watch time (seconds)', value: '8.2', age: '1 day ago' }]);
  assert.deepEqual([m.files, m.sources], [['mine.mp4'], ['YouTube views and likes']]);
  const page = String(outsideView(m, '2026-05-20'));
  assert.match(page, /Views: 1,520, read 3 days ago/);
  assert.match(page, /1 post followed/);
  assert.match(page, /data-act="fetch"/);
  assert.match(page, /class="confirm learn-confirm"[^>]*hidden/, 'the question is closed until he asks to stop');
});

test('a post with no posted day says its numbers have no age; with nothing followed the form is open and nothing can be fetched', () => {
  const m = outsideModel({ links: [link({ publishedAt: null, latest: {} })] }, { now: NOW });
  assert.match(String(outsideView(m, '2026-05-20')), /its numbers have no age/);
  const empty = String(outsideView(outsideModel({ links: [] }, { now: NOW }), '2026-05-20'));
  assert.match(empty, /No outside post is followed yet/);
  assert.match(empty, /data-form="follow"/);
  assert.doesNotMatch(empty, /data-act="fetch"/);
});

test('the add form asks for the link and the day; only typed numbers are sent', () => {
  assert.match(addProblem({ url: ' ', day: '2026-05-01' }), /Paste the link/);
  assert.match(addProblem({ url: 'https://x', day: '' }), /Without it a number has no age/);
  assert.equal(addProblem({ url: 'https://x', day: '2026-05-01' }), '');
  assert.deepEqual(typedValues([['views', '120'], ['likes', ''], ['reach', ' 0 ']]), { views: 120, reach: 0 });
});

test('the look and the add use the same time, so the same file read again finds its numbers already there', () => {
  const fileTime = NOW - 86_400_000;
  const input = { csv: 'a', platform: '', day: dayValue(fileTime), fileTime };
  const look = importBody(input, { dryRun: true, now: NOW });
  assert.deepEqual(look, { csv: 'a', platform: null, asOf: new Date(fileTime).toISOString(), dryRun: true });
  assert.equal(importBody(input, { now: NOW + 3_600_000 }).asOf, look.asOf);
  assert.equal(importBody(input, { now: NOW }).dryRun, undefined);
  assert.equal(asOfFor('2026-05-01', fileTime, NOW), new Date('2026-05-01T23:59:00').toISOString());
  assert.equal(asOfFor(dayValue(NOW), NOW - 5 * 86_400_000, NOW), new Date(NOW).toISOString(), 'never later than now');
});

test('the look says what would be added, what is there already and what is left out, and offers the add only when there is something', () => {
  const result = { platform: 'youtube', observations: 4, alreadyThere: 2, skippedRows: 3, beforePost: 1, ignoredColumns: ['Impressions'], found: [{ title: 'Tokens', add: 4, already: 2 }] };
  const m = lookModel(result, { asOf: '2026-05-18T12:00:00' });
  assert.deepEqual(m.lines, [
    'New numbers: 4. Posts they belong to: 1.', 'They are counted as YouTube numbers of 18 May 2026.', 'Already in the app, so left out: 2.',
    'Rows left out because they are not posts made by this app (a totals row counts too): 2.', 'Rows left out because the day is before the post went up: 1. Check the day.',
    'Columns the app does not use: Impressions.',
  ]);
  assert.match(String(lookView(m)), /data-act="bring-add">Add these 4 numbers</);
  const nothing = String(lookView(lookModel({ ...result, observations: 0, found: [] }, { asOf: '2026-05-18T12:00:00' })));
  assert.doesNotMatch(nothing, /data-act="bring-add"/);
  assert.match(nothing, /Nothing new to add/);
});
