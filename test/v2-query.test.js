// R4-V2 P4-B3: core/query.js (dedupe, ttl, abort on route change) and core/store.js (immutable store + the shared app data).
// Dependency-free: node built-ins only; time and the window are injected, no real timer or network is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueryClient } from '../public/v2/core/query.js';
import { createStore, createAppData } from '../public/v2/core/store.js';

class FakeWin {
  constructor() { this.l = new Map(); }
  addEventListener(t, f) { this.l.set(t, [...(this.l.get(t) ?? []), f]); }
  removeEventListener(t, f) { this.l.set(t, (this.l.get(t) ?? []).filter((x) => x !== f)); }
  dispatchEvent(ev) { for (const f of this.l.get(ev.type) ?? []) f(ev); return true; }
  count(t) { return (this.l.get(t) ?? []).length; }
}
/** A fetcher the test settles by hand: resolve() / reject() settle every call that is waiting. */
function gate() {
  const g = { calls: 0, signals: [], waiting: [] };
  g.fetcher = ({ signal }) => { g.calls += 1; g.signals.push(signal); return new Promise((res, rej) => { g.waiting.push({ res, rej }); }); };
  g.resolve = (v) => g.waiting.splice(0).forEach((w) => w.res(v));
  g.reject = (e) => g.waiting.splice(0).forEach((w) => w.rej(e));
  return g;
}
const tick = () => new Promise((r) => setImmediate(r));
const isAbort = (e) => e?.name === 'AbortError';
const client = (o = {}) => { const clock = { t: 1000 }; return { clock, ...createQueryClient({ now: () => clock.t, win: null, ...o }) }; };

// ---------- query: dedupe ----------
test('query: the same key in flight shares one request', async () => {
  const { query } = client();
  const g = gate();
  const a = query('overview', g.fetcher);
  const b = query('overview', g.fetcher);
  assert.equal(g.calls, 1);
  g.resolve({ ok: 1 });
  assert.deepEqual(await Promise.all([a, b]), [{ ok: 1 }, { ok: 1 }]);
});

test('query: different keys do not share; array keys are compared by value', async () => {
  const { query } = client();
  const g = gate();
  query('a', g.fetcher); query('b', g.fetcher); query(['posts', 1], g.fetcher); query(['posts', 1], g.fetcher); query(['posts', 2], g.fetcher);
  assert.equal(g.calls, 4);
});

test('query: the fetcher receives an AbortSignal', async () => {
  const { query } = client();
  const g = gate();
  const p = query('k', g.fetcher);
  assert.ok(g.signals[0] instanceof AbortSignal);
  g.resolve(1);
  await p;
});

// ---------- query: ttl ----------
test('query: ttl keeps a good answer until it expires; ttl 0 keeps nothing', async () => {
  const { query, clock } = client();
  let n = 0;
  const f = async () => ++n;
  assert.equal(await query('k', f, { ttl: 2000 }), 1);
  assert.equal(await query('k', f, { ttl: 2000 }), 1, 'fresh: from the cache');
  clock.t += 1999;
  assert.equal(await query('k', f, { ttl: 2000 }), 1);
  clock.t += 2;
  assert.equal(await query('k', f, { ttl: 2000 }), 2, 'expired: fetched again');
  assert.equal(await query('z', f), 3);
  assert.equal(await query('z', f), 4, 'no ttl: no cache');
});

test('query: an error is never kept', async () => {
  const { query } = client();
  let n = 0;
  const f = async () => { if (++n === 1) throw new Error('down'); return 'ok'; };
  await assert.rejects(query('k', f, { ttl: 5000 }), /down/);
  assert.equal(await query('k', f, { ttl: 5000 }), 'ok');
});

test('query: a fetcher that throws at once is a rejection, not an exception', async () => {
  const { query } = client();
  await assert.rejects(query('k', () => { throw new Error('sync boom'); }), /sync boom/);
});

// ---------- query: invalidate ----------
test('invalidate: drops the cached answer and, while a request is in flight, the next call starts a fresh one', async () => {
  const { query, invalidate, invalidateAll } = client();
  let n = 0;
  const f = async () => ++n;
  await query('k', f, { ttl: 60_000 });
  invalidate('k');
  assert.equal(await query('k', f, { ttl: 60_000 }), 2);
  const g = gate();
  const old = query('s', g.fetcher, { ttl: 60_000 });
  invalidate('s');
  const fresh = query('s', g.fetcher, { ttl: 60_000 });
  assert.equal(g.calls, 2, 'the stale request is not joined');
  g.resolve('answer');
  await Promise.all([old, fresh]);
  await query('k', f, { ttl: 60_000 });
  assert.equal(await query('k', f, { ttl: 60_000 }), 2, 'still cached');
  invalidateAll();
  assert.equal(await query('k', f, { ttl: 60_000 }), 3);
});

// ---------- query: abort ----------
test('abort: the shared request is aborted only when every caller has aborted', async () => {
  const { query } = client();
  const g = gate();
  const c1 = new AbortController();
  const c2 = new AbortController();
  const p1 = query('k', g.fetcher, { signal: c1.signal });
  const p2 = query('k', g.fetcher, { signal: c2.signal });
  assert.equal(g.calls, 1);
  c1.abort();
  await assert.rejects(p1, isAbort);
  assert.equal(g.signals[0].aborted, false, 'one caller is still waiting');
  g.resolve('late');
  assert.equal(await p2, 'late');
});

test('abort: when the last caller aborts, the request is aborted and the next call starts a new one', async () => {
  const { query } = client();
  const g = gate();
  const c = new AbortController();
  const p = query('k', g.fetcher, { signal: c.signal });
  c.abort();
  await assert.rejects(p, isAbort);
  assert.equal(g.signals[0].aborted, true);
  const again = query('k', g.fetcher, { signal: new AbortController().signal });
  assert.equal(g.calls, 2, 'a doomed request is not joined');
  g.resolve('fine');
  assert.equal(await again, 'fine');
});

test('abort: a signal that is already aborted rejects without calling the fetcher', async () => {
  const { query } = client();
  const g = gate();
  const c = new AbortController();
  c.abort();
  await assert.rejects(query('k', g.fetcher, { signal: c.signal }), isAbort);
  assert.equal(g.calls, 0);
});

test('abort on route change: a hashchange aborts the page queries, the next route starts clean, unbinding stops it', async () => {
  const win = new FakeWin();
  const { query, routeSignal, bindRouteAbort } = createQueryClient({ now: () => 1, win });
  const unbind = bindRouteAbort(win);
  const g = gate();
  const before = routeSignal();
  const p = query('page', g.fetcher);
  win.dispatchEvent({ type: 'hashchange' });
  await assert.rejects(p, isAbort);
  assert.equal(before.aborted, true);
  assert.equal(g.signals[0].aborted, true);
  assert.notEqual(routeSignal(), before);
  assert.equal(routeSignal().aborted, false);
  const next = query('page', g.fetcher);
  assert.equal(g.calls, 2);
  g.resolve('next page');
  assert.equal(await next, 'next page');
  unbind();
  assert.equal(win.count('hashchange'), 0);
});

test('abort on route change: the client binds the window by itself on first use, once', async () => {
  const win = new FakeWin();
  const { query } = createQueryClient({ now: () => 1, win });
  const g = gate();
  const p = query('a', g.fetcher);
  const q = query('b', g.fetcher);
  assert.equal(win.count('hashchange'), 1);
  win.dispatchEvent({ type: 'hashchange' });
  await Promise.all([assert.rejects(p, isAbort), assert.rejects(q, isAbort)]);
});

test('abort on route change: { signal: null } opts a query out', async () => {
  const win = new FakeWin();
  const { query } = createQueryClient({ now: () => 1, win });
  const g = gate();
  const p = query('shared', g.fetcher, { signal: null });
  win.dispatchEvent({ type: 'hashchange' });
  g.resolve('kept');
  assert.equal(await p, 'kept');
  assert.equal(g.signals[0].aborted, false);
});

test('abort: a reason that is not an AbortError still rejects as an AbortError', async () => {
  const { query } = client();
  const g = gate();
  const c = new AbortController();
  const p = query('k', g.fetcher, { signal: c.signal });
  c.abort('he left the page');
  await assert.rejects(p, isAbort);
});

// ---------- store ----------
test('store: get, set, patch, subscribe; the state is frozen and set replaces it', () => {
  const s = createStore({ a: 1, list: [1] });
  const seen = [];
  const off = s.subscribe((next, prev) => seen.push([next.a, prev.a]));
  const first = s.get();
  assert.ok(Object.isFrozen(first));
  s.set({ a: 2, list: [] });
  s.patch({ a: 3 });
  s.set((prev) => ({ ...prev, a: prev.a + 1 }));
  assert.deepEqual(seen, [[2, 1], [3, 2], [4, 3]]);
  assert.equal(first.a, 1, 'the old state did not change');
  assert.throws(() => { 'use strict'; s.get().a = 9; }, TypeError);
  off();
  s.set({ a: 99 });
  assert.equal(seen.length, 3);
});

test('store: setting the same object does not notify; a throwing listener does not stop the others', () => {
  const s = createStore({ a: 1 });
  let hits = 0;
  s.subscribe(() => { throw new Error('bad listener'); });
  s.subscribe(() => { hits += 1; });
  s.set(s.get());
  assert.equal(hits, 0);
  const log = console.error; // the store reports the bad listener with console.error: keep the test output clean
  console.error = () => {};
  try { assert.doesNotThrow(() => s.set({ a: 2 })); } finally { console.error = log; }
  assert.equal(hits, 1);
});

// ---------- app data (the shared snapshot behind the badges) ----------
const OVERVIEW = { alerts: [{ level: 'warn', text: 'Background work is paused. Resume it on the System page.', action: 'operations' }], worker: { running: false } };
const ITEMS = [{ id: 'a', title: 'A', state: 'scripted', updated_at: '2026-11-01T00:00:00.000Z' }, { id: 'b', title: 'B', state: 'review_required', updated_at: '2026-11-02T00:00:00.000Z' }, { id: 'c', title: 'C', state: 'published', updated_at: '2026-11-03T00:00:00.000Z' }];

function appData(over = {}) {
  const win = new FakeWin();
  const clock = { t: 100_000 };
  const calls = [];
  const api = async (method, path) => { calls.push(path); if (over.fail === path) throw new Error('offline'); return { '/api/overview': OVERVIEW, '/api/content': ITEMS, '/api/posts?covers=0': [] }[path]; };
  const subs = [];
  const jobs = { subscribe: (fn) => { subs.push(fn); return () => subs.splice(subs.indexOf(fn), 1); } };
  const q = createQueryClient({ now: () => clock.t, win: null });
  const data = createAppData({ api, query: q.query, invalidate: q.invalidate, jobs, win, now: () => clock.t, fetchJobs: async () => over.jobs ?? [] });
  const events = [];
  win.addEventListener('app:counts', (e) => events.push(e.detail));
  return { data, win, clock, calls, subs, events, q, over };
}

test('getAppData() is one shared instance and starts nothing by itself', async () => {
  const { getAppData } = await import('../public/v2/core/store.js');
  assert.equal(getAppData(), getAppData());
  assert.equal(getAppData().store.get().status, 'idle');
});

test('app data: load() builds one snapshot, stores it and sends app:counts once', async () => {
  const { data, events } = appData();
  assert.equal(data.store.get().status, 'idle');
  await data.load();
  const st = data.store.get();
  assert.equal(st.status, 'ready');
  assert.equal(st.snapshot.total, 3);
  assert.equal(st.snapshot.needsYou, 2, 'scripted + review');
  assert.equal(st.snapshot.problemCount, 1, 'the paused worker');
  assert.deepEqual(events, [{ problems: 1, videos: 2 }]);
  assert.equal(st.error, null);
});

test('app data: two loads at once are one load', async () => {
  const { data, calls } = appData();
  await Promise.all([data.load(), data.load()]);
  assert.equal(calls.length, 3, 'overview, content, posts once each');
});

test('app data: a failed first load says so and sends no counts', async () => {
  const { data, events } = appData({ fail: '/api/posts?covers=0' });
  await data.load();
  assert.equal(data.store.get().status, 'error');
  assert.match(data.store.get().error, /offline/);
  assert.equal(data.store.get().snapshot, null);
  assert.deepEqual(events, []);
});

test('app data: a later failed load keeps the last good snapshot, and the next good load recovers', async () => {
  const h = appData();
  await h.data.load();
  const before = h.data.store.get().snapshot;
  h.over.fail = '/api/overview';
  await h.data.load({ force: true });
  assert.equal(h.data.store.get().status, 'error');
  assert.equal(h.data.store.get().snapshot, before, 'the old numbers stay on screen');
  assert.equal(h.events.length, 1, 'no new counts were sent');
  h.over.fail = null;
  await h.data.load({ force: true });
  assert.equal(h.data.store.get().status, 'ready');
  assert.equal(h.data.store.get().error, null);
  assert.equal(h.events.length, 2);
});

test('app data: load({ force }) while a load runs waits for it and then loads again', async () => {
  const h = appData();
  const first = h.data.load();
  const forced = h.data.load({ force: true });
  await Promise.all([first, forced]);
  assert.equal(h.calls.length, 6, 'two full loads: 3 + 3');
});

test('app data: start() loads once, reloads when a job starts or finishes, and otherwise at most every 15 s; stop() unsubscribes', async () => {
  const { data, subs, clock, calls } = appData();
  const stop = data.start();
  await tick();
  assert.equal(subs.length, 1);
  assert.equal(calls.length, 3, 'the first load');
  const emit = (ev) => subs[0](ev);
  emit({ type: 'tick', jobs: [], active: 0 });
  await tick();
  assert.equal(calls.length, 3, 'a tick 0 s after a load does not reload');
  clock.t += 15_000;
  emit({ type: 'tick', jobs: [], active: 0 });
  await tick(); await tick();
  assert.equal(calls.length, 6, '15 s later it does');
  emit({ type: 'change', started: [], finished: [{ id: 'j1', status: 'succeeded' }] });
  await tick(); await tick();
  assert.equal(calls.length, 9, 'a finished job reloads at once');
  stop();
  assert.equal(subs.length, 0);
});
