// R4-V2 P4-B3: createStore() (an immutable store) and the shared app data: ONE snapshot of videos, counts and problems that Today, the
// Videos list and the shell badges all read, so they cannot disagree (plan X6). Loading goes through query() (deduped, short ttl);
// the jobs poller says when to reload. Pure at import; the real api and window are looked up on first use. API: R4-P4-DATA-CORE-API.md.
import { query, invalidate } from './query.js';
import { getJobs, activeJobs, lazyApi } from './jobs.js';
import { BADGES } from './badges.js';
import { buildVideos, snapshot, appCountsDetail } from '../shared/status-model.js';

const REFRESH_MS = 15_000; // with nothing changing, the data is read again at most this often
const TTL_MS = 2_000; // pages that ask within this time share one answer
const KEYS = Object.freeze(['app:overview', 'app:content', 'app:posts', 'app:jobs']);

/** get() / set(next | (prev) => next) / patch(partial) / subscribe(fn(next, prev)) -> unsubscribe. The state is replaced, never edited. */
export function createStore(initial = {}) {
  let state = Object.freeze({ ...initial });
  const listeners = new Set();
  const replace = (next) => {
    if (next === state) return;
    const prev = state;
    state = Object.freeze({ ...next });
    for (const fn of [...listeners]) {
      try { fn(state, prev); } catch (err) { console.error('A store listener failed', err); }
    }
  };
  return Object.freeze({
    get: () => state,
    set: (next) => replace(typeof next === 'function' ? next(state) : next),
    patch: (part) => replace({ ...state, ...part }),
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  });
}

/**
 * The shared data. `api(method, path)` returns the data of the v1 envelope; `jobs.subscribe(fn)` is the jobs poller;
 * `fetchJobs()` lists the jobs that are queued, running or paused; `win` receives the `app:counts` event.
 * `badges` (core/badges.js) are the extra rail numbers, { name: { key, path, count(answer) } }: they are read with everything else and
 * sent in the same event, so a badge another page set (inbox, posts) is not wiped by the next load. The numbers are in `store.get().badges`.
 */
export function createAppData({ api, query: ask = query, invalidate: drop = invalidate, jobs, win = null, now = Date.now, fetchJobs, badges = {} }) {
  const store = createStore({ status: 'idle', snapshot: null, error: null, loadedAt: null, badges: Object.freeze({}) });
  let inflight = null;
  let lastLoadAt = -Infinity;
  let numbers = Object.freeze({}); // the last good badge numbers
  const failing = new Set(); // badges whose last read failed: a streak is reported once, not on every load
  const dropKeys = [...KEYS, ...Object.values(badges).map((b) => b.key)];
  const opts = { ttl: TTL_MS, signal: null }; // app-wide data: a route change must not cancel it

  /** The extra badge numbers. A badge that cannot be read keeps its last number (none before its first) and never fails the load. */
  async function readBadges() {
    const read = await Promise.all(Object.entries(badges).map(async ([name, b]) => {
      try {
        const n = await b.count(await ask(b.key, () => api('GET', b.path), opts));
        failing.delete(name);
        return Number.isInteger(n) && n >= 0 ? [name, n] : null;
      } catch (err) {
        if (!failing.has(name)) console.error(`A shell badge (${name}) could not be read`, err);
        failing.add(name);
        return null;
      }
    }));
    numbers = Object.freeze({ ...numbers, ...Object.fromEntries(read.filter(Boolean)) });
    return numbers;
  }

  async function run() {
    if (!store.get().snapshot) store.patch({ status: 'loading' });
    try {
      const [overview, items, posts, active, extra] = await Promise.all([
        ask('app:overview', () => api('GET', '/api/overview'), opts),
        ask('app:content', () => api('GET', '/api/content'), opts),
        ask('app:posts', () => api('GET', '/api/posts?covers=0'), opts),
        ask('app:jobs', fetchJobs, opts),
        readBadges(),
      ]);
      const all = buildVideos({ items, posts, jobs: active });
      // What he set aside is in no list and no number; My videos shows it in its own closed place.
      const aside = Object.freeze(all.filter((v) => v.aside?.at));
      const snap = Object.freeze({ ...snapshot({ videos: Object.freeze(all.filter((v) => !v.aside?.at)), overview }), aside });
      store.set({ status: 'ready', snapshot: snap, error: null, loadedAt: now(), badges: extra });
      win?.dispatchEvent(new CustomEvent('app:counts', { detail: appCountsDetail(snap, extra) }));
    } catch (err) {
      store.patch({ status: 'error', error: String(err?.message ?? err) }); // the last good snapshot stays
    } finally {
      lastLoadAt = now();
    }
  }

  /** Reads everything once; callers that arrive meanwhile share it. `force` skips the short cache (use it after a change). Never rejects. */
  function load({ force = false } = {}) {
    if (inflight) return force ? inflight.then(() => load({ force })) : inflight;
    if (force) dropKeys.forEach(drop);
    inflight = run().finally(() => { inflight = null; });
    return inflight;
  }

  /** Loads now, then follows the jobs poller. Returns stop(). */
  function start() {
    const stopJobs = jobs.subscribe((ev) => {
      if (ev.type === 'change') load({ force: true });
      else if (ev.type === 'tick' && now() - lastLoadAt >= REFRESH_MS) load();
    });
    load();
    return stopJobs;
  }

  return Object.freeze({ store, load, start });
}

let shared = null;

/** The app's one shared data. The shell calls getAppData().start(); a page calls getAppData().load({ force: true }) after a change. */
export function getAppData() {
  shared ??= createAppData({ api: lazyApi, jobs: { subscribe: (fn) => getJobs().subscribe(fn) }, win: globalThis.window ?? null, fetchJobs: activeJobs, badges: BADGES });
  return shared;
}
