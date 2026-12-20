import test from 'node:test';
import assert from 'node:assert/strict';
import { groupsOf, outcomeRow, postsPerWeek, weekOf, asVideos } from '../public/v5/features/results/results.model.js';
import { loadResults } from '../public/v5/features/results/results.api.js';
import { buildStats } from '../public/v2/features/stats/stats.model.js';

const now = Date.parse('2026-12-16T12:00:00Z');
const ago = days => new Date(now - days * 86400000).toISOString();
const yt = 'youtube';
const post = (id, views, days = 4, platform = yt) => ({
  id: platform + id, contentId: id, platform, title: 'Clip ' + id, publishedAt: ago(days),
  latest: views == null ? null : { value: views, at: ago(1), source: 'test' },
  raw: { views }, calc: {}, sample: false,
});
const videos = (n, platform = yt) => Array.from({ length: n }, (_, i) => post('v' + i, 100 * (i + 1), 3 + i / 2, platform));
const week = rows => weekOf(rows, now, yt);
const outcome = (rows, platform = yt) => outcomeRow(rows, now).platforms[platform];
const ids = rows => rows.map(r => r.id);

test('four measured videos give best only, six give three at each end without overlap', () => {
  const four = week(videos(4));
  assert.deepEqual(ids(four.best), ['v3', 'v2', 'v1']);
  assert.equal(four.best[0].days, 4);
  assert.deepEqual(four.worst, []);
  assert.equal(four.worstReason, 'not_enough_videos');
  const six = week(videos(6));
  assert.deepEqual(ids(six.best), ['v5', 'v4', 'v3']);
  assert.deepEqual(ids(six.worst), ['v0', 'v1', 'v2']);
  assert.equal(six.worstReason, null);
});

test('worst never includes a recent or best video, even at the two-day boundary', () => {
  const rows = [post('new', 1, 1.99), post('old', 2, 2), ...videos(5)];
  assert.deepEqual(ids(week(rows).worst), ['old', 'v0', 'v1']);
  const short = week(rows.slice(0, 6));
  assert.deepEqual(short.worst, []);
  assert.equal(short.worstReason, 'not_enough_videos');
});

test('missing, invalid, future, older and sample posts cannot unlock rankings', () => {
  const rows = [...videos(3), post('absent', null), post('future', 888, -1), post('old', 999, 7.01),
    { ...post('bad', 777), publishedAt: 'bad' }, { ...post('sample', 9999), sample: true }];
  assert.equal(week(rows).reason, 'not_enough_videos');
  assert.deepEqual(week(rows).best, []);
  assert.deepEqual(ids(week([...rows, post('zero', 0, 7)]).best), ['v2', 'v1', 'v0']);
  assert.equal(week([post('missing', null)]).reason, 'no_number');
});

test('zero and equal numbers carry a difference reason, including Facebook plays fallback', () => {
  const rows = videos(6, 'facebook').map(p => ({ ...p, latest: null, raw: { views: 0, plays: 900 } }));
  const fb = weekOf(rows, now, 'facebook');
  assert.equal(fb.reason, 'not_enough_difference');
  assert.deepEqual([fb.best, fb.worst], [[], []]);
  assert.equal(week(videos(4).map(p => ({ ...p, latest: { value: 7 } }))).reason, 'not_enough_difference');
  const plays = rows.map((p, i) => ({ ...p, raw: { plays: i + 1, follows: 1 } }));
  assert.equal(weekOf(plays, now, 'facebook').best[0].views, 6);
  assert.equal(outcome(plays, 'facebook').views.median, 3.5);
  assert.equal(outcome(rows, 'facebook').views.reason, 'almost_no_views');
});

test('latest including zero ranks the week but cannot substitute for a 72 h observation', () => {
  const rows = [...videos(3), { ...post('new', null, 1), latest: { value: 900 } }];
  assert.equal(week(rows).best[0].views, 900);
  assert.equal(outcome(rows).views.median, 200);
  assert.equal(outcome([rows[3]]).views.reason, 'no_number');
  assert.equal(week([...videos(3), { ...post('zero', 999), latest: { value: 0 } }]).best[0].views, 300);
});

test('five distinct videos across three platforms stay five and a newer version replaces the older', () => {
  const posts = ['youtube', 'instagram', 'facebook'].flatMap(p => videos(5, p));
  const rows = [...posts, post('v0', 555, 2.5), post('old', 105, 29), { ...post('s', 500), sample: true }];
  assert.equal(postsPerWeek(rows, now, 1), 5);
  assert.equal(postsPerWeek(rows, now), 1);
  const result = outcomeRow(rows, now);
  assert.equal(result.n, 5);
  assert.equal(result.platforms.youtube.views.n, 5);
  assert.equal(result.platforms.youtube.views.median, 400);
  assert.equal(result.platforms.instagram.views.median, 300);
  assert.equal(week(rows).n, 5);
  assert.equal(week(rows.toReversed()).best[0].views, 555);
});

// One fresh post has a latest reading but no 72 h snapshot. The other five have both.
const quietWeek = [
  { ...post('new', null, 1), latest: { value: 15, at: ago(0) } },
  ...[8, 12, 16, 22, 28].map((age, i) => post('older' + i, 100 * (i + 1), age)),
];

test('four weeks supply outcomes and rounded cadence while rankings stay on seven days', () => {
  const result = outcomeRow(quietWeek, now);
  assert.equal(result.n, 6);
  assert.equal(result.days, 28);
  assert.equal(result.platforms.youtube.views.n, 5);
  assert.equal(result.platforms.youtube.views.median, 300);
  assert.equal(postsPerWeek(quietWeek, now), 2);
  const ranked = week(quietWeek);
  assert.equal(ranked.n, 1);
  assert.equal(ranked.reason, 'not_enough_videos');
  assert.deepEqual([ranked.best, ranked.worst], [[], []]);
});

test('a seven-day outcome can have a post without a single 72 h reading', () => {
  const result = outcomeRow(quietWeek, now, 7);
  assert.equal(result.days, 7);
  assert.equal(result.n, 1);
  assert.equal(result.platforms.youtube.views.reason, 'no_number');
  assert.equal(result.platforms.youtube.views.n, 0);
  assert.equal(postsPerWeek(quietWeek, now, 1), 1);
  assert.equal(postsPerWeek(quietWeek, now, 2), 2);
});

test('day 28 is included and day 29 is outside both four-week calculations', () => {
  const old = post('outside', 9000, 29);
  assert.deepEqual(outcomeRow([...quietWeek, old], now), outcomeRow(quietWeek, now));
  assert.equal(outcomeRow([old], now, 29).n, 1);
  assert.equal(postsPerWeek([...quietWeek.slice(0, 5), old], now), 1);
  assert.equal(postsPerWeek([], now), 0);
  assert.throws(() => postsPerWeek([], now, 0), RangeError);
  assert.throws(() => outcomeRow([], now, NaN), RangeError);
});

test('zero is a reading, missing is not, and two values are shown without a median', () => {
  const pair = outcome([post('a', 0), post('b', 180), post('c', null)]).views;
  assert.deepEqual(pair.values.toSorted((a, b) => a - b), [0, 180]);
  assert.equal(pair.n, 2);
  assert.equal(pair.median, null);
  assert.equal(pair.reason, 'not_enough_videos');
  assert.equal(outcome([{ ...post('m', null), raw: { plays: 222 } }]).views.reason, 'no_number');
  assert.equal(outcome([]).followersPer1000.reason, 'no_number');
  const zero = outcome(videos(3).map(p => ({ ...p, raw: { views: 0 } }))).views;
  assert.equal(zero.median, 0);
  assert.equal(zero.reason, 'almost_no_views');
});

test('followers per 1000 needs three eligible videos and divides totals, excluding losses', () => {
  const item = (id, views, net) => ({ ...post(id, views), calc: { net_subscribers: net } });
  const rate = rows => outcome(rows).followersPer1000;
  const low = item('low', 30, 2);
  const loss = item('loss', 1000, -1);
  const two = [item('a', 100, 0), item('b', 200, 3)];
  assert.equal(rate([low]).reason, 'too_few_views');
  assert.equal(rate([post('missing', 500)]).reason, 'no_number');
  assert.equal(rate([loss]).value, null);
  assert.deepEqual(rate([...two, loss]), { n: 2, value: null, reason: 'not_enough_videos' });
  assert.equal(rate([...two, low]).reason, 'too_few_views');
  assert.deepEqual(rate([...two, loss, low, item('c', 700, 1)]), { n: 3, value: 4, reason: null });
});

test('Instagram averages use only reported observations, and Facebook follows can be zero', () => {
  const ig = videos(3, 'instagram').map((p, i) => ({ ...p, raw: { ...p.raw, follows: i,
    reels_skip_rate: [0, undefined, 40][i], ig_reels_avg_watch_time: [1200, 1800, null][i] } }));
  const row = outcome(ig, 'instagram');
  assert.deepEqual(row.skipRate, { n: 2, value: 20, reason: null });
  assert.deepEqual(row.watchSeconds, { n: 2, value: 1.5, reason: null });
  assert.equal(row.followersPer1000.value, 5);
  const fb = videos(3, 'facebook').map(p => ({ ...p, raw: { plays: 100, follows: 0 } }));
  assert.equal(outcome(fb, 'facebook').followersPer1000.value, 0);
  assert.equal(outcome([], 'instagram').watchSeconds.reason, 'no_number');
});

test('topic and opening groups retain the exact server rows, split by platform', () => {
  const rows = [{ group: 'instagram · News', n: 2, median: 300 }, { group: 'facebook · News', n: 3, median: 0 }];
  const cards = groupsOf(rows);
  assert.deepEqual(cards.instagram, [rows[0]]);
  assert.deepEqual(cards.facebook, [rows[1]]);
  assert.deepEqual(cards.youtube, []);
});

test('same dates match the u2 winner through the adapter, including a tie', () => {
  const rows = [...videos(4), post('tie', 400, 4.1)];
  const stats = buildStats({ videos: asVideos(rows) }, { now });
  assert.deepEqual(week(rows).best[0], stats.week.best);
});

test('day eight on another platform uses the platform post date, unlike u2 first publication', () => {
  const rows = [...videos(4, 'instagram'), post('later', 20, 9), post('later', 800, 1, 'instagram')];
  const stats = buildStats({ videos: asVideos(rows) }, { now });
  assert.equal(stats.week.best.id, 'v3');
  assert.equal(weekOf(rows, now, 'instagram').best[0].id, 'later');
});

test('one summary load supplies all three sections, no other endpoint', async () => {
  const summary = { posts: videos(4), byTopic: [], byOpening: [] };
  const calls = [];
  const result = await loadResults(async (...args) => { calls.push(args); return summary; });
  assert.deepEqual(calls, [['GET', '/api/analytics/summary']]);
  assert.deepEqual(result, { failed: false, summary });
});

// Phase 10 E3 (S1): the Hook results ride on the same summary, so the one-load rule must hold with `outcomes` in it.
test('guard (green before and after): a summary that carries `outcomes` loads from the one endpoint and is passed on untouched', async () => {
  const outcomes = { groups: [{ platform: 'instagram', windowHours: 72, trial: null, topic: 'concept', band: '30–45s', posts: 1, rows: [] }], leftOut: 2 };
  const summary = { posts: videos(4), byTopic: [], byOpening: [], outcomes };
  const calls = [];
  const result = await loadResults(async (...args) => { calls.push(args); return summary; });
  assert.deepEqual(calls, [['GET', '/api/analytics/summary']]);
  assert.equal(result.failed, false);
  assert.deepEqual(result.summary.outcomes, outcomes);
});

test('one failed state on request failure or incomplete response, no retry', async () => {
  for (const result of [new Error('offline'), null, { posts: [] }]) {
    let calls = 0;
    const state = await loadResults(async () => { calls++; if (result instanceof Error) throw result; return result; });
    assert.equal(calls, 1);
    assert.deepEqual(state, { failed: true });
  }
});
