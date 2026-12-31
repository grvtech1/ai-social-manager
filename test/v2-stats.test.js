// R4-V2 P6-B3: Stats tells the truth (plan 5.7, "tests first"). Dependency-free: node built-ins only, no DOM.
// - the page opens on "This week" (and ?tab=learning from the old #/learning address still works);
// - every number carries its own sample size n; a lesson is a hint unless both kinds have >= 10 videos and their middle halves do not overlap;
// - views of YouTube, Instagram and Facebook are never added together, and "the best video" names the one platform it is ranked on;
// - a missing number is labelled with its reason (failed, not posted, under 24 h, not in yet), never shown as 0 or blank;
// - no unsupported claim ("real face = 3-6x views" is NOT a rule).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStats, resolveTab, TABS, DEFAULT_TAB, quartiles, MIN_KIND_N, FIRM_N } from '../public/v2/features/stats/stats.model.js';
import { STRINGS } from '../public/v2/strings/en.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-06T09:00:00.000Z');
const SPEAKERS = { face: 'Your face', voice: 'Your voice', ai: 'AI voice', avatar: 'AI avatar', unknown: 'Unknown' };
let k = 0;
// yt / ig: a number = views; null = the post exists but the platform gave no views yet; undefined = not posted there.
const vid = (daysAgo, yt, ig, speaker = 'face', over = {}) => ({
  contentId: `c${++k}`, title: `Video ${k}`, publishedAt: new Date(NOW - daysAgo * DAY).toISOString(), durationS: 30, speaker,
  platforms: { ...(yt !== undefined ? { youtube: { postId: `y${k}`, views: yt } } : {}), ...(ig !== undefined ? { instagram: { postId: `i${k}`, views: ig } } : {}) },
  verdict: { key: 'mixed', text: 'Mixed results.' }, ...over,
});
const why = (videos, rules = { minGroup: 3 }) => ({ videos, median: {}, bySpeaker: [], speakers: SPEAKERS, rules });
const build = (videos, extra = {}) => buildStats(why(videos), { now: NOW, ...extra });

const many = (count, speaker, base, spread = 0) => Array.from({ length: count }, (_, i) => vid(20 + i, base + (i % 5) * spread, 100, speaker));

// ---------- the tabs ----------
test('Stats opens on This week; a wrong ?tab= falls back to it; ?tab=learning (the old #/learning address) works', () => {
  assert.equal(DEFAULT_TAB, 'week');
  assert.equal(TABS[0], 'week');
  assert.equal(resolveTab(undefined), 'week');
  assert.equal(resolveTab('nope'), 'week');
  assert.equal(resolveTab('__proto__'), 'week');
  assert.equal(resolveTab('learning'), 'learning');
  for (const t of TABS) assert.equal(resolveTab(t), t);
});

// ---------- counts and the sample size ----------
test('an empty history is "empty", with one plain sentence and no numbers invented', () => {
  const s = build([]);
  assert.equal(s.status, 'empty');
  assert.equal(s.n, 0);
  assert.equal(s.week.best, null);
  assert.equal(s.lesson.kind, 'none');
});

test('n counts every published video; withNumbers counts only those with views from a platform', () => {
  const s = build([vid(3, 100, 5), vid(4, null, 10), vid(5, 0, undefined), vid(0.5, null, undefined), vid(6, undefined, null)]);
  assert.equal(s.n, 5);
  assert.equal(s.withNumbers, 3, 'views 100, 10 and a real 0; a null is not a number');
  assert.match(s.summary, /3 of 5/);
});

test('a due count is told only when it is known', () => {
  assert.doesNotMatch(build([vid(3, 100)]).summary, /due/i);
  assert.match(build([vid(3, 100)], { due: 2 }).summary, /2 check-ins are due/);
  assert.match(build([vid(3, 100)], { due: 1 }).summary, /1 check-in is due/);
});

// ---------- best of the week ----------
test('best in the last 7 days is ranked on one platform: YouTube first; older videos are not in the week', () => {
  const week = [vid(1, 300), vid(2, 900), vid(6, 500), vid(9, 99_999)];
  const s = build(week);
  assert.equal(s.week.count, 3);
  assert.equal(s.week.best.views, 900);
  assert.equal(s.week.best.platform, 'youtube');
  assert.equal(s.week.best.id, week[1].contentId);
  assert.equal(s.week.best.days, 2);
});

test('views of two platforms are never added: a huge Instagram number does not beat a better YouTube video', () => {
  const a = vid(1, 100, 9_000);
  const b = vid(2, 200, 5);
  const s = build([a, b]);
  assert.equal(s.week.best.id, b.contentId);
  assert.equal(s.week.best.views, 200);
});

test('with no YouTube number in the week it falls back to Instagram, then Facebook, and says which', () => {
  const s = build([vid(1, undefined, 700), vid(2, undefined, 400)]);
  assert.equal(s.week.best.platform, 'instagram');
  assert.equal(s.week.best.views, 700);
  const f = build([{ ...vid(1, undefined, undefined), platforms: { facebook: { views: 55 } } }]);
  assert.equal(f.week.best.platform, 'facebook');
});

test('nothing from the last 7 days has numbers: no best video, and it says so', () => {
  const s = build([vid(10, 500), vid(2, null, null)]);
  assert.equal(s.week.best, null);
  assert.ok(s.week.none, 'a plain sentence for the empty card');
});

test('the best video carries the server verdict for its opening, in its own words', () => {
  const s = build([vid(1, 400, 1, 'face', { verdict: { key: 'good', text: 'People stayed and watched.' } })]);
  assert.equal(s.week.best.verdict, 'People stayed and watched.');
});

// ---------- the lesson ----------
test('too few videos per kind: no comparison, and the sample size is printed', () => {
  const s = build([...many(2, 'face', 1000), ...many(5, 'ai', 800)]);
  assert.equal(s.lesson.kind, 'none');
  assert.match(s.lesson.text, /Too few/);
  assert.match(s.lesson.text, /\b7 videos with YouTube numbers\b/, 'how many videos have YouTube numbers, in plain words');
  assert.doesNotMatch(s.lesson.text, /\(n |\bn \d/);
});

test('two kinds with overlapping middle halves say it is too early to tell, with how many videos each typical value is from', () => {
  const s = build([...many(5, 'face', 1000, 100), ...many(5, 'ai', 900, 100)]);
  assert.equal(s.lesson.kind, 'hint');
  assert.match(s.lesson.text, /too early to tell which does better/);
  assert.match(s.lesson.text, /Your face/);
  assert.match(s.lesson.text, /AI voice/);
  assert.equal([...s.lesson.text.matchAll(/\(5 videos\)/g)].length, 2, 'the number of videos is printed for each kind');
  assert.match(s.lesson.text, /a typical video gets [\d,]+ YouTube views/);
  assert.doesNotMatch(s.lesson.text, /median|\(n /i);
  assert.deepEqual(s.lesson.groups.map((g) => g.n), [5, 5]);
});

test('a clear gap is told as a gap only when BOTH kinds have 10 or more videos', () => {
  const firm = build([...many(10, 'face', 5000, 10), ...many(10, 'ai', 500, 10)]);
  assert.equal(firm.lesson.kind, 'gap');
  assert.match(firm.lesson.text, /bigger than the usual spread/);
  const nine = build([...many(9, 'face', 5000, 10), ...many(9, 'ai', 500, 10)]);
  assert.equal(nine.lesson.kind, 'hint', 'nine is still a rough guide');
  assert.equal(FIRM_N, 10);
  assert.equal(MIN_KIND_N, 3);
});

test('the lesson never claims what the numbers cannot: no multiples, no cause, no "always"', () => {
  const sets = [
    build([...many(10, 'face', 5000, 10), ...many(10, 'ai', 500, 10)]),
    build([...many(5, 'face', 1000, 100), ...many(5, 'ai', 900, 100)]),
    build([...many(2, 'face', 1000), ...many(5, 'ai', 800)]),
    build([vid(1, 10)]),
    build([]),
  ];
  for (const s of sets) {
    const said = `${s.lesson.text} ${s.summary}`;
    assert.doesNotMatch(said, /\b\d+\s*(?:-|to|–)\s*\d+\s*x\b|\b\d+(?:\.\d+)?x\b/i, said);
    assert.doesNotMatch(said, /\b(always|never fails|because|proves?|guarantee[sd]?|caused?|will get|real face)\b/i, said);
  }
});

test('the lesson is built only from the kinds the server named; an unknown kind is its own group, not "face"', () => {
  const s = build([...many(5, 'unknown', 700), ...many(5, 'face', 900)]);
  const labels = s.lesson.groups.map((g) => g.label).sort();
  assert.deepEqual(labels, ['Unknown', 'Your face']);
});

test('quartiles: the middle half of a small list, null under 4 values', () => {
  assert.deepEqual(quartiles([1, 2, 3, 4, 5, 6, 7, 8]), { q1: 2.75, q3: 6.25 });
  assert.equal(quartiles([1, 2, 3]), null);
});

// ---------- missing numbers are labelled ----------
test('every missing cell has a reason: failed, not posted, under 24 h, not in yet', () => {
  const failedOne = vid(5, undefined, 10);
  const s = build([failedOne, vid(5, 20, undefined), vid(0.4, null, null), vid(5, null, 1)], { failed: [`${failedOne.contentId}:youtube`] });
  const byId = Object.fromEntries(s.rows.map((r) => [r.id, r]));
  assert.equal(byId[failedOne.contentId].cells.youtube.note, 'failed');
  assert.equal(byId[failedOne.contentId].cells.youtube.value, null);
  const rows = s.rows;
  const notes = rows.flatMap((r) => Object.values(r.cells)).filter((c) => c.value === null).map((c) => c.note);
  assert.ok(notes.every(Boolean), 'no missing cell without a reason');
  assert.ok(notes.includes('not posted') && notes.includes('under 24 h') && notes.includes('not in yet') && notes.includes('failed'));
});

test('a real zero is a number, not a missing value', () => {
  const s = build([vid(5, 0, undefined)]);
  assert.equal(s.rows[0].cells.youtube.value, 0);
  assert.equal(s.rows[0].cells.youtube.note, null);
});

// ---------- rows and chart data ----------
test('the table lists every published video, newest first, with who spoke and days since posting', () => {
  const s = build([vid(9, 1), vid(2, 2), vid(5, 3)]);
  assert.deepEqual(s.rows.map((r) => r.days), [2, 5, 9]);
  assert.equal(s.rows[0].who, 'Your face');
  assert.equal(s.rows.length, s.n, 'the table and the count agree');
});

test('a Hinglish title is tagged for screen readers in the rows', () => {
  const s = build([vid(2, 5, undefined, 'face', { title: 'Gemini mein Gmail search' }), vid(3, 5, undefined, 'face', { title: 'Gemini can search Gmail' })]);
  assert.deepEqual(s.rows.map((r) => r.lang), ['hi-Latn', '']);
});

test('the bar chart takes the newest 12 videos that have a number; the strip takes the YouTube numbers by kind', () => {
  const s = build([...Array.from({ length: 15 }, (_, i) => vid(i + 1, 100 + i, 10)), vid(0.2, null, null)]);
  assert.equal(s.bars.length, 12);
  assert.equal(s.bars[0].values.youtube, 100, 'newest first');
  assert.ok(s.bars.every((b) => b.values.youtube !== null || b.values.instagram !== null));
  assert.equal(s.strip.reduce((sum, g) => sum + g.n, 0), 15);
  assert.ok(s.strip.every((g) => g.median !== null && g.n >= 1));
});

test('the words come from the strings file (block `stats`), in plain English', () => {
  const T = STRINGS.stats;
  assert.ok(T && T.title === 'Stats');
  for (const key of ['week', 'lesson', 'summary', 'tabs', 'chart', 'table', 'missing']) assert.ok(T[key], `stats.${key} exists`);
});

// ---------- the data calls ----------
const { loadStats, failedUploads } = await import('../public/v2/features/stats/stats.api.js');
const { buildVideos } = await import('../public/v2/shared/status-model.js');

test('failedUploads lists "<content id>:<platform>" for every upload that failed, from the shared video list', () => {
  const videos = buildVideos({
    items: [{ id: 'c1', title: 'A', state: 'published', updated_at: '2026-11-02T10:00:00.000Z', current_version_id: 'v', targetPlatforms: ['youtube', 'instagram'] }, { id: 'c2', title: 'B', state: 'published', updated_at: '2026-11-02T10:00:00.000Z', current_version_id: 'v', targetPlatforms: ['youtube'] }],
    posts: [{ id: 'p1', content_id: 'c1', platform: 'youtube', state: 'failed', version_id: 'v', last_error: 'x', updated_at: '2026-11-02T10:00:00.000Z' }, { id: 'p2', content_id: 'c2', platform: 'youtube', state: 'published', version_id: 'v', updated_at: '2026-11-02T10:00:00.000Z' }],
  });
  assert.deepEqual(failedUploads(videos), ['c1:youtube']);
  assert.deepEqual(failedUploads(undefined), []);
});

test('loadStats asks for the numbers and the due list once each, and a missing due list or shared load never blanks the page', async () => {
  const calls = [];
  const appData = { load: async () => { throw new Error('later'); }, store: { get: () => ({ snapshot: null }) } };
  const fake = async (m, p) => { calls.push(`${m} ${p}`); if (p.endsWith('/due')) throw new Error('no due'); return why([vid(2, 100)]); };
  const out = await loadStats({ appData, ask: (key, fetcher) => fetcher(), api: fake, now: NOW });
  assert.deepEqual(calls.sort(), ['GET /api/analytics/due', 'GET /api/analytics/why-views']);
  assert.equal(out.n, 1);
  assert.doesNotMatch(out.summary, /due/i, 'an unknown due count is not told');
  await assert.rejects(loadStats({ appData, ask: (k, f) => f(), api: async () => { throw new Error('offline'); }, now: NOW }), /offline/);
});

// ---------- fix round: the charts of a page that is attached AFTER it was drawn (a direct open of #/stats?tab=videos) ----------
globalThis.document ??= { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { drawCharts, watchCharts } = await import('../public/v2/features/stats/stats.view.js');
const fakeBox = (kind, width) => ({ clientWidth: width, dataset: {}, innerHTML: '', getAttribute: () => kind });
const fakeRoot = (...boxes) => ({ querySelectorAll: () => boxes });
const SHOWN = { bars: [{ id: 'a', title: 'A', lang: '', values: { youtube: 5, instagram: 6 }, reasons: {} }], strip: [{ key: 'face', label: 'Your face', values: [1, 2], n: 2, median: 1.5, q1: null, q3: null }] };

test('charts in a page that is not attached yet (width 0) wait, and draw once there is a width', () => {
  const bars = fakeBox('bars', 0);
  const strip = fakeBox('strip', 0);
  const root = fakeRoot(bars, strip);
  assert.equal(drawCharts(root, SHOWN), 2, 'two boxes are waiting for a width');
  assert.equal(bars.innerHTML, '');
  bars.clientWidth = 700; strip.clientWidth = 700;
  assert.equal(drawCharts(root, SHOWN), 0, 'nothing waits any more');
  assert.match(bars.innerHTML, /<svg[^>]*viewBox="0 -4 700 /);
  assert.match(strip.innerHTML, /<svg/);
});

test('a chart is drawn again only when its width changed', () => {
  const box = fakeBox('bars', 700);
  const root = fakeRoot(box);
  drawCharts(root, SHOWN);
  box.innerHTML = 'MARK';
  drawCharts(root, SHOWN);
  assert.equal(box.innerHTML, 'MARK', 'same width: left alone');
  box.clientWidth = 360;
  drawCharts(root, SHOWN);
  assert.match(box.innerHTML, /data-layout="narrow"/);
});

test('watchCharts redraws when the page gets its size (ResizeObserver), once per notice, and stops on request', () => {
  let callback = null; let observed = null; let disconnected = false;
  class FakeObserver { constructor(cb) { callback = cb; } observe(el) { observed = el; } disconnect() { disconnected = true; } }
  const win = { ResizeObserver: FakeObserver, requestAnimationFrame: (fn) => fn() };
  let drawn = 0;
  const host = {};
  const watch = watchCharts({ host, win, redraw: () => { drawn += 1; } });
  assert.equal(observed, host);
  callback(); callback();
  assert.equal(drawn, 2);
  watch.stop();
  assert.equal(disconnected, true);
});

test('without ResizeObserver the window resize event is used, and removed on stop', () => {
  const listeners = new Set();
  const win = { addEventListener: (n, fn) => { if (n === 'resize') listeners.add(fn); }, removeEventListener: (n, fn) => listeners.delete(fn) };
  let drawn = 0;
  const watch = watchCharts({ host: {}, win, redraw: () => { drawn += 1; } });
  assert.equal(listeners.size, 1);
  [...listeners][0]();
  assert.equal(drawn, 1);
  watch.stop();
  assert.equal(listeners.size, 0);
});

test('the old Check-ins page keeps no second heading and no second set of tabs (removed, not hidden)', async () => {
  const { dropDuplicateHeading } = await import('../public/v2/features/stats/stats.view.js');
  const removed = [];
  const host = { querySelectorAll: (sel) => { assert.match(sel, /\.view-head/); assert.match(sel, /#a-outer-tabs/); return [{ remove: () => removed.push('a') }, { remove: () => removed.push('b') }]; } };
  dropDuplicateHeading(host);
  assert.deepEqual(removed, ['a', 'b']);
});

// ---------- fix round: one count of "published" (P4-B3 DEFINITIONS.live), and a lesson that says what it left out ----------
// his data: 18 live videos, with YouTube numbers: AI voice 11, your face 6, your voice 1
const his = () => [...Array.from({ length: 11 }, (_, i) => vid(1 + i, 500 + i * 10, 100, 'ai')), ...Array.from({ length: 6 }, (_, i) => vid(2 + i, 800 + i * 10, 100, 'face')), vid(3, 26, 100, 'voice')];

test('the lesson says how many of the published videos it used and that small kinds are left out', () => {
  const s = buildStats(why(his()), { now: NOW, published: 18 });
  assert.equal(s.lesson.kind === 'none', false);
  assert.match(s.lesson.text, /From 17 of 18 published videos\./);
  assert.match(s.lesson.text, /Kinds with fewer than 3 videos are left out\./);
  assert.doesNotMatch(s.lesson.text, /From 17 videos/);
});

test('the shared published count is the denominator; without it Stats uses its own list', () => {
  assert.match(buildStats(why(his()), { now: NOW, published: 18 }).summary, /^18 of 18 published videos have numbers\./);
  assert.match(buildStats(why(his()), { now: NOW }).summary, /^18 of 18 published videos have numbers\./);
  assert.match(buildStats(why(his().slice(1)), { now: NOW, published: 18 }).summary, /^17 of 18 published videos have numbers\./, 'a shorter Stats list is shown, not hidden');
  assert.match(buildStats(why(his().slice(1)), { now: NOW, published: 18 }).lesson.text, /From 16 of 18 published videos\./);
});

test('the lesson sentence uses the server\'s minimum per kind, and says nothing about a minimum of 1', () => {
  const s = buildStats({ ...why(his()), rules: { minGroup: 5 } }, { now: NOW, published: 18 });
  assert.match(s.lesson.text, /fewer than 5 videos are left out/);
  const one = buildStats({ ...why(his()), rules: { minGroup: 1 } }, { now: NOW, published: 18 });
  assert.doesNotMatch(one.lesson.text, /left out/);
});

test('loadStats hands the shared live count to buildStats', async () => {
  const appData = { load: async () => {}, store: { get: () => ({ snapshot: { videos: [], live: 18 } }) } };
  const out = await loadStats({ appData, ask: (k, f) => f(), api: async (m, p) => (p.endsWith('/due') ? [] : why(his().slice(1))), now: NOW });
  assert.match(out.summary, /^17 of 18 published videos have numbers\./);
});
