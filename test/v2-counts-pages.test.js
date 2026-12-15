// R4-V2 round 4: ONE set of numbers on every page. On his real data copy the pages disagreed (Today said 69 videos and Live 18, the Videos page
// said 60 videos and Live 14, Stats said "18 of 18" but "From 17 videos"). test/v2-counts-truth.test.js proves the shared model; THIS test
// runs the real shell data loader (core/store.js) on a fixture shaped like his data and reads what each page then says:
//   75 content rows, 6 cancelled -> 69 tracked: 9 ideas, 24 record, 1 failed render, 11 review, 6 approved, 18 published (4 of them with a failed
//   Instagram or Facebook upload).
//   Today strip 69, 46 need you  |  Videos header 60 listed + 9 ideas, groups Needs you 46, Live 18 with "4 more ... listed above"
//   Stats "of 18 published videos"  |  rail badge 46
// Dependency-free: node built-ins only, the api, the clock and the window are injected, no real timer or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueryClient } from '../public/v2/core/query.js';
import { createAppData } from '../public/v2/core/store.js';
import { BADGES } from '../public/v2/core/badges.js';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { buildToday } = await import('../public/v2/features/today/today.api.js');
const { todayHtml } = await import('../public/v2/features/today/today.view.js');
const videosApi = await import('../public/v2/features/videos/videos.api.js');
const { renderList } = await import('../public/v2/features/videos/list.view.js');
const { loadStats } = await import('../public/v2/features/stats/stats.api.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

const NOW = Date.parse('2026-11-06T09:00:00.000Z');
const TZ = 'Asia/Kolkata';
const DAY = 86_400_000;

class FakeWin {
  constructor() { this.l = new Map(); }
  addEventListener(t, f) { this.l.set(t, [...(this.l.get(t) ?? []), f]); }
  removeEventListener(t, f) { this.l.set(t, (this.l.get(t) ?? []).filter((x) => x !== f)); }
  dispatchEvent(ev) { for (const f of this.l.get(ev.type) ?? []) f(ev); return true; }
}

// ---------- the server's answers: his data shape ----------
let n = 0;
const item = (state, extra = {}) => ({ id: `c${++n}`, title: `Video ${n}`, state, state_reason: '', updated_at: new Date(NOW - (n % 9) * DAY).toISOString(), current_version_id: 'ver1', targetPlatforms: ['youtube', 'instagram'], ...extra });
const post = (content_id, platform, state, last_error = null) => ({ id: `p${++n}`, content_id, platform, state, version_id: 'ver1', last_error, updated_at: '2026-11-02T10:00:00.000Z' });
const many = (count, state) => Array.from({ length: count }, () => item(state));

function server() {
  n = 0;
  const live = many(18, 'published');
  const items = [
    ...many(3, 'idea'), ...many(6, 'researched'), // 9 ideas
    ...many(23, 'scripted'), item('rejected'), // 24 to record
    item('failed'), // a render that failed: no posts
    ...many(11, 'review_required'), ...many(6, 'approved'),
    ...live, ...many(6, 'cancelled'),
  ];
  const posts = [
    ...live.map((v) => post(v.id, 'youtube', 'published')),
    ...live.slice(0, 14).flatMap((v) => [post(v.id, 'instagram', 'published'), post(v.id, 'facebook', 'published')]),
    post(live[14].id, 'instagram', 'failed', 'Instagram could not process this video'), post(live[15].id, 'facebook', 'failed', 'Facebook upload failed'),
    post(live[16].id, 'facebook', 'failed', 'Facebook upload failed'), post(live[17].id, 'facebook', 'failed', 'Facebook upload failed'),
  ];
  // Stats: the 18 published videos, two kinds of voice with 9 each, so the lesson can compare them
  const why = {
    videos: live.map((v, i) => ({
      contentId: v.id, title: v.title, publishedAt: new Date(NOW - (3 + i) * DAY).toISOString(), durationS: 30, speaker: i % 2 ? 'ai' : 'face',
      platforms: { youtube: { postId: `y${i}`, views: 1000 + (i % 2 ? -40 : 40) * (i % 5) } }, verdict: { key: 'mixed', text: 'Mixed results.' },
    })),
    median: {}, bySpeaker: [], speakers: { face: 'Your face', ai: 'AI voice', voice: 'Your voice', unknown: 'Unknown' }, rules: { minGroup: 3 },
  };
  const overview = { alerts: [], worker: { running: true } };
  const answers = {
    '/api/overview': overview, '/api/content': items, '/api/posts?covers=0': posts, '/api/comments': [], '/api/image-posts?state=review': [],
    '/api/analytics/why-views': why, '/api/analytics/due': [],
  };
  return { items, posts, overview, answers, why };
}

/** The real shell data (core/store.js) on that server; the window records every app:counts the rail would show. */
async function load() {
  const s = server();
  const win = new FakeWin();
  const events = [];
  win.addEventListener('app:counts', (e) => events.push(e.detail));
  const api = async (method, path) => {
    if (!(path in s.answers)) throw new Error(`unexpected ${method} ${path}`);
    return s.answers[path];
  };
  const q = createQueryClient({ now: () => NOW, win: null });
  const data = createAppData({ api, query: q.query, invalidate: q.invalidate, jobs: { subscribe: () => () => {} }, win, now: () => NOW, fetchJobs: async () => [], badges: BADGES });
  await data.load();
  return { ...s, data, events, api, ask: (key, fn) => fn() };
}

const CONNECTED = { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } };

/** What the Videos page draws as group headers: { 'Needs you': 46, 'Live, newest first': 18 }. */
function groupHeaders(markup) {
  return Object.fromEntries([...String(markup).matchAll(/<h2 class="vgroup-h mono"><span>(?:<span class="dotk"[^>]*><\/span>)?([^<]+)<\/span><span>(\d+)<\/span><\/h2>/g)].map((m) => [m[1], Number(m[2])]));
}

test('the shared snapshot has his numbers: 69 videos, 9 ideas, 60 listed, 18 live = 14 on the shelf + 4 that need him, 46 need him', async () => {
  const r = await load();
  const s = r.data.store.get().snapshot;
  assert.deepEqual(s.counts, { idea: 9, writing: 0, record: 24, editing: 1, review: 11, ready: 6, scheduled: 0, live: 18 });
  assert.equal(r.items.length, 75, 'the server sent 75 rows');
  assert.equal(s.total, 69, 'the 6 cancelled rows are not videos');
  assert.deepEqual([s.ideas, s.listed, s.live, s.liveShelf, s.liveNeedsYou, s.needsYou], [9, 60, 18, 14, 4, 46]);
});

test('the rail badge says 46: the same number the day line and the strip say', async () => {
  const r = await load();
  const s = r.data.store.get().snapshot;
  const sent = r.events.at(-1);
  assert.equal(sent.videos, 46, 'app:counts, which the rail badge draws');
  assert.equal(sent.videos, s.needsYou);
  assert.deepEqual([sent.inbox, sent.posts], [0, 0], 'the other two badges are read in the same load');
});

test('Today: the strip adds up to 69, 46 need you, and the numbers in the frames are the snapshot counts', async () => {
  const r = await load();
  const s = r.data.store.get().snapshot;
  const today = buildToday({ snapshot: s, overview: r.overview, accounts: CONNECTED, settings: null, pulse: null, running: [], brief: null, mine: null, detail: null }, { now: NOW, tz: TZ });
  assert.equal(today.badge.videos, 46);
  assert.equal(today.day.needsYou, 46);
  assert.deepEqual(today.film, { counts: s.counts, needsYou: 46 });
  const markup = String(todayHtml(today));
  assert.match(markup, /Your pipeline · 69 videos/);
  assert.match(markup, /<span class="mono">46 need you<\/span>/);
  const frames = Object.fromEntries([...markup.matchAll(/data-pn="([a-z]+)"[^>]*>(\d+)</g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(frames, s.counts, 'every frame of the strip shows its snapshot count');
  assert.equal(Object.values(frames).reduce((a, b) => a + b, 0), 69);
});

test('Videos: header 60 videos + 9 ideas, Needs you 46, Live 18 with "4 more live videos need you and are listed above", the groups hold 60', async () => {
  const r = await load();
  const s = r.data.store.get().snapshot;
  assert.equal(videosApi.stripText(s), 'Videos · 60 videos, 9 more are ideas');
  assert.equal(videosApi.shownCount(s), 60);
  assert.equal(60 + 9, s.total, 'the Videos header and the Today strip are the same 69');
  const live = videosApi.liveHeader({ snapshot: s });
  assert.deepEqual({ ...live }, { count: 18, needsYou: 4 });
  const list = renderList({ videos: s.videos, live, now: NOW, tz: TZ });
  const headers = groupHeaders(list.html);
  assert.equal(headers[STRINGS.videos.groups.needs], 46, 'Needs you = the badge');
  assert.equal(headers[STRINGS.videos.groups.live], 18, 'Live = the strip');
  assert.deepEqual(Object.keys(headers), [STRINGS.videos.groups.needs, STRINGS.videos.groups.live], 'nothing else is listed: no working, no scheduled, no ideas');
  assert.match(String(list.html), /<p class="vnote">4 more live videos need you and are listed above\.<\/p>/);
  assert.equal(list.total, 60, 'the groups hold exactly the listed videos: 46 + 14 = 60');
  assert.equal(r.data.store.get().snapshot.parts.needs + r.data.store.get().snapshot.parts.live, 60);
  assert.equal(18, s.liveShelf + s.liveNeedsYou, 'Live 18 = 14 on the shelf + 4 listed under Needs you');
});

test('Stats: the published count is the same 18, in the summary and in the lesson, and no page says 17', async () => {
  const r = await load();
  const stats = await loadStats({ appData: r.data, ask: r.ask, api: r.api, now: NOW });
  assert.equal(stats.status, 'ready');
  assert.equal(stats.n, 18, 'the 18 published videos the server listed');
  assert.match(stats.summary, /of 18 published videos/);
  assert.match(stats.lesson.text, /From 18 of 18 published videos\./);
  assert.doesNotMatch(stats.lesson.text, /\b17\b/);
  assert.doesNotMatch(stats.lesson.text, /median|\(n /i, 'and the lesson still speaks plain words');
});

test('one definition: every page reads the snapshot the shell loaded, so a change there changes every page the same way', async () => {
  const r = await load();
  const s = r.data.store.get().snapshot;
  // one more upload fails on a live video: Live stays 18, Needs you and the badge move to 47, the shelf to 13, nothing else moves
  r.answers['/api/posts?covers=0'] = [...r.answers['/api/posts?covers=0'], post(r.items.find((i) => i.state === 'published').id, 'instagram', 'failed', 'Instagram could not process this video')];
  await r.data.load({ force: true });
  const t = r.data.store.get().snapshot;
  assert.deepEqual([t.total, t.listed, t.live, t.liveShelf, t.liveNeedsYou, t.needsYou], [69, 60, 18, 13, 5, 47]);
  assert.equal(r.events.at(-1).videos, 47);
  assert.equal(videosApi.liveHeader({ snapshot: t }).needsYou, 5);
  assert.deepEqual([s.total, s.live], [t.total, t.live], 'the totals did not move');
});
