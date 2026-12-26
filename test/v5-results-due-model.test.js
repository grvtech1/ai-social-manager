// Results (ui=3): which check-ins the "numbers due" slip asks about, the boxes it offers and the check before anything is sent.
// The rows have the shape of GET /api/analytics/due (src/analytics/manual-numbers.js numbersDue). All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dueQueue, boxesFor, waitsFor, readNumbers, readingWords } from '../public/v5/features/results/due.model.js';
import { NUMBER_FIELDS, parseNumberValues } from '../src/analytics/manual-numbers.js';

const row = (postId, label, ageHours, extra = {}) => ({
  postId, title: `Video ${postId}`, platform: 'youtube', url: 'https://youtu.be/abc123DEF45', label, ageHours,
  missing: ['views', 'averageViewPercentage'], fields: NUMBER_FIELDS.youtube, ...extra,
});

test('the check that has waited longest comes first', () => {
  const queue = dueQueue([row('new', '24h', 26), row('old', '72h', 150), row('mid', '24h', 60)]);
  assert.deepEqual(queue.map((r) => [r.postId, r.hours]), [['old', 72], ['mid', 24], ['new', 24]]);
});

test('one slip per post: only the latest check-in open by time is asked, an older one is not typed with today’s totals', () => {
  // 170 h old: the 72 h and the 7 day check-ins are both still listed by the app.
  assert.deepEqual(dueQueue([row('a', '72h', 170), row('a', '168h', 170)]).map((r) => r.hours), [168]);
  // The 7 day numbers are saved and the app still lists the 72 h one: it is not asked any more.
  assert.deepEqual(dueQueue([row('a', '72h', 170)]), []);
  // At 100 h the 7 day check-in has not opened: the 72 h one is asked.
  assert.deepEqual(dueQueue([row('a', '72h', 100)]).map((r) => r.hours), [72]);
});

test('the app’s own check-in ages are used; a row the screen cannot use is left out', () => {
  assert.deepEqual(dueQueue([row('a', '48h', 100)], [48, 96]), []);
  assert.deepEqual(dueQueue([null, { postId: 'x' }, row('b', 'manual', 30), row('c', '24h', 30, { platform: 'mystery' })]), []);
});

test('the reading that is due, in words', () => {
  assert.equal(readingWords(24), 'numbers after 1 day');
  assert.equal(readingWords(72), 'numbers after 3 days');
  assert.equal(readingWords(168), 'numbers after 7 days');
  assert.equal(readingWords(36), 'numbers after 36 hours');
});

test('the boxes are the server’s fields for the platform: the everyday ones in the row, the rest folded', () => {
  const yt = boxesFor(row('a', '24h', 30));
  assert.deepEqual(yt.main.map((f) => f.key), ['views', 'averageViewPercentage', 'likes', 'comments', 'shares']);
  assert.deepEqual(yt.more.map((f) => f.key), ['shownInFeed', 'stayedPct', 'averageViewDuration', 'subscribersGained']);
  const ig = boxesFor(row('b', '24h', 30, { platform: 'instagram', fields: NUMBER_FIELDS.instagram }));
  assert.deepEqual(ig.main.map((f) => f.key), ['views', 'avgWatchSeconds', 'likes', 'comments', 'shares', 'saved']);
  for (const [platform, fields] of Object.entries(NUMBER_FIELDS)) {
    const boxes = boxesFor(row('c', '24h', 30, { platform, fields }));
    assert.deepEqual([...boxes.main, ...boxes.more].map((f) => f.key).sort(), fields.map((f) => f.key).sort(), platform);
  }
  assert.equal(yt.main[0].decimal, false);
  assert.equal(yt.main[1].decimal, true);
});

test('what the check still waits for is named with the server’s labels', () => {
  assert.deepEqual(waitsFor(row('a', '24h', 30)), ['Views', 'Average % viewed']);
  assert.deepEqual(waitsFor(row('b', '24h', 30, { platform: 'instagram', fields: NUMBER_FIELDS.instagram, missing: ['ig_reels_avg_watch_time'] })), ['Average watch time (seconds)']);
});

test('numbers typed with Indian or western grouping are read; 0 is a number; an empty box is left out', () => {
  const read = readNumbers(row('a', '24h', 30), { views: ' 1,20,000 ', averageViewPercentage: '62.5%', likes: '2,400', comments: '0', shares: '' });
  assert.deepEqual(read.errors, []);
  assert.deepEqual(read.values, { views: 120000, averageViewPercentage: 62.5, likes: 2400, comments: 0 });
  assert.equal(parseNumberValues('youtube', read.values).length, 4, 'the server takes exactly this');
});

test('wrong input is refused with words and nothing at all is sent', () => {
  const item = row('a', '24h', 30);
  const wrong = readNumbers(item, { views: '1.2K', likes: '3.5', shares: '-4', stayedPct: '140', averageViewPercentage: 'half', comments: '7' });
  assert.equal(wrong.values, null, 'one bad box stops the whole save');
  assert.deepEqual(wrong.errors.map((e) => e.key).sort(), ['averageViewPercentage', 'likes', 'shares', 'stayedPct', 'views']);
  const message = (key) => wrong.errors.find((e) => e.key === key).message;
  assert.equal(message('views'), 'Views: type the full number, like 1200 or 1,20,000.');
  assert.equal(message('likes'), 'Likes: type a whole number.');
  assert.equal(message('stayedPct'), 'Stayed to watch %: type a number up to 100.');
  assert.equal(message('averageViewPercentage'), 'Average % viewed: type a number, like 42.5.');
  assert.deepEqual(readNumbers(item, {}).errors, [{ key: 'form', message: 'Type at least one number first.' }]);
  assert.deepEqual(readNumbers(item, { views: '   ' }).errors.map((e) => e.key), ['form']);
  assert.deepEqual(readNumbers(item, { views: '99999999999' }).errors.map((e) => e.key), ['views']);
});
