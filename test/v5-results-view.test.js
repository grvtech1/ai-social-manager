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
    assert.match(bar, /<a [^>]*href="#\/results"[^>]*>Results<\/a>/);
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
  // 20 newer videos fill the first page of the list, so the bad titles are first drawn by the switch.
  const posts = [...Array.from({ length: 20 }, (_, i) => ({ ...recent(100 + i, 'youtube'), publishedAt: new Date(Date.now() - 86400000).toISOString() })),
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

// ---- Phase 10 E3: "Hook results", drawn text (S1: RED before code) -------------------------------------------
// Test titles start with "RED:" or "guard (green before and after):". The `outcomes` shape is the one assumed in
// test/outcome-cohorts.test.js (groups of rows of cells); only `hookGroup` and `hookCell` below know it.
const KEY_LINE = 'No number means the app has not read it. 0 means it was read and was zero.';
const FOOTER = 'This shows what happened. It does not say why.';
const FORBIDDEN = /\b(?:cohort|audience mode|window\w*|answer-linked|unrecorded|because|caused|winner|better than|best hook|lift|beat)\b/i;
const hookCell = (nRead, value, n = nRead, extra = {}) => ({ n, nRead, value, reason: nRead ? null : 'no_number', ages: [], ...extra });
const missingCell = n => hookCell(0, null, n);
const hookRow = (arm, posts, cells, flag = null) => ({ arm, flag, posts, cells });
const hookGroup = (rows, extra = {}) => ({ platform: 'instagram', windowHours: 72, trial: null, topic: 'concept', band: '30–45s',
  posts: rows.reduce((sum, r) => sum + r.posts, 0), rows, ...extra });
const hookData = (groups, extra = {}) => ({ groups, leftOut: 0, imagePosts: 0, ...extra });
const hookText = (outcomes, posts = videos(5)) => text(page(posts, { outcomes }));
const igCells = (own = {}) => ({ views: hookCell(3, 900, 4), reach: missingCell(4), saved: hookCell(4, 12), shares: hookCell(2, 5, 4),
  follows: hookCell(1, 2, 4), savedPer1000: missingCell(4), ...own });
// One post with both numbers: the only case where the Saves line carries the rate in its own sentence (R1 review, 20 Dec).
const savesOver = (saves, reach) => igCells({ saved: hookCell(1, saves), reach: hookCell(1, reach), savedPer1000: hookCell(1, saves / reach * 1000) });
const igOne = (cells, posts = 4) => hookData([hookGroup([hookRow('owner', posts, cells)])]);
const fbCells = (own = {}) => ({ views: hookCell(1, 100), shares: hookCell(1, 4), follows: hookCell(1, 3),
  reach: { n: 1, nRead: 0, value: null, reason: 'unavailable', ages: [] }, ...own });
const ytCells = () => ({ views: hookCell(1, 500), shares: hookCell(1, 9) });
const rich = hookData([
  hookGroup([hookRow('owner', 4, igCells(), 'payoff_deleted'), hookRow('app', 3, igCells()), hookRow('none', 2, igCells())]),
  hookGroup([hookRow('owner', 1, igCells())], { trial: 'MANUAL' }),
], { leftOut: 3, imagePosts: 2 });

test('guard (green before and after): a summary without `outcomes` draws no Hook results and none of the forbidden words', () => {
  const out = text(page(videos(5)));
  assert.doesNotMatch(out, /Hook results|Saves:|Reach:|Follows:|Shares:/);
  assert.doesNotMatch(out, FORBIDDEN);
});

test('RED: Hook results come after the four-week outcomes, with the key line and the footer once and no forbidden word', () => {
  const pages = [rich, igOne(igCells()), hookData([hookGroup([hookRow('owner', 1, fbCells())], { platform: 'facebook' })]),
    hookData([hookGroup([hookRow('owner', 1, ytCells())], { platform: 'youtube' })])];
  for (const outcomes of pages) {
    const out = hookText(outcomes);
    assert.ok(out.includes('Hook results'), 'the section is not drawn');
    assert.ok(out.indexOf('Hook results') > out.indexOf('about 72 hours after posting'), 'it must follow the four-week outcomes');
    assert.doesNotMatch(out, FORBIDDEN);
  }
  assert.doesNotMatch(hookText(hookData([], { imagePosts: 2 })), FORBIDDEN);
  const out = hookText(rich);
  assert.equal(out.split(KEY_LINE).length - 1, 1);
  assert.equal(out.split(FOOTER).length - 1, 1);
});

test('RED: the three hook rows have their plain names, and a removed answer line is said once and keeps its row', () => {
  const out = hookText(rich);
  for (const label of ['Hook you picked', 'Hook the app picked', 'No hook note']) assert.equal(out.split(label).length - 1, 1, label);
  assert.equal(out.split('The line that answers this hook was removed.').length - 1, 1);
  assert.ok(out.includes('Posts: 4') && out.includes('Posts: 3') && out.includes('Posts: 2'));
});

test('RED: Instagram, reach not read: "Reach: No number yet" and the saves, with no rate sentence', () => {
  const out = hookText(igOne(igCells()));
  assert.ok(out.includes('Posts: 4'));
  // all read: the number alone; some read: the number and how many; none read: "No number yet" (same for every number row)
  assert.ok(out.includes('Views: 900, read for 3 of 4'));
  assert.ok(out.includes('Shares: 5, read for 2 of 4'));
  assert.ok(out.includes('Follows: 2, read for 1 of 4'));
  assert.ok(out.includes('Reach: No number yet'));
  assert.match(out, /Saves: 12(?!, that is|, read for)/);
  assert.ok(!out.includes('for every 1,000 people reached'), 'a rate needs a reach number in the same window');
});

test('guard (green before and after): one post with saves 12 and reach 1,500: the saves rate in the saves sentence and no "No number yet" beside Reach', () => {
  const out = hookText(igOne(savesOver(12, 1500), 1));
  assert.ok(out.includes('Saves: 12, that is 8 for every 1,000 people reached.'));
  assert.ok(!out.includes('Reach: No number yet'));
});

test('guard (green before and after): for one post a rate below 1 says "less than 1", an exact 1 and a rounded 2 say the number, and every rate sentence ends with a full stop', () => {
  const cases = [
    [1, 'Saves: 1, that is less than 1 for every 1,000 people reached.'],
    [3, 'Saves: 3, that is less than 1 for every 1,000 people reached.'],
    [5, 'Saves: 5, that is 1 for every 1,000 people reached.'],
    [8, 'Saves: 8, that is 2 for every 1,000 people reached.'],
  ];
  for (const [saves, sentence] of cases) {
    const out = hookText(igOne(savesOver(saves, 5000), 1));
    assert.ok(out.includes(sentence), `${saves} of 5,000: ${sentence}`);
    assert.doesNotMatch(out, /that is 0 for every/);
  }
  for (const outcomes of [...cases.map(([saves]) => igOne(savesOver(saves, 5000), 1)), igOne(savesOver(12, 1500), 1)]) {
    const ends = [...hookText(outcomes).matchAll(/people reached(.?)/g)].map(m => m[1]);
    assert.ok(ends.length > 0 && ends.every(c => c === '.'), `a rate sentence without a full stop: ${ends}`);
  }
});

test('RED: Facebook draws Views, Shares and Follows, the refusal sentence for Reach, no Saves line and no rate', () => {
  const out = hookText(hookData([hookGroup([hookRow('owner', 1, fbCells())], { platform: 'facebook' })]));
  assert.ok(out.includes('Reach: Facebook no longer gives it for Reels.'));
  assert.ok(!out.includes('Reach: No number yet'), 'a refusal stands alone');
  assert.match(out, /Views: 100/);
  assert.match(out, /Shares: 4/);
  assert.match(out, /Follows: 3/);
  assert.doesNotMatch(out, /Saves/);
  assert.ok(!out.includes('for every 1,000 people reached'));
});

test('RED: Facebook with a typed reach number draws the number, not the refusal sentence', () => {
  const out = hookText(hookData([hookGroup([hookRow('owner', 1, fbCells({ reach: hookCell(1, 900) }))], { platform: 'facebook' })]));
  assert.match(out, /Reach: 900/);
  assert.ok(!out.includes('Facebook no longer gives it for Reels'));
});

test('RED: YouTube draws Views and Shares only: no Reach, Saves or Follows line', () => {
  const out = hookText(hookData([hookGroup([hookRow('owner', 1, ytCells())], { platform: 'youtube' })]));
  assert.match(out, /Views: 500/);
  assert.match(out, /Shares: 9/);
  assert.doesNotMatch(out, /Reach:|Saves:|Follows:/);
});

test('RED: a reading more than 1 h from its target says when it was read; one inside the hour says nothing', () => {
  const edge = igCells({ views: hookCell(2, 300, 2, { ages: [46.8, 97.2] }), saved: hookCell(2, 6, 2, { ages: [72.5, 72] }) });
  const out = hookText(hookData([hookGroup([hookRow('owner', 2, edge)])]));
  assert.ok(out.includes('read at'));
  assert.ok(out.includes('46.8 h') && out.includes('97.2 h'));
  assert.ok(!out.includes('72.5 h'));
});

test('RED: the normal and trial chips show only when trial posts exist, and trial rows are not drawn beside normal ones', () => {
  const normal = hookGroup([hookRow('owner', 4, igCells())]);
  const trial = n => hookGroup([hookRow('owner', n, igCells())], { trial: n === 5 ? 'MANUAL' : 'SS_PERFORMANCE' });
  const both = hookText(hookData([normal, trial(5), trial(6)]));
  assert.ok(both.includes('Normal reels') && both.includes('Trial reels'));
  assert.ok(both.includes('Posts: 4') && !both.includes('Posts: 5') && !both.includes('Posts: 6'));
  const only = hookText(hookData([normal]));
  assert.ok(!only.includes('Normal reels') && !only.includes('Trial reels'));
});

test('RED: the first view is the platform with most posts and the three-day window, with the window chips named', () => {
  const ig = n => hookGroup([hookRow('owner', n, igCells())], { windowHours: n === 9 ? 24 : n === 7 ? 168 : 72 });
  const yt = hookGroup([hookRow('owner', 2, ytCells())], { platform: 'youtube' });
  const out = hookText(hookData([ig(4), ig(9), ig(7), yt]));
  assert.ok(out.includes('Posts: 4'));
  for (const other of ['Posts: 9', 'Posts: 7', 'Posts: 2']) assert.ok(!out.includes(other), `${other} is not the first view`);
  assert.ok(out.includes('First day'));
});

test('RED: when nothing can be compared the top line names the biggest group once; the others carry their own count', () => {
  const some = hookData([
    hookGroup([hookRow('owner', 2, igCells())]),
    hookGroup([hookRow('owner', 1, igCells())], { topic: 'problem_fix', band: '<30s' }),
    hookGroup([hookRow('none', 1, igCells())], { topic: 'news', band: '45s+' }),
  ]);
  const out = hookText(some);
  const line = 'reels on Instagram, 3 days: 2 posts so far. You need 3 of the same kind to compare.';
  assert.equal(out.split(line).length - 1, 1);
  assert.doesNotMatch(out, /Posts: 0|NaN|undefined|null/);
  const enough = hookText(hookData([hookGroup([hookRow('owner', 3, igCells())])]));
  assert.ok(!enough.includes('You need 3 of the same kind to compare.'));
});

// R1 review, 20 Dec: a post with no reading in the chosen age is not counted, so a group of such posts is not drawn at all.
test('RED: a group whose posts have no reading is not drawn: no heading, no "posts so far", no empty numbers', () => {
  const nothing = { views: missingCell(2), reach: missingCell(2), saved: missingCell(2), shares: missingCell(2), follows: missingCell(2), savedPer1000: missingCell(2) };
  const alone = hookText(hookData([hookGroup([hookRow('owner', 2, nothing)])]));
  assert.ok(!alone.includes('Hook results'), 'a section with nothing to show is not drawn');
  assert.doesNotMatch(alone, /posts so far|Posts: |Views:|NaN|undefined|null|Infinity/);
  const mixed = hookText(hookData([hookGroup([hookRow('owner', 4, igCells())]), hookGroup([hookRow('owner', 2, nothing)], { topic: 'news', band: '45s+' })]));
  assert.ok(mixed.includes('Hook results') && mixed.includes('Posts: 4'));
  assert.ok(!mixed.includes('News, over 45 s') && !mixed.includes('Posts: 2'), 'the unread group is drawn');
  assert.ok(hookText(hookData([hookGroup([hookRow('owner', 2, nothing)])], { leftOut: 2 })).includes('2 posts made outside the app are left out.'));
});

test('RED: every number row says all read, some read or none read in the same words', () => {
  const label = { views: 'Views', reach: 'Reach', saved: 'Saves', shares: 'Shares', follows: 'Follows' };
  // a row needs a reading to be drawn, so each metric in turn is the one that is not read
  for (const [metric, name] of Object.entries(label)) {
    const out = hookText(igOne(igCells({ [metric]: missingCell(4) })));
    assert.ok(out.includes(`${name}: No number yet`), name);
  }
  const all = hookText(igOne(igCells({ views: hookCell(4, 1200, 4) })));
  assert.ok(all.includes('Views: 1,200') && !all.includes('Views: 1,200, read for'));
});

test('RED: group headings read "<topic>, <length>"; a video of no known topic type has no group and no "Other topics" heading', () => {
  const some = hookData([
    hookGroup([hookRow('owner', 1, igCells())], { topic: 'news', band: '45s+' }),
    hookGroup([hookRow('owner', 1, igCells())], { topic: 'concept', band: '30–45s' }),
    hookGroup([hookRow('owner', 1, igCells())], { topic: 'problem_fix', band: '<30s' }),
    hookGroup([hookRow('owner', 1, igCells())], { topic: 'news', band: 'unknown' }),
  ]);
  const out = hookText(some);
  for (const heading of ['News, over 45 s', 'How something works, 30 to 45 s', 'Problem → fix, under 30 s', 'News, length not known']) {
    assert.ok(out.includes(heading), heading);
  }
  const unknown = hookText(hookData([hookGroup([hookRow('owner', 1, igCells())], { topic: null, band: '30–45s' }), hookGroup([hookRow('owner', 4, igCells())])]));
  assert.ok(!unknown.includes('Other topics') && unknown.includes('Posts: 4'));
  assert.ok(!unknown.includes('Posts: 1'), 'the null-topic group is drawn');
});

test('RED: posts made outside the app are counted as left out, and image posts get one line', () => {
  const out = hookText(rich);
  assert.equal(out.split('3 posts made outside the app are left out.').length - 1, 1);
  assert.ok(hookText(hookData([hookGroup([hookRow('owner', 1, igCells())])], { leftOut: 1 })).includes('1 post made outside the app is left out.'));
  assert.doesNotMatch(hookText(hookData([hookGroup([hookRow('owner', 1, igCells())])])), /left out/);
  assert.equal(out.split('Image post results are not shown yet.').length - 1, 1);
  const imagesOnly = hookText(hookData([], { imagePosts: 2 }));
  assert.equal(imagesOnly.split('Image post results are not shown yet.').length - 1, 1);
});

// Lead ruling (20 Dec): ONE view-model function applies the rate rule (R9-1). It takes the unrounded rate (saves over reach,
// times 1,000, which the server computes) and returns the whole sentence, full stop included; null when there is no rate.
// A rate of exactly 0 (zero saves) has no sentence: "Saves: 0" says it, and "0 for every 1,000" is never printed.
test('RED: savesRate gives the rate sentence: "less than 1" below 1, else the nearest whole number, a full stop at the end', async () => {
  const { savesRate } = await import('../public/v5/features/results/hooks.model.js');
  const cases = [
    [1 / 5000 * 1000, 'that is less than 1 for every 1,000 people reached.'],
    [3 / 5000 * 1000, 'that is less than 1 for every 1,000 people reached.'],
    [5 / 5000 * 1000, 'that is 1 for every 1,000 people reached.'],
    [8 / 5000 * 1000, 'that is 2 for every 1,000 people reached.'],
    [12 / 1500 * 1000, 'that is 8 for every 1,000 people reached.'],
    [1.5, 'that is 2 for every 1,000 people reached.'],
  ];
  for (const [rate, sentence] of cases) assert.equal(savesRate(rate), sentence, String(rate));
  for (const none of [0, null, undefined, NaN, -1, Infinity]) assert.equal(savesRate(none), null, String(none));
});

// ---- R1 review, 20 Dec: the saves rate is its own line unless ONE post holds both numbers --------------------------------
// The Saves row is the middle of the saves read; the rate is the sum of saves over the sum of reach of the posts with both.
// Two different sets of posts, so they are never joined in one sentence when more than one post is behind them.
const sumOf = list => list.reduce((total, value) => total + value, 0);
const middleOf = list => {
  const sorted = list.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};
/** Instagram cells for posts with these saves and reach (null = not read), the way the server builds them. */
function savesPosts(saves, reach) {
  const n = saves.length;
  const cellOver = values => (values.length ? hookCell(values.length, middleOf(values), n) : missingCell(n));
  const both = saves.map((saved, i) => [saved, reach[i]]).filter(([saved, reached]) => saved !== null && reached !== null && reached > 0);
  const rate = both.length ? hookCell(both.length, sumOf(both.map(([saved]) => saved)) / sumOf(both.map(([, reached]) => reached)) * 1000, n) : missingCell(n);
  return igCells({ saved: cellOver(saves.filter(v => v !== null)), reach: cellOver(reach.filter(v => v !== null)), savedPer1000: rate });
}

test('RED: saves 1, 2 and 30 with reach 1,000 each: Saves is the middle number alone, and the rate is its own line naming 3 posts', () => {
  const out = hookText(igOne(savesPosts([1, 2, 30], [1000, 1000, 1000]), 3));
  assert.match(out, /Saves: 2(?![\d,])/);
  assert.ok(out.includes('3 posts together: 11 saves for every 1,000 people reached.'));
  assert.ok(!out.includes('Saves: 2, that is'), 'the middle saves and the sum rate were joined');
});

test('RED: saves 4, 8 and 100 with reach on the first two posts: Saves is 8 alone, and the rate line names the 2 posts that have both', () => {
  const out = hookText(igOne(savesPosts([4, 8, 100], [1000, 3000, null]), 3));
  assert.match(out, /Saves: 8(?![\d,])/);
  assert.ok(out.includes('2 posts together: 3 saves for every 1,000 people reached.'));
  assert.ok(!out.includes('Saves: 8, that is'));
});

test('RED: the rate line follows the rate rule: below 1 says "less than 1", one post says "1 post", no post with both gives no line, and the line ends with a full stop', () => {
  const below = hookText(igOne(savesPosts([1, 1, 1], [5000, 5000, 5000]), 3));
  assert.ok(below.includes('3 posts together: less than 1 save for every 1,000 people reached.'));
  assert.doesNotMatch(below, /together: 0 /);
  // the noun is singular when the printed rate is "less than 1" or "1"
  const exactlyOne = hookText(igOne(savesPosts([1, 1], [1000, 1000]), 2));
  assert.ok(exactlyOne.includes('2 posts together: 1 save for every 1,000 people reached.'));
  const two = hookText(igOne(savesPosts([2, 2], [1000, 1000]), 2));
  assert.ok(two.includes('2 posts together: 2 saves for every 1,000 people reached.'));
  const one = hookText(igOne(savesPosts([4, 8], [1000, null]), 2));
  assert.ok(one.includes('1 post: 4 saves for every 1,000 people reached.'));
  assert.ok(!one.includes('1 posts'));
  const none = hookText(igOne(savesPosts([4, 8], [null, null]), 2));
  assert.ok(!none.includes('for every 1,000 people reached') && !none.includes('together'), 'a rate line without a post that has both numbers');
  for (const out of [below, exactlyOne, two, one, hookText(igOne(savesPosts([1, 2, 30], [1000, 1000, 1000]), 3))]) {
    const ends = [...out.matchAll(/people reached(.?)/g)].map(m => m[1]);
    assert.ok(ends.length > 0 && ends.every(c => c === '.'), `a rate line without a full stop: ${ends}`);
  }
});

test('RED: savesTogether gives the rate line for k posts with both numbers: "less than 1" below 1, the nearest whole number from 1, "1 post" for one, null when there is no rate or no post', async () => {
  const { savesTogether } = await import('../public/v5/features/results/hooks.model.js');
  assert.equal(savesTogether(11, 3), '3 posts together: 11 saves for every 1,000 people reached.');
  assert.equal(savesTogether(3, 2), '2 posts together: 3 saves for every 1,000 people reached.');
  assert.equal(savesTogether(0.6, 3), '3 posts together: less than 1 save for every 1,000 people reached.');
  assert.equal(savesTogether(1, 2), '2 posts together: 1 save for every 1,000 people reached.');
  assert.equal(savesTogether(1.4, 2), '2 posts together: 1 save for every 1,000 people reached.');
  assert.equal(savesTogether(1.5, 2), '2 posts together: 2 saves for every 1,000 people reached.');
  assert.equal(savesTogether(1.6, 4), '4 posts together: 2 saves for every 1,000 people reached.');
  assert.equal(savesTogether(4, 1), '1 post: 4 saves for every 1,000 people reached.');
  assert.equal(savesTogether(0.2, 1), '1 post: less than 1 save for every 1,000 people reached.');
  assert.equal(savesTogether(1, 1), '1 post: 1 save for every 1,000 people reached.');
  for (const [rate, k] of [[0, 3], [null, 3], [NaN, 3], [-1, 3], [Infinity, 3], [4, 0], [4, null], [4, undefined]]) assert.equal(savesTogether(rate, k), null, `${rate}, ${k}`);
});

// ---- R1 review, 20 Dec: the refusal sentence is for Facebook reach only ---------------------------------------------------
test('RED: the refusal sentence is for Facebook reach only: any other refused cell says "No number yet"', () => {
  const refused = { n: 1, nRead: 0, value: null, reason: 'unavailable', ages: [] };
  const fb = hookText(hookData([hookGroup([hookRow('owner', 1, fbCells({ follows: refused }))], { platform: 'facebook' })]));
  assert.ok(fb.includes('Follows: No number yet'));
  assert.ok(fb.includes('Reach: Facebook no longer gives it for Reels.'), 'the reach refusal is untouched');
  assert.equal(fb.split('no longer gives it').length - 1, 1);
  const ig = hookText(igOne(igCells({ reach: refused, follows: refused }), 2));
  assert.ok(ig.includes('Reach: No number yet') && ig.includes('Follows: No number yet'));
  assert.ok(!ig.includes('no longer gives it') && !ig.includes('does not give it'));
});

// ---- R1 review, 20 Dec: rule 6 is per hook row ----------------------------------------------------------------------------
test('RED: a hook row with fewer than 3 read posts says "Not enough yet." once, after its numbers; a row with 3 does not', () => {
  const out = hookText(hookData([hookGroup([hookRow('owner', 3, igCells()), hookRow('app', 1, igCells())])]));
  assert.equal(out.split('Not enough yet.').length - 1, 1);
  const [ownerPart, appPart] = out.split('Hook the app picked');
  assert.ok(!ownerPart.includes('Not enough yet.'), 'the owner row has 3 posts');
  assert.ok(appPart.includes('Not enough yet.') && appPart.indexOf('Not enough yet.') > appPart.indexOf('Follows:'), 'the app row says it after its numbers');
});

// The chips follow the weekly chip of results.route.js: a button with data-*, aria-pressed, and only its own part redrawn.
function fakeChip(hook, value, pressed = 'false') {
  const attrs = new Map([['aria-pressed', pressed]]);
  return { dataset: { hook, value }, attrs, getAttribute: k => attrs.get(k) ?? null, setAttribute: (k, v) => attrs.set(k, v) };
}
const clickChip = (view, chip) => view.listeners.values().next().value({ target: { closest: sel => (sel === '[data-hook]' ? chip : null) } });
async function mountHooks(t, outcomes, chips) {
  t.mock.method(globalThis, 'fetch', reply({ ...good, posts: videos(5), outcomes }));
  const view = fakeView();
  const body = { innerHTML: '' };
  view.querySelector = sel => (sel === '#res-hooks-body' ? body : null);
  view.querySelectorAll = sel => (sel === '[data-hook]' ? chips : []);
  const stop = mount(view);
  await until(() => !view.attrs.has('aria-busy'));
  return { view, body, stop };
}
const pickGroups = hookData([
  hookGroup([hookRow('owner', 4, igCells())]),
  hookGroup([hookRow('owner', 9, igCells())], { windowHours: 24 }),
  hookGroup([hookRow('owner', 5, igCells())], { trial: 'MANUAL' }),
  hookGroup([hookRow('owner', 2, ytCells())], { platform: 'youtube' }),
  hookGroup([hookRow('owner', 3, ytCells())], { platform: 'youtube', windowHours: 24 }),
]);

test('RED: a platform chip click redraws the hook body for that platform and moves aria-pressed to it', async t => {
  const [ig, yt] = [fakeChip('platform', 'instagram', 'true'), fakeChip('platform', 'youtube')];
  const { view, body, stop } = await mountHooks(t, pickGroups, [ig, yt]);
  assert.ok(view.innerHTML.includes('id="res-hooks-body"'), 'the hook body has its own place');
  clickChip(view, yt);
  assert.ok(body.innerHTML.includes('Posts: 2') && !body.innerHTML.includes('Posts: 4'));
  assert.deepEqual([ig.attrs.get('aria-pressed'), yt.attrs.get('aria-pressed')], ['false', 'true']);
  stop();
});

test('RED: a window chip click redraws the hook body for that age and the next platform click keeps it', async t => {
  const [day, three] = [fakeChip('window', '24'), fakeChip('window', '72', 'true')];
  const yt = fakeChip('platform', 'youtube');
  const { view, body, stop } = await mountHooks(t, pickGroups, [day, three, yt]);
  clickChip(view, day);
  assert.ok(body.innerHTML.includes('Posts: 9') && !body.innerHTML.includes('Posts: 4'));
  assert.deepEqual([day.attrs.get('aria-pressed'), three.attrs.get('aria-pressed')], ['true', 'false']);
  clickChip(view, yt);
  assert.ok(body.innerHTML.includes('Posts: 3') && !body.innerHTML.includes('Posts: 2'), 'the first-day pick stays on YouTube');
  stop();
});

test('RED: the normal and trial chips switch between normal and trial rows, and a platform click goes back to normal', async t => {
  const [trial, normal] = [fakeChip('kind', 'trial'), fakeChip('kind', 'normal', 'true')];
  const yt = fakeChip('platform', 'youtube');
  const { view, body, stop } = await mountHooks(t, pickGroups, [trial, normal, yt]);
  clickChip(view, trial);
  assert.ok(body.innerHTML.includes('Posts: 5') && !body.innerHTML.includes('Posts: 4'));
  clickChip(view, normal);
  assert.ok(body.innerHTML.includes('Posts: 4') && !body.innerHTML.includes('Posts: 5'));
  clickChip(view, trial);
  clickChip(view, yt);
  assert.ok(body.innerHTML.includes('Posts: 2') && !body.innerHTML.includes('Posts: 5'));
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
