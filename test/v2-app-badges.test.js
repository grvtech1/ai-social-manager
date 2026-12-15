// R4-V2 wave 2 (integrator): the Inbox and Posts badges of the rail are right on every page. The shared app data (core/store.js) used to
// re-send app:counts with problems and videos only, so a badge another page had set (inbox, posts) disappeared at the next load. Now the
// app data reads the two extra numbers itself, with the rules of the pages (core/badges.js), and sends all four in one event.
// Dependency-free: node built-ins only; time, the window and the api are injected, no real timer or network is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createQueryClient } from '../public/v2/core/query.js';
import { createAppData } from '../public/v2/core/store.js';
import { BADGES } from '../public/v2/core/badges.js';
import { toItems } from '../public/v2/features/inbox/inbox.model.js';
import { postsNeedYou, buildList } from '../public/v2/features/posts/posts.api.js';
import { snapshot, buildVideos, appCountsDetail } from '../public/v2/shared/status-model.js';

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

class FakeWin {
  constructor() { this.l = new Map(); }
  addEventListener(t, f) { this.l.set(t, [...(this.l.get(t) ?? []), f]); }
  removeEventListener(t, f) { this.l.set(t, (this.l.get(t) ?? []).filter((x) => x !== f)); }
  dispatchEvent(ev) { for (const f of this.l.get(ev.type) ?? []) f(ev); return true; }
}

// Real shapes: comments (src/community/comments.js) and image-post summaries (src/web/api-imageposts.js)
const comment = (id, status, extra = {}) => ({ id, status, source: 'api', remote_comment_id: `r_${id}`, category: 'question', text: 'Nice', author: 'A', platform: 'youtube', ...extra });
const COMMENTS = Object.freeze([
  comment('c1', 'new'), comment('c2', 'drafted'), comment('c3', 'flagged'), comment('c4', 'approved'), // 4 wait for him
  comment('c5', 'approved', { source: 'manual_import', remote_comment_id: null }), // pasted in: the app cannot send it
  comment('c6', 'sent'), comment('c7', 'sending'), comment('c8', 'ignored'),
]);
const IMAGE_POSTS = Object.freeze(['review', 'review', 'approved', 'published', 'generating', 'failed'].map((state, i) => ({ id: `p${i}`, title: `Post ${i}`, state, kind: 'daily', slides: 5 })));

const OVERVIEW = { alerts: [{ level: 'warn', text: 'Background work is paused. Resume it on the System page.', action: 'operations' }], worker: { running: false } };
const ITEMS = [{ id: 'a', title: 'A', state: 'scripted', updated_at: '2026-11-01T00:00:00.000Z' }, { id: 'b', title: 'B', state: 'review_required', updated_at: '2026-11-02T00:00:00.000Z' }, { id: 'c', title: 'C', state: 'published', updated_at: '2026-11-03T00:00:00.000Z' }];

/** An app data with the real badge definitions and a fake server. `over.fail` = a path that fails; `over.badges` = other definitions. */
function rig(over = {}) {
  const win = new FakeWin();
  const clock = { t: 100_000 };
  const calls = [];
  const state = { fail: new Set(over.fail ?? []) };
  const answers = { '/api/overview': OVERVIEW, '/api/content': ITEMS, '/api/posts?covers=0': [], '/api/comments': COMMENTS, '/api/image-posts?state=review': IMAGE_POSTS };
  const api = async (method, p) => { calls.push(p); if (state.fail.has(p)) throw new Error('offline'); return answers[p]; };
  const subs = [];
  const q = createQueryClient({ now: () => clock.t, win: null });
  const data = createAppData({
    api, query: q.query, invalidate: q.invalidate, jobs: { subscribe: (fn) => { subs.push(fn); return () => {}; } }, win, now: () => clock.t,
    fetchJobs: async () => [], ...(over.badges === undefined ? { badges: BADGES } : { badges: over.badges }),
  });
  const events = [];
  win.addEventListener('app:counts', (e) => events.push(e.detail));
  return { data, win, clock, calls, events, state, subs };
}

/** console.error is how the app data reports a badge it could not read; capture it so the test output stays clean. */
async function quietly(run) {
  const log = console.error;
  const seen = [];
  console.error = (...a) => seen.push(a);
  try { await run(); } finally { console.error = log; }
  return seen;
}

// ---------- the definitions: the rules are the pages' own ----------
test('BADGES: Inbox is the comments the Inbox page queues; Posts is the image posts waiting for review', async () => {
  assert.deepEqual(Object.keys(BADGES).sort(), ['inbox', 'posts']);
  assert.equal(await BADGES.inbox.count(COMMENTS), 4, 'new, drafted, flagged and an approved reply the app can send');
  assert.equal(await BADGES.inbox.count(COMMENTS), toItems(COMMENTS).length, 'the same number the Inbox page shows');
  assert.equal(await BADGES.posts.count(IMAGE_POSTS), 2);
  assert.equal(await BADGES.posts.count(IMAGE_POSTS), postsNeedYou(IMAGE_POSTS), 'the same number the Posts page publishes');
  assert.equal(await BADGES.posts.count(IMAGE_POSTS), buildList(IMAGE_POSTS).needsYou, 'and the number on its Review filter');
  for (const bad of [null, undefined, {}, 'x']) {
    assert.equal(await BADGES.inbox.count(bad), 0, `inbox: ${String(bad)} is no list`);
    assert.equal(await BADGES.posts.count(bad), 0, `posts: ${String(bad)} is no list`);
  }
});

test('BADGES: each one names its own query key and a GET path that exists on the server, and does not share a cache entry with a page', () => {
  assert.equal(BADGES.inbox.path, '/api/comments');
  assert.equal(BADGES.posts.path, '/api/image-posts?state=review');
  assert.match(read('src/web/api-growth.js'), /router\.get\('\/api\/comments'/);
  assert.match(read('src/web/api-imageposts.js'), /router\.get\('\/api\/image-posts', .*url\.searchParams\.get\('state'\)/s);
  assert.notEqual(BADGES.inbox.key, BADGES.posts.key);
  for (const b of Object.values(BADGES)) assert.ok(/^app:/.test(b.key) && !['inbox:comments', 'posts:list'].includes(b.key), `${b.key}: an app: key, not the page's own`);
  assert.ok(Object.isFrozen(BADGES) && Object.values(BADGES).every(Object.isFrozen));
});

// ---------- the app data carries them ----------
test('app data: one load sends problems, videos, inbox and posts together, and keeps the numbers in the store', async () => {
  const { data, events, calls } = rig();
  await data.load();
  assert.deepEqual(events, [{ problems: 1, videos: 2, inbox: 4, posts: 2 }]);
  assert.deepEqual(data.store.get().badges, { inbox: 4, posts: 2 });
  assert.equal(data.store.get().status, 'ready');
  assert.equal(calls.filter((c) => c === '/api/comments').length, 1);
  assert.equal(calls.filter((c) => c === '/api/image-posts?state=review').length, 1);
  assert.ok(Object.isFrozen(data.store.get().badges));
});

test('app data: counts truth stays whole: the Videos badge is still needsYou(), whatever the other badges say', async () => {
  const { data, events } = rig();
  await data.load();
  const snap = data.store.get().snapshot;
  assert.equal(events[0].videos, snap.needsYou);
  assert.equal(events[0].problems, snap.problemCount);
  assert.deepEqual(events[0], appCountsDetail(snapshot({ videos: buildVideos({ items: ITEMS }), overview: OVERVIEW }), { inbox: 4, posts: 2 }));
});

test('app data: two loads at once ask for each badge once', async () => {
  const { data, calls } = rig();
  await Promise.all([data.load(), data.load()]);
  assert.equal(calls.length, 5, 'overview, content, posts, comments, image posts');
});

test('app data: load({ force }) drops the badge answers too, so a number is never two seconds old after a change', async () => {
  const { data, calls, events } = rig();
  await data.load();
  await data.load(); // inside the 2 s window: shared answers
  assert.equal(calls.length, 5, 'the second load used the kept answers');
  await data.load({ force: true });
  assert.equal(calls.filter((c) => c === '/api/comments').length, 2);
  assert.equal(calls.filter((c) => c === '/api/image-posts?state=review').length, 2);
  assert.equal(events.at(-1).inbox, 4);
});

test('app data: a badge that cannot be read never fails the load; it is left out until it has a number, and the last number stays after that', async () => {
  const h = rig({ fail: ['/api/comments'] });
  const logged = await quietly(async () => {
    await h.data.load();
    assert.equal(h.data.store.get().status, 'ready', 'the page data is fine');
    assert.deepEqual(h.events.at(-1), { problems: 1, videos: 2, posts: 2 }, 'no inbox number yet, not a made-up zero');
    h.state.fail.delete('/api/comments');
    await h.data.load({ force: true });
    assert.deepEqual(h.events.at(-1), { problems: 1, videos: 2, inbox: 4, posts: 2 });
    h.state.fail.add('/api/comments');
    await h.data.load({ force: true });
    assert.deepEqual(h.events.at(-1), { problems: 1, videos: 2, inbox: 4, posts: 2 }, 'the last good number stays on the badge');
  });
  assert.equal(logged.length, 2, 'each failure streak is reported once, not on every load');
  assert.match(String(logged[0][0]), /badge/i);
  assert.match(String(logged[0].at(-1)?.message ?? logged[0].at(-1)), /offline/);
});

test('app data: a failure streak is reported once; the next failure after a success is reported again', async () => {
  const h = rig({ fail: ['/api/image-posts?state=review'] });
  const logged = await quietly(async () => {
    for (let i = 0; i < 4; i += 1) await h.data.load({ force: true });
  });
  assert.equal(logged.length, 1, 'four loads, one report');
});

test('app data: without badges it behaves as before (no inbox, no posts in the event, an empty badges object)', async () => {
  const { data, events, calls } = rig({ badges: {} });
  await data.load();
  assert.deepEqual(events, [{ problems: 1, videos: 2 }]);
  assert.deepEqual(data.store.get().badges, {});
  assert.equal(calls.length, 3);
});

test('app data: a count that is not a whole number is ignored, not shown', async () => {
  const odd = { weird: { key: 'app:weird', path: '/api/weird', count: async () => -3 }, nan: { key: 'app:nan', path: '/api/nan', count: async () => Number.NaN } };
  const { data, events } = rig({ badges: odd });
  await data.load();
  assert.deepEqual(events, [{ problems: 1, videos: 2 }]);
  assert.deepEqual(data.store.get().badges, {});
});

// ---------- the shell starts it ----------
test('app.js starts the shared app data beside the first page, loaded on first use so the shell closure stays small', () => {
  const app = read('public/v2/app.js');
  assert.match(app, /import\('\.\/core\/store\.js'\)[\s\S]{0,140}getAppData\(\)\.start\(\)/, 'getAppData().start() runs, else the shell badges never fill');
  assert.equal([...app.matchAll(/getAppData\(\)\.start\(\)/g)].length, 1, 'exactly once');
  assert.doesNotMatch(app, /^import .*core\/store\.js/m, 'not a static import (it would grow the boot closure)');
  assert.match(app, /\.catch\(\(err\) => console\.error\(/, 'a failure is logged, and does not stop the page');
  assert.ok(app.indexOf("import('./core/store.js')") < app.indexOf('await router.route()'), 'it starts before the first page is awaited');
});
