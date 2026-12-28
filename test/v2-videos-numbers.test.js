// 14 Nov 2026 (his report: "yt, ig and fb ke metrics show nahi ho raha unke videos par"): the numbers WERE collected for every
// post, but the Videos page only said "Numbers are in. See Stats." and never drew them. This is the Numbers block on a video's page:
// the model (what to show per platform, from GET /api/analytics/why-views) and its markup. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { numbersModel } = await import('../public/v2/features/videos/numbers.model.js');
const { numbersHtml } = await import('../public/v2/features/videos/numbers.view.js');

const NOW = Date.parse('2026-11-14T08:00:00Z');
const why = {
  videos: [
    {
      contentId: 'cnt_a', title: 'A video',
      platforms: {
        youtube: { postId: 'p1', at: '2026-11-14T05:34:00Z', views: 1337, stayed: 52.5, avgS: 30, share: 0.546, likes: 12, comments: 3, subs: 1, trafficSplit: null },
        instagram: { postId: 'p2', at: '2026-11-13T15:06:00Z', views: 164, reach: 150, skip: 54.2, avgS: 8.1, share: 0.2, shares: 2, saves: 5, comments: 0, follows: 0 },
        facebook: { postId: 'p3', at: '2026-11-14T05:34:00Z', views: 1, avgS: 1.6 },
      },
    },
    { contentId: 'cnt_b', title: 'Fresh video', platforms: { youtube: { postId: 'p4', at: null, views: null, stayed: null, avgS: null, share: null, likes: null, comments: null, subs: null, trafficSplit: null } } },
    { contentId: 'cnt_c', title: 'Zero views', platforms: { facebook: { postId: 'p5', at: '2026-11-14T07:00:00Z', views: 0, avgS: 0 } } },
  ],
};

test('one row per platform the video is on, in a fixed order, with views and only the facts that exist', () => {
  const m = numbersModel(why, 'cnt_a', { now: NOW });
  assert.deepEqual(m.rows.map((r) => r.platform), ['youtube', 'instagram', 'facebook']);
  const yt = m.rows[0];
  assert.equal(yt.name, 'YouTube');
  assert.equal(yt.viewsText, '1,337');
  assert.deepEqual(yt.facts.map((f) => [f.label, f.text]), [['Stayed to watch', '53%'], ['Watched on average', '55%'], ['Likes', '12'], ['Comments', '3']]);
  const ig = m.rows[1];
  assert.deepEqual(ig.facts.map((f) => [f.label, f.text]), [['Reach', '150'], ['Skipped in 3 s', '54%'], ['Watched on average', '20%'], ['Shares', '2'], ['Saves', '5']]);
  assert.deepEqual(m.rows[2].facts.map((f) => [f.label, f.text]), [['Average watch', '2 s']]);
  assert.equal(m.any, true);
});

test('a film of unknown length shows the seconds watched instead of a share', () => {
  const m = numbersModel({ videos: [{ contentId: 'c', platforms: { instagram: { views: 9, avgS: 15.2, share: null }, youtube: { views: 9, avgS: 20, share: null } } }] }, 'c');
  assert.deepEqual(m.rows.map((r) => r.facts.map((f) => f.text)), [['20 s'], ['15 s']]);
});

test('each row says how old its reading is, and the block says the newest one', () => {
  const m = numbersModel(why, 'cnt_a', { now: NOW });
  assert.equal(m.rows[0].ago, '2 hours ago');
  assert.equal(m.rows[1].ago, '16 hours ago', 'whole hours that have passed, never rounded up');
  assert.equal(m.asOf, '2 hours ago');
  const at = (t) => numbersModel(why, 'cnt_a', { now: Date.parse(t) }).rows[0].ago;
  assert.equal(at('2026-11-14T05:34:20Z'), 'just now');
  assert.equal(at('2026-11-14T05:35:10Z'), '1 minute ago');
  assert.equal(at('2026-11-14T05:50:00Z'), '16 minutes ago');
  assert.equal(at('2026-11-14T06:40:00Z'), '1 hour ago');
  assert.equal(at('2026-11-16T05:03:00Z'), '47 hours ago', '47 h 29 min is still hours');
  assert.equal(at('2026-11-16T05:34:00Z'), '2 days ago', 'exactly 48 h is 2 days');
  assert.equal(at('2026-11-17T05:34:00Z'), '3 days ago');
});

test('no reading yet is "not in yet", never a made-up 0; a real 0 is shown as 0', () => {
  const fresh = numbersModel(why, 'cnt_b', { now: NOW });
  assert.equal(fresh.any, false);
  assert.equal(fresh.rows[0].viewsText, null);
  assert.equal(fresh.rows[0].ago, null);
  assert.equal(fresh.asOf, null);
  const zero = numbersModel(why, 'cnt_c', { now: NOW });
  assert.equal(zero.rows[0].viewsText, '0');
  assert.equal(zero.any, true);
  assert.deepEqual(zero.rows[0].facts, [], 'an average of 0 s on 0 views says nothing');
  const tiny = { videos: [{ contentId: 't', platforms: { facebook: { at: '2026-11-14T07:00:00Z', views: 3, avgS: 0.4 } } }] };
  assert.deepEqual(numbersModel(tiny, 't', { now: NOW }).rows[0].facts, [], 'an average that rounds to 0 s is not shown');
});

test('a video that is not in the numbers (not published anywhere yet), or no numbers at all, gives null', () => {
  assert.equal(numbersModel(why, 'cnt_missing', { now: NOW }), null);
  assert.equal(numbersModel(null, 'cnt_a', { now: NOW }), null);
  assert.equal(numbersModel({ videos: [] }, 'cnt_a', { now: NOW }), null);
});

test('the markup: platform names, views, facts, the age, the never-added note and the Stats link; text is escaped', () => {
  const page = String(numbersHtml(numbersModel(why, 'cnt_a', { now: NOW })));
  assert.match(page, /YouTube/);
  assert.match(page, /1,337/);
  assert.match(page, /Stayed to watch/);
  assert.match(page, /Views updated 2 hours ago/);
  assert.match(page, /<strong>1<\/strong> view</, 'one view, not "1 views"');
  assert.doesNotMatch(page, /<strong>1<\/strong> views/);
  assert.match(page, /<strong>1,337<\/strong> views/, 'more than one view is plural');
  assert.match(page, /never added together/);
  assert.match(page, /href="#\/stats"/);
  const fresh = String(numbersHtml(numbersModel(why, 'cnt_b', { now: NOW })));
  assert.match(fresh, /Not in yet/);
  assert.doesNotMatch(fresh, /Views updated/);
  const evil = { ...why, videos: [{ contentId: 'x', title: '<script>', platforms: { youtube: { at: '2026-11-14T05:34:00Z', views: 5, likes: null } } }] };
  assert.doesNotMatch(String(numbersHtml(numbersModel(evil, 'x', { now: NOW }))), /<script>/);
  assert.equal(String(numbersHtml(null)), '', 'no model, nothing drawn');
});

// ---------- the list cards: a view count next to each platform chip ----------
const { compactCount, viewsByVideo } = await import('../public/v2/features/videos/numbers.model.js');

test('compact counts for a small chip: 0-999 as they are, 1.3K, 12K, 1.2M; nothing for a missing number', () => {
  assert.deepEqual([0, 1, 999, 1000, 1337, 9950, 10_000, 12_499, 999_999, 1_250_000].map(compactCount), ['0', '1', '999', '1K', '1.3K', '10K', '10K', '12K', '1M', '1.3M']);
  assert.equal(compactCount(999.6), '1K', 'a fractional count never reads "1000"');
  assert.equal(compactCount(null), null);
  assert.equal(compactCount(undefined), null);
  assert.equal(compactCount(Number.NaN), null);
  assert.equal(compactCount(-3), null);
});

test('views by video: the newest views of each platform for every video; no reading stays null, never 0', () => {
  const map = viewsByVideo(why);
  assert.deepEqual(map.cnt_a, { youtube: 1337, instagram: 164, facebook: 1 });
  assert.deepEqual(map.cnt_b, { youtube: null }, 'a fresh video: no reading yet');
  assert.deepEqual(map.cnt_c, { facebook: 0 }, 'a real 0 stays 0');
  assert.deepEqual(viewsByVideo(null), {});
  assert.deepEqual(viewsByVideo({ videos: 'x' }), {});
});
