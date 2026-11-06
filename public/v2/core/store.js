// R4-V2 P4-B3: createStore() (an immutable store) and the shared app data: ONE snapshot of videos, counts and problems that Today, the
// Videos list and the shell badges all read, so they cannot disagree (plan X6). Loading goes through query() (deduped, short ttl);
// the jobs poller says when to reload. Pure at import; the real api and window are looked up on first use. API: R4-P4-DATA-CORE-API.md.
import { query, invalidate } from './query.js';
import { getJobs, activeJobs, lazyApi } from './jobs.js';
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
 */
export function createAppData({ api, query: ask = query, invalidate: drop = invalidate, jobs, win = null, now = Date.now, fetchJobs }) {
  const store = createStore({ status: 'idle', snapshot: null, error: null, loadedAt: null });
  let inflight = null;
  let lastLoadAt = -Infinity;
  const opts = { ttl: TTL_MS, signal: null }; // app-wide data: a route change must not cancel it

  async function run() {
    if (!store.get().snapshot) store.patch({ status: 'loading' });
    try {
      const [overview, items, posts, active] = await Promise.all([
        ask('app:overview', () => api('GET', '/api/overview'), opts),
        ask('app:content', () => api('GET', '/api/content'), opts),
        ask('app:posts', () => api('GET', '/api/posts'), opts),
        ask('app:jobs', fetchJobs, opts),
      ]);
      const snap = snapshot({ videos: buildVideos({ items, posts, jobs: active }), overview });
      store.set({ status: 'ready', snapshot: snap, error: null, loadedAt: now() });
      win?.dispatchEvent(new CustomEvent('app:counts', { detail: appCountsDetail(snap) }));
    } catch (err) {
      store.patch({ status: 'error', error: String(err?.message ?? err) }); // the last good snapshot stays
    } finally {
      lastLoadAt = now();
    }
  }

  /** Reads everything once; callers that arrive meanwhile share it. `force` skips the short cache (use it after a change). Never rejects. */
  function load({ force = false } = {}) {
    if (inflight) return force ? inflight.then(() => load({ force })) : inflight;
    if (force) KEYS.forEach(drop);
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
  shared ??= createAppData({ api: lazyApi, jobs: { subscribe: (fn) => getJobs().subscribe(fn) }, win: globalThis.window ?? null, fetchJobs: activeJobs });
  return shared;
}
