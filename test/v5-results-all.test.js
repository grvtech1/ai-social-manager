// UI3 step 5a (review F12): the list of all videos on Results, and comparing two of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allVideos, compareTwo, togglePick } from '../public/v5/features/results/all.model.js';
import { allView, compareView, pickBarView } from '../public/v5/features/results/all.view.js';
import { STRINGS, fmt } from '../public/v5/strings/en.js';

const T = STRINGS.results.all;
const T0 = Date.parse('2026-12-20T00:00:00Z');
const post = (id, platform, views, extra = {}) => ({ id: platform + id, contentId: 'v' + id, title: 'Clip ' + id, platform,
  publishedAt: new Date(T0 - id * 86400000).toISOString(), raw: {}, calc: {}, sample: false, latest: views === null ? null : { value: views, at: '' }, ...extra });
const text = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('one row per video, newest first, without samples, platforms side by side and never added up', () => {
  const rows = allVideos([post(2, 'youtube', 40), post(1, 'youtube', 7), post(1, 'instagram', 90), post(3, 'youtube', 5, { sample: true })]);
  assert.deepEqual(rows.map(r => r.contentId), ['v1', 'v2']);
  const out = text(allView(rows, { shown: 20, picked: [] }));
  assert.ok(out.includes('YouTube 7') && out.includes('Instagram 90') && !out.includes('97'));
});

test('a missing number says so and a real zero stays a number', () => {
  const out = text(allView(allVideos([post(1, 'youtube', null), post(1, 'instagram', 0)]), { shown: 20, picked: [] }));
  assert.ok(out.includes('YouTube ' + STRINGS.results.reasons.no_number));
  assert.ok(out.includes('Instagram 0'));
  assert.ok(!out.includes('Facebook'), 'a platform without a post is not shown');
});

test('20 rows first, then one button shows all of them', () => {
  const rows = allVideos(Array.from({ length: 27 }, (_, i) => post(i, 'youtube', i)));
  const first = String(allView(rows, { shown: 20, picked: [] }));
  assert.equal(first.match(/data-pick=/g).length, 20);
  assert.ok(first.includes(fmt(T.more, { n: 27 })) && first.includes('data-more'));
  const all = String(allView(rows, { shown: Infinity, picked: [] }));
  assert.equal(all.match(/data-pick=/g).length, 27);
  assert.ok(!all.includes('data-more'));
});

test('two picks at most; with two picked the other boxes are closed and the picked ones stay open', () => {
  assert.deepEqual(togglePick([], 'a'), ['a']);
  assert.deepEqual(togglePick(['a'], 'a'), []);
  assert.deepEqual(togglePick(['a', 'b'], 'c'), ['a', 'b']);
  const rows = allVideos([post(1, 'youtube', 1), post(2, 'youtube', 2), post(3, 'youtube', 3)]);
  const boxes = [...String(allView(rows, { shown: 20, picked: ['v1', 'v2'] })).matchAll(/<input[^>]*>/g)].map(m => m[0]);
  assert.deepEqual(boxes.map(b => [/ checked/.test(b), / disabled/.test(b)]), [[true, false], [true, false], [false, true]]);
});

test('the bar says what is missing and offers Compare only with two picks', () => {
  assert.equal(String(pickBarView([])), '');
  const one = String(pickBarView(['a']));
  assert.ok(one.includes(T.one) && !one.includes('data-compare') && one.includes('data-unpick'));
  assert.ok(String(pickBarView(['a', 'b'])).includes('data-compare'));
});

const yt = (id, raw, views) => post(id, 'youtube', views, { raw });
test('compare uses numbers of the same age on the platforms both videos are on, and names who is ahead', () => {
  const ig = (id, raw) => post(id, 'instagram', 1, { raw });
  const posts = [yt(1, { views: 300, averageViewPercentage: 60 }, 900), yt(2, { views: 100, averageViewPercentage: 70 }, 1200),
    ig(1, { views: 50, reels_skip_rate: 40, ig_reels_avg_watch_time: 6400 }), ig(2, { views: 50, reels_skip_rate: 30, ig_reels_avg_watch_time: 7000 }),
    post(1, 'facebook', 3, { raw: { plays: 3 } })];
  const r = compareTwo(posts, ['v1', 'v2']);
  assert.deepEqual(r.titles, ['Clip 1', 'Clip 2']);
  assert.deepEqual(r.platforms.map(p => p.platform), ['youtube', 'instagram']);
  const cell = (platform, key) => { const m = r.platforms.find(p => p.platform === platform).rows.find(x => x.key === key); return [m.a, m.b, m.ahead]; };
  assert.deepEqual(cell('youtube', 'views'), [300, 100, 'a']);
  assert.deepEqual(cell('youtube', 'averageViewPercentage'), [60, 70, 'b']);
  assert.deepEqual(cell('youtube', 'latest'), [900, 1200, null], 'views so far have different ages: nobody is ahead');
  assert.deepEqual(cell('instagram', 'reels_skip_rate'), [40, 30, 'b'], 'a lower skip rate is ahead');
  assert.deepEqual(cell('instagram', 'views'), [50, 50, null]);
  assert.deepEqual(cell('instagram', 'ig_reels_avg_watch_time'), [6.4, 7, 'b']);
  assert.ok(!r.platforms[0].rows.some(x => x.key === 'shares'), 'a line that neither video has is not shown');
});

test('a trial reel in the comparison is labelled and nobody is called ahead on that platform', () => {
  const ig = (id, extra) => post(id, 'instagram', 1, { raw: { views: 100 * id, reels_skip_rate: 10 * id }, ...extra });
  const posts = [ig(1, { trial: 'MANUAL' }), ig(2), yt(1, { views: 300 }, 900), yt(2, { views: 100 }, 900)];
  const r = compareTwo(posts, ['v1', 'v2']);
  const [youtube, instagram] = r.platforms;
  assert.deepEqual([youtube.trials, instagram.trials], [[false, false], [true, false]]);
  assert.ok(instagram.rows.every(x => x.ahead === null));
  assert.equal(youtube.rows.find(x => x.key === 'views').ahead, 'a', 'the other platform is still compared');
  const out = String(compareView(r));
  assert.equal(out.split(T.trial).length - 1, 1);
  assert.equal(out.split(T.trialNote).length - 1, 1);
  assert.equal(out.split('>' + T.ahead + '<').length - 1, 1);
  assert.ok(!String(compareView(compareTwo(posts.slice(2), ['v1', 'v2']))).includes(T.trial));
});

test('the page does not claim both videos had the same time', () => {
  const out = text(compareView(compareTwo([yt(1, { views: 300 }, 900), yt(2, { views: 100 }, 1200)], ['v1', 'v2'])));
  assert.ok(out.includes('about 2 to 4 days after'));
  assert.doesNotMatch(out, /same time/);
});

test('Facebook plays stand in for views, a one-sided number names nobody ahead', () => {
  const r = compareTwo([post(1, 'facebook', 3, { raw: { plays: 3 } }), post(2, 'facebook', 9)], ['v1', 'v2']);
  assert.deepEqual(r.platforms[0].rows.map(x => [x.key, x.a, x.b, x.ahead]), [['views', 3, null, null], ['latest', 3, 9, null]]);
});

test('the compare table has headers for both ways, words for units, and an honest line when nothing is shared', () => {
  const posts = [yt(1, { views: 300, averageViewPercentage: 60 }, 900), yt(2, { views: 100 }, 1200)];
  const out = String(compareView(compareTwo(posts, ['v1', 'v2'])));
  assert.match(out, /<table/);
  assert.equal(out.match(/scope="col"/g).length, 3);
  assert.ok(text(out).includes('60%') && text(out).includes(T.ahead) && text(out).includes(STRINGS.results.reasons.no_number));
  assert.match(out, /tabindex="-1"/);
  assert.doesNotMatch(out, /style=|NaN|undefined|null/);
  const none = String(compareView(compareTwo([post(1, 'youtube', 1), post(2, 'instagram', 1)], ['v1', 'v2'])));
  assert.ok(none.includes(T.noShared) && !none.includes('<table'));
});

test('titles are escaped and Hinglish titles carry their language', () => {
  const posts = [post(1, 'youtube', 1, { title: 'Kya hai <img>' }), post(2, 'youtube', 1)];
  for (const out of [String(allView(allVideos(posts), { shown: 20, picked: [] })), String(compareView(compareTwo(posts, ['v1', 'v2'])))]) {
    assert.ok(out.includes('&lt;img&gt;') && !out.includes('<img') && out.includes('lang="hi-Latn"'));
  }
});

// The route imports the shared API client, which reads the CSRF tag when it loads.
globalThis.document ??= { querySelector: () => null };
const { mount } = await import('../public/v5/features/results/results.route.js');

test('on the page: two picks close the other boxes, Compare fills its place and takes the focus, Clear opens all again', async t => {
  const posts = Array.from({ length: 22 }, (_, i) => post(i + 1, 'youtube', i + 1, { raw: { views: i + 1 } }));
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ ok: true, data: { posts, byTopic: [], byOpening: [] } }),
    { headers: { 'content-type': 'application/json' } }));
  const parts = new Map();
  const part = id => { if (!parts.has(id)) parts.set(id, { innerHTML: '', focused: 0, focus() { this.focused += 1; } }); return parts.get(id); };
  const boxes = Array.from({ length: 22 }, (_, i) => 'v' + (i + 1)).map(id => ({ dataset: { pick: id }, checked: false, disabled: false, focused: 0, focus() { if (!this.disabled) this.focused += 1; } }));
  const rows = boxes.map(() => ({ focused: 0, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, focus() { if (this.attrs.tabindex) this.focused += 1; } }));
  let click;
  const view = { innerHTML: '', busy: true, setAttribute() {}, removeAttribute() { view.busy = false; }, removeEventListener() {},
    addEventListener: (_, fn) => { click = fn; }, querySelector: part, querySelectorAll: sel => sel === '[data-pick]' ? boxes : sel === '.res-video' ? rows : [] };
  const stop = mount(view);
  for (let i = 0; i < 200 && view.busy; i++) await new Promise(r => setTimeout(r, 5));
  const press = (sel, el = {}) => click({ target: { closest: s => s === sel ? el : null } });
  press('[data-pick]', boxes[0]);
  press('[data-pick]', boxes[1]);
  assert.deepEqual(boxes.slice(0, 3).map(b => [b.checked, b.disabled]), [[true, false], [true, false], [false, true]]);
  press('[data-more]'); // the first new box is closed while two are picked: its row takes the focus
  assert.deepEqual([boxes[20].focused, rows[20].focused], [0, 1]);
  press('[data-compare]');
  assert.ok(part('#res-compare').innerHTML.includes('Clip 1') && part('#res-compare').innerHTML.includes('Clip 2'));
  assert.equal(part('#res-compare-title').focused, 1);
  press('[data-unpick]');
  assert.ok(boxes.every(b => !b.checked && !b.disabled));
  press('[data-more]');
  assert.equal(boxes[20].focused, 1, 'an open box takes the focus itself');
  assert.equal(part('#res-compare').innerHTML + part('#res-pick-bar').innerHTML, '');
  assert.equal(part('#res-all-title').focused, 1);
  stop();
});
