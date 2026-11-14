// v2 Videos fix (9 Nov): the list shows the real picture of every video, the newest first, with the topic under the title.
// The owner: "I am not able to see the videos, and recent videos do not show first". Dependency-free (node built-ins + the fake DOM of
// test/v2-fake-dom.mjs, which lib.js needs when it loads). A fixture of 72 videos where an OLD video was posted an hour ago: it must be first.
// The status model and its numbers must not move: the chips and the list read the same snapshot as Today and the badge.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-recent.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const core = await import('../public/v2/shared/status-model.js');
const api = await import('../public/v2/features/videos/videos.api.js');
const listView = await import('../public/v2/features/videos/list.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const S = (x) => String(x);

// ---------- a fixture of 72 videos (the server rows of GET /api/content with the list extras) ----------
const NOW = Date.parse('2026-11-09T12:00:00Z');
const TZ = 'Asia/Kolkata';
const HOUR = 3_600_000;
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
function fixture() {
  const items = [];
  const posts = [];
  let n = 0;
  const add = (state, { ageDays, cover = true, topic, rendered = true, posted = null, failedIg = false, scheduledIn = null } = {}) => {
    n += 1;
    const id = `c${n}`;
    const created = NOW - ageDays * DAY;
    items.push({
      id, title: `Video ${n}`, state, created_at: iso(created), updated_at: iso(created + 2 * HOUR), current_version_id: `v${n}`, target_platforms_json: '["youtube","instagram"]',
      coverUrl: rendered && cover ? `/files/media/${id}/cover.png` : null, renderedAt: rendered ? iso(created + HOUR) : null, topic: topic ?? null,
    });
    if (posted !== null) posts.push({ id: `p${posts.length}`, content_id: id, platform: 'youtube', state: 'published', version_id: `v${n}`, published_at: iso(NOW - posted), updated_at: iso(NOW - posted) });
    if (failedIg) posts.push({ id: `p${posts.length}`, content_id: id, platform: 'instagram', state: 'failed', last_error: 'upload went wrong', version_id: `v${n}`, updated_at: iso(NOW - DAY) });
    if (scheduledIn !== null) posts.push({ id: `p${posts.length}`, content_id: id, platform: 'youtube', state: 'scheduled', version_id: `v${n}`, scheduled_at: iso(NOW + scheduledIn), updated_at: iso(NOW - HOUR) });
    return id;
  };
  for (let i = 0; i < 8; i += 1) add('idea', { ageDays: 1 + i, rendered: false });
  for (let i = 0; i < 20; i += 1) add('scripted', { ageDays: 2 + i * 1.5, rendered: false, topic: i % 3 === 0 ? `Topic line ${i}` : undefined });
  for (let i = 0; i < 10; i += 1) add('review_required', { ageDays: 3 + i * 2, topic: i === 0 ? 'Video 29' : undefined });
  for (let i = 0; i < 6; i += 1) add('approved', { ageDays: 4 + i * 3 });
  for (let i = 0; i < 3; i += 1) add('scheduled', { ageDays: 5 + i, scheduledIn: (i + 1) * DAY });
  for (let i = 0; i < 24; i += 1) add('published', { ageDays: 6 + i * 2, posted: (5 + i * 2) * DAY, cover: i % 5 !== 4, failedIg: i < 2, topic: i === 3 ? 'Hackers disrupt refrigeration systems' : undefined });
  const oldButJustPosted = add('published', { ageDays: 40, posted: HOUR, topic: 'Open source vs open weights' }); // c72
  return { items, posts, oldButJustPosted };
}
const build = (f = fixture()) => core.buildVideos({ items: f.items, posts: f.posts, jobs: [] });
const snap = (videos) => core.snapshot({ videos, overview: { alerts: [] } });

// ---------- the data core carries the picture, the dates and the topic; the numbers do not move ----------
test('toVideo carries createdAt, renderedAt, a /files/ cover and the topic; any other cover address is dropped', () => {
  const v = core.toVideo({ id: 'a', title: 'A', state: 'approved', created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', coverUrl: '/files/media/a/cover.png', renderedAt: '2026-11-01T11:00:00Z', topic: 'Why A' });
  assert.equal(v.createdAt, '2026-11-01T10:00:00Z');
  assert.equal(v.renderedAt, '2026-11-01T11:00:00Z');
  assert.equal(v.coverUrl, '/files/media/a/cover.png');
  assert.equal(v.topic, 'Why A');
  assert.equal(Object.isFrozen(v), true);
  for (const bad of ['javascript:alert(1)', 'https://evil.example/x.png', '/files/../app.db', '/api/x', '/files/a b.png', '/files/a".png', 42, null]) {
    assert.equal(core.toVideo({ id: 'b', title: 'B', state: 'idea', coverUrl: bad }).coverUrl, null, String(bad));
  }
  const bare = core.toVideo({ id: 'c', title: 'C', state: 'idea' });
  assert.deepEqual([bare.createdAt, bare.renderedAt, bare.coverUrl, bare.topic], ['', null, null, '']);
});

test('cross-check: the extras change no number (total, listed, live, needs you, the partition) and the chips say the snapshot numbers', () => {
  const f = fixture();
  const withExtras = snap(build(f));
  const plain = snap(core.buildVideos({ items: f.items.map(({ coverUrl, renderedAt, topic, created_at, ...rest }) => rest), posts: f.posts, jobs: [] }));
  const nums = (s) => [s.total, s.listed, s.live, s.needsYou, s.liveShelf, s.liveNeedsYou, JSON.stringify(s.parts), JSON.stringify(s.counts)];
  assert.deepEqual(nums(withExtras), nums(plain));
  assert.deepEqual([withExtras.total, withExtras.listed, withExtras.ideas, withExtras.live, withExtras.needsYou], [72, 64, 8, 25, 38]);
  assert.deepEqual({ ...api.chipCounts(withExtras) }, { all: 64, needs: 38, working: 0, scheduled: 3, live: 25 });
});

// ---------- recent first ----------
test('recentAt is the newest of created, last render and last post; without any of them the last change', () => {
  const v = (extra, posts = []) => core.toVideo({ id: 'x', title: 'X', state: 'published', updated_at: '2026-01-05T00:00:00Z', ...extra }, { posts });
  assert.equal(api.recentAt(v({ created_at: '2026-11-01T00:00:00Z' })), Date.parse('2026-11-01T00:00:00Z'));
  assert.equal(api.recentAt(v({ created_at: '2026-11-01T00:00:00Z', renderedAt: '2026-11-03T00:00:00Z' })), Date.parse('2026-11-03T00:00:00Z'));
  const post = { id: 'p', content_id: 'x', platform: 'youtube', state: 'published', published_at: '2026-11-08T10:00:00Z', updated_at: '2026-11-08T10:00:00Z' };
  assert.equal(api.recentAt(v({ created_at: '2026-10-01T00:00:00Z', renderedAt: '2026-10-02T00:00:00Z' }, [post])), Date.parse('2026-11-08T10:00:00Z'));
  assert.equal(api.recentAt(v({})), Date.parse('2026-01-05T00:00:00Z'));
});

test('the Newest list holds every listed video (the snapshot number), newest first; an old video posted an hour ago is first', () => {
  const f = fixture();
  const videos = build(f);
  const list = api.recentVideos(videos);
  assert.equal(list.length, snap(videos).listed, 'the same number as the header and Today');
  assert.equal(list.some((v) => core.frameOf(v) === 'idea'), false, 'ideas stay on the Ideas page');
  const at = list.map(api.recentAt);
  assert.deepEqual(at, [...at].sort((a, b) => b - a), 'never an older video above a newer one');
  assert.equal(list[0].id, f.oldButJustPosted);
  assert.equal(api.recentVideos(videos, { stage: 'idea' }).length, 8, "the strip's Idea frame still lists the ideas");
});

test('the chips filter the Newest list by the snapshot sets: Needs you = needsYou(), Live = the Live frame; still newest first', () => {
  const videos = build();
  const s = snap(videos);
  const needs = api.recentVideos(videos, { show: 'needs' });
  assert.deepEqual(new Set(needs.map((v) => v.id)), new Set(s.needsYouIds));
  const live = api.recentVideos(videos, { show: 'live' });
  assert.equal(live.length, s.live);
  assert.equal(api.recentVideos(videos, { show: 'scheduled' }).length, s.counts.scheduled);
  for (const l of [needs, live]) { const at = l.map(api.recentAt); assert.deepEqual(at, [...at].sort((a, b) => b - a)); }
});

test('search matches the title or the topic, any case', () => {
  const videos = build();
  assert.deepEqual(api.recentVideos(videos, { query: '  REFRIGERATION ' }).map((v) => v.title), ['Video 51']);
  assert.equal(api.recentVideos(videos, { query: 'video 7' }).every((v) => /video 7/i.test(v.title)), true);
});

test('recentPlan: the phone shows the 15 newest, a wide screen 40, then "Show N older"; a search or a filter never hides a row', () => {
  const list = api.recentVideos(build());
  assert.deepEqual([api.recentPlan(list, { phone: true }).rows.length, api.recentPlan(list, { phone: true }).hidden], [15, 49]);
  assert.deepEqual([api.recentPlan(list, { phone: false }).rows.length, api.recentPlan(list, { phone: false }).hidden], [40, 24]);
  assert.equal(api.recentPlan(list, { phone: true, showAll: true }).rows.length, 64);
  assert.equal(api.recentPlan(list, { phone: true, filtered: true }).rows.length, 64);
  assert.deepEqual(api.recentPlan(list, { phone: true }).rows.map((v) => v.id), list.slice(0, 15).map((v) => v.id), 'the hidden ones are the oldest');
});

// ---------- the row: date, topic, platforms ----------
test('rowDate: Posted today / yesterday / 3 Nov (a year when not this one), Created for a video not posted, the time for a scheduled one, the failure for a fix', () => {
  const ctx = { now: NOW, tz: TZ };
  const pub = (ms, extra = {}) => core.toVideo({ id: 'p', title: 'P', state: 'published', created_at: '2025-01-01T00:00:00Z', ...extra }, { posts: [{ id: 'q', content_id: 'p', platform: 'youtube', state: 'published', published_at: iso(ms), updated_at: iso(ms) }] });
  assert.equal(api.rowDate(pub(NOW - HOUR), ctx), 'Posted today');
  assert.equal(api.rowDate(pub(NOW - DAY), ctx), 'Posted yesterday');
  assert.equal(api.rowDate(pub(Date.parse('2026-11-03T10:00:00Z')), ctx), 'Posted 3 Nov');
  assert.equal(api.rowDate(pub(Date.parse('2025-10-03T10:00:00Z')), ctx), 'Posted 3 Oct 2025');
  assert.equal(api.rowDate(core.toVideo({ id: 'r', title: 'R', state: 'review_required', created_at: '2026-11-07T10:00:00Z' }), ctx), 'Created 7 Nov');
  const sched = core.toVideo({ id: 's', title: 'S', state: 'scheduled', created_at: '2026-11-07T10:00:00Z' }, { posts: [{ id: 'q', content_id: 's', platform: 'youtube', state: 'scheduled', scheduled_at: iso(NOW + DAY), updated_at: iso(NOW) }] });
  assert.match(api.rowDate(sched, ctx), /^Goes out tomorrow, \d{1,2}:\d{2} (AM|PM)$/);
  const failed = core.toVideo({ id: 'f', title: 'F', state: 'published', created_at: '2026-11-07T10:00:00Z' }, { posts: [{ id: 'a', content_id: 'f', platform: 'youtube', state: 'published', published_at: iso(NOW - DAY), updated_at: iso(NOW - DAY) }, { id: 'b', content_id: 'f', platform: 'instagram', state: 'failed', last_error: 'x', updated_at: iso(NOW) }] });
  assert.equal(api.rowDate(failed, ctx), 'Instagram upload failed');
});

test('topicLine: the topic only when it says something the title does not', () => {
  const t = (title, topic) => api.topicLine(core.toVideo({ id: 't', title, state: 'idea', topic }));
  assert.equal(t('Supermarket Freezer Hack | Europe Mein 50C', 'Hackers disrupt refrigeration systems'), 'Hackers disrupt refrigeration systems');
  assert.equal(t('Grok releases the first seven minutes', 'Grok releases the first seven minutes'), '');
  assert.equal(t('Grok releases the first seven minutes of its film', 'grok releases the first seven minutes'), '', 'the title already says it');
  assert.equal(t('Ask AI in English?', 'Ask AI in English'), '');
  assert.equal(t('A title', ''), '');
});

test('livePlatforms: the platforms that have the video, in a fixed order', () => {
  const post = (platform, state) => ({ id: platform, content_id: 'x', platform, state, published_at: state === 'published' ? iso(NOW) : null, updated_at: iso(NOW) });
  const v = core.toVideo({ id: 'x', title: 'X', state: 'published' }, { posts: [post('instagram', 'published'), post('facebook', 'failed'), post('youtube', 'published')] });
  assert.deepEqual(api.livePlatforms(v), ['youtube', 'instagram']);
});

// ---------- the markup ----------
const rowsOf = (markup) => [...S(markup).matchAll(/<a class="vrow"[^>]*data-jk="([^"]+)"[\s\S]*?<\/a>/g)].map((m) => ({ id: m[1], html: m[0] }));

test('renderRecent: every row shows its picture (lazy, async, sized, alt = the title) or a calm placeholder only when there is no file', () => {
  const f = fixture();
  const videos = build(f);
  const out = listView.renderRecent({ videos, phone: false, now: NOW, tz: TZ });
  const rows = rowsOf(out.html);
  assert.equal(rows.length, 40);
  assert.deepEqual(out.ids, rows.map((r) => r.id), 'J and K walk the rows on screen, in order');
  assert.equal(out.total, 64);
  const byId = new Map(videos.map((v) => [v.id, v]));
  for (const r of rows) {
    const v = byId.get(r.id);
    if (v.coverUrl) {
      assert.match(r.html, new RegExp(`<img src="${v.coverUrl.replace(/[/.]/g, '\\$&')}" alt="${v.title}" width="54" height="96" loading="lazy" decoding="async">`), r.id);
      assert.doesNotMatch(r.html, /vthumb-none/);
    } else {
      assert.doesNotMatch(r.html, /<img/, `${r.id} has no picture file`);
      assert.match(r.html, /<span class="vthumb vthumb-none" aria-hidden="true">/);
    }
    assert.doesNotMatch(r.html, /class="poster/, 'no typographic stand-in any more');
  }
  assert.equal(rows[0].id, f.oldButJustPosted);
  assert.match(rows[0].html, /<span class="row-topic">Open source vs open weights<\/span>/);
  assert.match(rows[0].html, /Posted today/);
  assert.match(rows[0].html, /<span class="vplats"><span class="u-sr-only">On YouTube<\/span><span class="vplat" aria-hidden="true">YT<\/span><\/span>/);
});

test('chipsHtml: the chips say the snapshot numbers, the current one is marked, and a filter keeps "All" one tap away', () => {
  const videos = build();
  const counts = api.chipCounts(snap(videos));
  const all = S(listView.chipsHtml(counts));
  assert.match(all, /<nav class="vchips" aria-label="Show">/);
  assert.match(all, /<a class="vchip" href="#\/videos" aria-current="true">All <span class="mono">64<\/span><\/a>/);
  assert.match(all, /<a class="vchip" href="#\/videos\?show=needs"><span class="dotk" aria-hidden="true"><\/span>Needs you <span class="mono">38<\/span><\/a>/);
  assert.match(all, /<a class="vchip" href="#\/videos\?show=live">Live <span class="mono">25<\/span><\/a>/);
  assert.match(all, /<a class="vchip" href="#\/videos\?show=scheduled">Scheduled <span class="mono">3<\/span><\/a>/);
  assert.doesNotMatch(all, /show=working/, 'a chip with 0 videos is not drawn');
  assert.match(S(listView.chipsHtml(counts, { show: 'needs' })), /<a class="vchip" href="#\/videos\?show=needs" aria-current="true">/);
  assert.doesNotMatch(S(listView.chipsHtml(counts, { stage: 'review' })), /aria-current/, 'a strip frame from Today: no chip is current, the filter chip says it');
  const needs = listView.renderRecent({ videos, show: 'needs', phone: true, now: NOW, tz: TZ });
  assert.doesNotMatch(S(needs.html), /vchip/, 'the chips are drawn above the list (#vfilter): the only aria-current in the list is the chosen row');
  assert.equal(rowsOf(needs.html).length, 38, 'a chip is a filter: nothing is hidden behind "Show older"');
});

test('renderRecent: the phone shows 15 and a "Show older" button; a search that finds nothing offers Clear search; no videos at all offers New video', () => {
  const videos = build();
  const counts = api.chipCounts(snap(videos));
  const phone = S(listView.renderRecent({ videos, counts, phone: true, now: NOW, tz: TZ }).html);
  assert.equal(rowsOf(phone).length, 15);
  assert.match(phone, /<p class="more-row"><span>49 older videos<\/span><button[^>]*data-action="all-recent"[^>]*>Show them<\/button><\/p>/);
  assert.match(S(listView.renderRecent({ videos, counts, query: 'zzz', now: NOW, tz: TZ }).html), /No video matches &quot;zzz&quot;\.[\s\S]*data-action="clear-search"/);
  assert.match(S(listView.renderRecent({ videos: [], now: NOW, tz: TZ }).html), /Your first video starts here/);
});

test('renderRecent escapes the title and the topic, and keeps lang on a Hinglish title', () => {
  const evil = core.toVideo({ id: 'e"1', title: '<img src=x onerror=alert(1)>', state: 'approved', language: 'hinglish', topic: '<b>x</b>', coverUrl: '/files/media/e/cover.png', created_at: iso(NOW) });
  const out = S(listView.renderRecent({ videos: [evil], now: NOW, tz: TZ }).html);
  assert.doesNotMatch(out, /<img src=x/);
  assert.doesNotMatch(out, /<b>x<\/b>/);
  assert.match(out, /alt="&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(out, /data-jk="e&quot;1"/);
  assert.match(out, /<span class="row-t" lang="hi-Latn">/);
});

test('the By stage view draws the same rows (picture, topic, date) and orders each group newest first (scheduled: soonest first)', () => {
  const videos = build();
  const g = api.groupVideos(videos);
  const rank = (v) => (core.overlay(v)?.kind === 'fix' ? 'fix' : core.stage(v));
  for (const r of ['ready', 'review', 'fix', 'record']) {
    const at = g.needs.filter((v) => rank(v) === r).map(api.recentAt);
    assert.deepEqual(at, [...at].sort((a, b) => b - a), `${r}: newest first inside its rank`);
  }
  const soon = g.scheduled.map(api.scheduledMs);
  assert.deepEqual(soon, [...soon].sort((a, b) => a - b));
  const out = S(listView.renderList({ videos, now: NOW, tz: TZ }).html);
  assert.match(out, /<img src="\/files\/media\//);
  assert.doesNotMatch(out, /class="poster/);
});

test('parseAddress: Newest is the default view, By stage and Schedule are named; show takes a chip key only', () => {
  assert.equal(api.parseAddress([], {}).view, 'recent');
  assert.equal(api.parseAddress([], { view: 'stage' }).view, 'stage');
  assert.equal(api.parseAddress([], { view: 'schedule' }).view, 'schedule');
  assert.equal(api.parseAddress([], { view: 'nope' }).view, 'recent');
  assert.equal(api.parseAddress([], { show: 'needs' }).show, 'needs');
  assert.equal(api.parseAddress([], { show: 'live' }).show, 'live');
  assert.equal(api.parseAddress([], { show: 'everything' }).show, null);
  assert.equal(STRINGS.videos.toolbar.newest, 'Newest');
});

test('toolbarHtml: Newest, By stage, Schedule in that order, the current one checked', () => {
  const out = S(listView.toolbarHtml({ view: 'recent' }));
  const order = [...out.matchAll(/value="(recent|stage|schedule)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['recent', 'stage', 'schedule']);
  assert.match(out, /value="recent" checked/);
});

test('renderRecent: a platform chip carries that platform\'s views ("YT 1.3K"); no number yet leaves the plain chip; a spoken line has the full numbers', () => {
  const f = fixture();
  const videos = build(f);
  const views = { [f.oldButJustPosted]: { youtube: 1337 } };
  const rows = rowsOf(listView.renderRecent({ videos, views, phone: false, now: NOW, tz: TZ }).html);
  const row = rows.find((r) => r.id === f.oldButJustPosted);
  assert.match(row.html, /<span class="vplat" aria-hidden="true">YT <span class="vplat-n">1\.3K<\/span><\/span>/);
  assert.match(row.html, /YouTube 1,337 views/, 'the screen-reader line says the full number');
  const plain = rows.find((r) => r.id !== f.oldButJustPosted && /class="vplat"/.test(r.html));
  assert.ok(plain, 'a published video without numbers is in the list');
  assert.doesNotMatch(plain.html, /vplat-n/);
  assert.doesNotMatch(String(listView.renderRecent({ videos, phone: false, now: NOW, tz: TZ }).html), /vplat-n/, 'without the views map the list is as before');
  const zero = rowsOf(listView.renderRecent({ videos, views: { [f.oldButJustPosted]: { youtube: 0 } }, phone: false, now: NOW, tz: TZ }).html).find((r) => r.id === f.oldButJustPosted);
  assert.match(zero.html, /vplat-n">0</, 'a real 0 is shown');
  // the By stage view draws the same rows: its chips carry the counts too
  const stage = S(listView.renderList({ videos, views, phone: false, now: NOW, tz: TZ }).html);
  assert.match(stage, /<span class="vplat-n">1\.3K<\/span>/, 'By stage shows the counts as well');
});
