import test from 'node:test';
import assert from 'node:assert/strict';
import { topBarView } from '../public/v5/ui/top-bar.js';
import { resultsView, defaultPlatform } from '../public/v5/features/results/results.view.js';
import { STRINGS } from '../public/v5/strings/en.js';

const T = STRINGS.results;
const now = Date.parse('2026-12-16T12:00:00Z');
const platforms = ['youtube', 'instagram', 'facebook'];
const post = (id, platform = 'youtube', views = 200, days = 4) => ({
  contentId: 'v' + id, title: 'Clip ' + id, platform, publishedAt: new Date(now - days * 86400000).toISOString(),
  raw: { views }, calc: {}, latest: null,
});
const videos = n => Array.from({ length: n }, (_, i) => post(i));
const page = (posts, extra = {}, selected) => String(resultsView({
  summary: { posts, byTopic: [], byOpening: [], ...extra },
}, now, selected));
const text = s => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('the top bar always has one direct Results link, with or without setup needs', () => {
  for (const needs of [0, 3]) {
    const bar = String(topBarView({ needs }));
    assert.equal(bar.match(/href="#\/results"/g)?.length, 1);
    assert.match(bar, /<a [^>]*href="#\/results"[^>]*>See results<\/a>/);
  }
});

test('loading, failed and empty keep one heading and only failure offers retry', () => {
  for (const [state, words] of [[{}, T.loading], [{ failed: true }, T.failed], [{ summary: { posts: [] } }, T.empty]]) {
    const s = String(resultsView(state, now));
    assert.equal(s.match(/<h1>Results<\/h1>/g)?.length, 1);
    assert.ok(s.includes(words));
    assert.equal(s.includes('<button'), !!state.failed);
    if (state.failed) assert.ok(s.includes(T.retry));
    if (state.summary) assert.ok(s.includes(T.afterFirst));
  }
});

test('weekly average has zero, singular and plural wording', () => {
  assert.ok(page(videos(1)).includes(T.rare));
  assert.match(page(videos(4)), /about 1 video a week,/);
  assert.ok(page(videos(12)).includes('You post about 3 videos a week, so these numbers move a lot.'));
});

test('cards preserve the endpoint rows by platform and use the right units and small groups', () => {
  const byTopic = platforms.map((p, i) => ({ group: p + ' · Group ' + i, n: 4 + i, median: 120 + i }));
  const byOpening = [{ group: 'instagram · A story · first', n: 1, median: 31.5 }];
  const out = page(videos(5), { byTopic, byOpening });
  assert.equal(out.match(/class="res-group"/g)?.length, 6);
  const rows = [...out.matchAll(/<li class="res-card-row">([\s\S]*?)<\/li>/g)].map(m => text(m[1]));
  assert.equal(rows.length, byTopic.length + byOpening.length);
  for (const [i, r] of byTopic.entries()) {
    assert.ok(rows[i].includes('Group ' + i));
    assert.ok(rows[i].includes(r.median + ' ' + r.n + ' posts'));
    assert.equal(rows[i].includes(T.few), i === 0);
  }
  assert.ok(rows[3].includes('A story · first') && rows[3].includes('31.5% 1 post'));
  assert.equal(out.split(T.caution).length - 1, 2);
  assert.equal(out.split(T.facebookNote).length - 1, 1);
  assert.ok(out.indexOf(T.topic) < out.indexOf(T.week));
});

test('the default follows distinct videos, including posts still waiting for views', () => {
  const ig = post(1, 'instagram', null);
  const fb = post(1, 'facebook');
  assert.equal(defaultPlatform([ig, fb, post(1)], now), 'youtube');
  assert.equal(defaultPlatform([ig, fb], now), 'instagram');
  assert.equal(defaultPlatform([ig, fb, post(2, 'instagram', null), post(3), post(3),
    post(4, 'youtube', 200, 8), { ...post(5), sample: true }], now), 'instagram');
  assert.equal(defaultPlatform([ig, fb, post(2, 'facebook')], now), 'facebook');
});

test('ranking reasons are separate, titles and labels are escaped, ages have words', () => {
  const rows = [0, 1, 3, 4].map((days, i) => ({ ...post(i, 'youtube', 100 - i, days), title: 'Kya hai <img>' }));
  const out = page(rows, { byTopic: [{ group: 'youtube · <script>', n: 5, median: 50 }] });
  assert.match(out, /lang="hi-Latn"/);
  assert.match(out, /&lt;img&gt;/);
  assert.match(out, /&lt;script&gt;/);
  assert.doesNotMatch(out, /<img|<script/);
  for (const age of [T.today, T.yesterday, '3 days ago']) assert.ok(out.includes(age));
  assert.equal(out.split(T.rankReasons.not_enough_videos).length - 1, 1);
  assert.ok(page(videos(6)).includes(T.rankReasons.not_enough_difference));
  assert.ok(page([post(1, 'youtube', null)]).includes(T.rankReasons.no_number));
});

test('missing, zero, loss and small samples have distinct readable outcomes', () => {
  const loss = { ...post(0), calc: { net_subscribers: -1 } };
  const rows = [loss, post(1, 'youtube', 104), post(1, 'instagram', null),
    ...videos(6).map(p => ({ ...p, platform: 'facebook', raw: { plays: 0, follows: 0 } }))];
  const out = page(rows);
  assert.equal(new Set(Object.values(T.reasons)).size, 4);
  for (const key of ['too_few_views', 'not_enough_videos', 'no_number', 'almost_no_views']) {
    assert.ok(T.reasons[key] && out.includes(T.reasons[key]), key);
  }
  assert.ok(text(out).includes('200, 104'));
  for (const s of [out, page([post(1, 'instagram', 0)]), page([loss])]) {
    assert.doesNotMatch(s, /NaN|undefined|null|Infinity/);
  }
});

test('Instagram shows seconds, percentages and the sample size for each metric', () => {
  const rows = videos(3).map(p => ({ ...p, platform: 'instagram',
    raw: { views: 200, follows: 1, reels_skip_rate: 27, ig_reels_avg_watch_time: 640 } }));
  const out = text(page(rows));
  for (const value of ['27%', '0.64 s', '5']) assert.ok(out.includes(value + ' 3 videos'), value);
});

// The route imports the shared API client, which reads the CSRF tag when it loads.
globalThis.document ??= { querySelector: () => null };
const { mount } = await import('../public/v5/features/results/results.route.js');
const { loadResults } = await import('../public/v5/features/results/results.api.js');
const { mountTopBar } = await import('../public/v5/ui/top-bar.js');

const good = { posts: [], byTopic: [], byOpening: [] };
const badShapes = [
  { ...good, posts: [null] }, { ...good, posts: ['row'] }, { ...good, byTopic: [null] },
  { ...good, byTopic: [{ n: 1 }] }, { ...good, byOpening: [{ group: 5 }] },
];
const reply = data => async () => new Response(JSON.stringify({ ok: true, data }),
  { headers: { 'content-type': 'application/json' } });
const until = async check => { for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 5)); };
function fakeView() {
  const attrs = new Map();
  const listeners = new Set();
  return {
    innerHTML: '', attrs, listeners,
    setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k),
    addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn),
    querySelector: () => null, focus() {},
  };
}

test('a reply with a bad row is a failed load', async () => {
  for (const shape of badShapes) assert.deepEqual(await loadResults(async () => shape), { failed: true });
  assert.equal((await loadResults(async () => good)).failed, false);
});

test('a bad or undrawable reply ends in the failed state, never stuck on loading', async t => {
  // Passes the shape check, but the title cannot become text when the ranking draws it.
  const undrawable = { ...good, posts: [0, 1, 2, 3].map(i => ({ ...post(i, 'youtube', 100 + i, 3),
    publishedAt: new Date(Date.now() - 3 * 86400000).toISOString(), title: { toString: 1, valueOf: 1 } })) };
  t.mock.method(console, 'error', () => {});
  for (const shape of [...badShapes, undrawable]) {
    t.mock.method(globalThis, 'fetch', reply(shape));
    const view = fakeView();
    const stop = mount(view);
    await until(() => !view.attrs.has('aria-busy'));
    assert.equal(view.attrs.has('aria-busy'), false);
    assert.ok(view.innerHTML.includes(T.failed) && view.innerHTML.includes('data-retry'));
    stop();
  }
});

test('leaving the page removes the listener and a late reply draws nothing', async t => {
  let answer;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { answer = resolve; }));
  const view = fakeView();
  const stop = mount(view);
  await until(() => answer);
  assert.equal(view.listeners.size, 1);
  stop();
  assert.equal(view.listeners.size, 0);
  const before = view.innerHTML;
  answer(await reply(good)());
  await new Promise(r => setTimeout(r, 30));
  assert.equal(view.innerHTML, before);
});

test('the Facebook note shows only when a card has a Facebook row', () => {
  const row = platform => [{ group: platform + ' · A', n: 5, median: 1 }];
  assert.equal(T.facebookNote, 'Facebook numbers can differ a little between these cards and the last 4 weeks below.');
  assert.ok(!page(videos(5), { byTopic: row('youtube') }).includes(T.facebookNote));
  for (const key of ['byTopic', 'byOpening']) {
    assert.ok(page(videos(5), { [key]: row('facebook') }).includes(T.facebookNote), key);
  }
});

test('the Results link is marked as the current page only on Results', () => {
  const attrs = new Map();
  const link = { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: k => attrs.delete(k) };
  const other = { addEventListener() {} };
  const el = { innerHTML: '', querySelector: sel => sel === '.results-link' ? link : other };
  let onHash;
  const win = { location: { hash: '#/results' }, addEventListener: (name, fn) => { if (name === 'hashchange') onHash = fn; } };
  mountTopBar(el, { doc: other, win });
  assert.equal(attrs.get('aria-current'), 'page');
  win.location.hash = '#/home';
  onHash();
  assert.equal(attrs.has('aria-current'), false);
  win.location.hash = '#/results';
  onHash();
  assert.equal(attrs.get('aria-current'), 'page');
});

test('a platform switch that cannot draw shows the failed state, not a half-switched page', async t => {
  const recent = (i, platform, extra) => ({ ...post(i, platform, 100 + i, 3),
    publishedAt: new Date(Date.now() - 3 * 86400000).toISOString(), ...extra });
  const posts = [...[0, 1, 2, 3, 4].map(i => recent(i, 'youtube')),
    ...[5, 6, 7, 8].map(i => recent(i, 'instagram', { title: { toString: 1, valueOf: 1 } }))];
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', reply({ ...good, posts }));
  const view = fakeView();
  let pressed = false;
  const chip = { dataset: { platform: 'instagram' }, getAttribute: () => 'false', setAttribute: () => { pressed = true; } };
  view.querySelectorAll = () => [chip];
  view.querySelector = () => ({ innerHTML: '' });
  const stop = mount(view);
  await until(() => !view.attrs.has('aria-busy'));
  assert.ok(view.innerHTML.includes('res-week'), 'the first platform draws');
  const [click] = view.listeners;
  click({ target: { closest: sel => sel === '[data-platform]' ? chip : null } });
  assert.ok(view.innerHTML.includes(T.failed));
  assert.equal(pressed, false);
  stop();
});

test('no Image posts link in the v5 top bar: #/posts is not a v5 page, and opening /?ui=2 would change his saved choice of screens', async () => {
  for (const options of [{ needs: 0 }, { imagePosts: true }]) {
    const bar = String(topBarView(options));
    assert.doesNotMatch(bar, /Image posts|href="#\/posts"|ui=2/);
    assert.equal(bar.match(/href="#\/results"/g)?.length, 1, 'the Results link is still there once');
  }
  const { STRINGS } = await import('../public/v5/strings/en.js');
  assert.ok(!('imagePosts' in STRINGS.top), 'the unused word is gone');
});
