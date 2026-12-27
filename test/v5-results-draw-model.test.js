// UI3 Results as a drawing: the pure rules. One platform and one number at a time, a video once, samples and trial reels out,
// a share only from 100 views, no usual value under 3 videos, no mark and no group value under 5.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultPick, drawModel, folded, freshness, measured, metricsFor, nextPick } from '../public/v5/features/results/draw.model.js';
import { groupsModel, seriesNames } from '../public/v5/features/results/groups.model.js';

const now = Date.parse('2026-12-20T12:00:00Z');
const at = days => new Date(now - days * 86_400_000).toISOString();
const post = (id, views, { platform = 'youtube', days = 5, ...rest } = {}) => ({
  contentId: id, title: 'Clip ' + id, platform, publishedAt: at(days), raw: views === null ? {} : { views }, calc: {}, ...rest,
});
const many = (list, extra = {}) => list.map((views, i) => post('v' + i, views, { days: i + 3, ...extra }));
const ids = rows => rows.map(r => r.id);

test('one platform at a time, one video once by its newest numbered version, no samples and no trial reels', () => {
  const posts = [
    post('a', 100, { days: 9 }), post('a', 300, { days: 4 }), post('a', null, { days: 2 }),
    post('b', 200), post('s', 9000, { sample: true }), post('t', 9000, { trial: 'graduation' }),
    post('i', 9000, { platform: 'instagram' }),
  ];
  const { rows, unread } = measured(posts, 'youtube', 'views');
  assert.deepEqual(rows.map(r => [r.id, r.value]), [['a', 300], ['b', 200]]);
  assert.equal(unread, 0, 'a video with an older number is not waiting');
});

test('bars are best first, the longest fills the track, the usual value is the middle one', () => {
  const m = drawModel(many([50, 200, 100]), 'youtube', 'views');
  assert.deepEqual(m.rows.map(r => [r.value, r.width]), [[200, 100], [100, 50], [50, 25]]);
  assert.equal(m.usual, 100);
  assert.equal(m.usualAt, 50);
});

test('under 3 videos there is no usual value; under 5 no video is marked', () => {
  assert.equal(drawModel(many([10, 5000]), 'youtube', 'views').usual, null);
  const four = drawModel(many([5000, 100, 100, 100]), 'youtube', 'views');
  assert.equal(four.usual, 100);
  assert.equal(four.marked, null);
  assert.ok(four.rows.every(r => !r.mark));
});

test('the one video far from the usual and from the next one is marked, and only it', () => {
  const clear = drawModel(many([100, 110, 900, 90, 120]), 'youtube', 'views');
  assert.equal(clear.marked, 'v2');
  assert.deepEqual(ids(clear.rows.filter(r => r.mark)), ['v2']);
  assert.equal(drawModel(many([100, 110, 900, 880, 120]), 'youtube', 'views').marked, null, 'two alike: neither is the one');
  assert.equal(drawModel(many([100, 110, 130, 90, 120]), 'youtube', 'views').marked, null, 'all near the usual');
});

test('a share is drawn only from 100 views, on the full scale, and says what it left out', () => {
  const posts = [
    ...[60, 40, 50].map((pct, i) => post('w' + i, 500, { days: i + 3, calc: { avg_view_pct: pct } })),
    post('small', 40, { calc: { avg_view_pct: 99 } }), post('wait', null),
  ];
  const m = drawModel(posts, 'youtube', 'watched');
  assert.deepEqual(m.rows.map(r => [r.value, r.width]), [[60, 60], [50, 50], [40, 40]]);
  assert.equal(m.low, 1);
  assert.equal(m.unread, 1);
});

test('skipped: fewest first, and the mark goes to a clearly lower one; only Instagram offers it', () => {
  const posts = [30, 32, 8, 35, 31].map((skip, i) => post('k' + i, 400, { platform: 'instagram', days: i + 3, calc: { skip_rate: skip } }));
  const m = drawModel(posts, 'instagram', 'skipped');
  assert.equal(m.rows[0].value, 8);
  assert.equal(m.marked, 'k2');
  assert.deepEqual(metricsFor('instagram'), ['views', 'watched', 'skipped']);
  assert.deepEqual(metricsFor('youtube'), ['views', 'watched']);
  assert.equal(drawModel(posts, 'youtube', 'skipped').metric, 'views');
  assert.deepEqual(nextPick({ platform: 'instagram', metric: 'skipped' }, { platform: 'facebook' }), { platform: 'facebook', metric: 'views' });
});

test('a long list folds the middle: the best and the weakest stay in sight', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: i }));
  const { head, hidden, tail } = folded(rows, false);
  assert.deepEqual([head.length, hidden, tail.length, head[0].id, tail.at(-1).id], [8, 8, 4, 0, 19]);
  assert.equal(folded(rows, true).head.length, 20);
  assert.equal(folded(rows.slice(0, 12), false).hidden, 0);
});

test('the drawing starts on the platform with the most videos to draw', () => {
  const posts = [post('a', 1), post('b', 1, { platform: 'instagram' }), post('c', 1, { platform: 'instagram' })];
  assert.deepEqual(defaultPick(posts), { platform: 'instagram', metric: 'views' });
  assert.deepEqual(defaultPick([]), { platform: 'youtube', metric: 'views' });
});

test('when the numbers came last: an age per platform, and nothing at all when the answer cannot be read', () => {
  const rows = freshness({
    youtube: { posts: 2, lastCollectedAt: at(1) }, instagram: { posts: 1, lastCollectedAt: null }, facebook: { posts: 0 },
  }, now);
  assert.deepEqual(rows.map(r => r.age), [86_400_000, null, null]);
  for (const bad of [undefined, null, [], {}, { youtube: { posts: 1 } }]) assert.equal(freshness(bad, now), null);
});

test('groups say how many videos; under 5 they have no value', () => {
  const posts = [
    ...[10, 20, 30, 40, 50].map((v, i) => post('n' + i, v, { days: i + 3, topic: 'News', durationBucket: '45s+', series: 'ai-in-30' })),
    ...[900, 901].map((v, i) => post('h' + i, v, { days: i + 9, topic: 'How it works', durationBucket: '<30s' })),
    post('x', 5),
  ];
  const by = Object.fromEntries(groupsModel(posts, 'youtube', 'views').dimensions.map(d => [d.id, d.groups]));
  assert.deepEqual(by.topic.map(g => [g.key, g.n, g.usual]), [['News', 5, 30], ['How it works', 2, null], [null, 1, null]]);
  assert.deepEqual(by.length.map(g => g.key), ['<30s', '45s+', null], 'lengths stay in their own order');
  assert.deepEqual(by.topic[0].videos.map(v => v.value), [50, 40, 30, 20, 10]);
  assert.deepEqual(by.opening.map(g => [g.key, g.n]), [[null, 8]]);
  assert.equal(by.topic[1].width, 0);
});

test('groups of one platform never hold the videos of another', () => {
  const posts = [post('a', 10, { topic: 'News' }), post('b', 10, { platform: 'instagram', topic: 'News' })];
  const m = groupsModel(posts, 'instagram', 'views');
  assert.equal(m.n, 1);
  assert.deepEqual(m.dimensions[2].groups[0].videos.map(v => v.id), ['b']);
});

test('series are called by the names he gave them', () => {
  assert.deepEqual(seriesNames([{ id: 'ai-in-30', name: 'AI in 30' }, null, { id: 'x' }]), { 'ai-in-30': 'AI in 30', 'AI in 30': 'AI in 30' });
  assert.deepEqual(seriesNames(undefined), {});
});
