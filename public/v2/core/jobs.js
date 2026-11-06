// R4-V2 P4-B3: the ONE jobs poller of v2 (v1 had 11 pollers plus a 30 s badge poll). It asks which jobs are queued, running or paused:
// every 3 s while there is one, every 15 s otherwise, never while the tab is hidden, one request at a time. The first subscriber starts
// it and the last one stops it. It sends { type: 'tick' | 'change' | 'error' } events; the shell data, <pp-job-status> and the publish
// sheet all listen to this one stream. Pure at import (no timer, no window); defaults are looked up on first use.
import { query } from './query.js';

const ACTIVE = new Set(['queued', 'running', 'paused']);
const MAX_LOOKUPS = 10; // finished jobs resolved per tick: the rest are reported as "gone" (bounded)
const ACTIVE_MS = 3_000;
const IDLE_MS = 15_000;

const contentIdOf = (job) => {
  if (job.payload && typeof job.payload === 'object') return job.payload.contentId ?? null;
  try { return JSON.parse(job.payload_json ?? '{}')?.contentId ?? null; } catch { return null; }
};
const normalize = (j) => Object.freeze({ id: j.id, type: j.type, status: j.status, contentId: contentIdOf(j), error: j.last_error ?? '' });

const browserVisibility = () => ({
  hidden: () => globalThis.document?.visibilityState === 'hidden',
  onChange: (fn) => {
    globalThis.document?.addEventListener('visibilitychange', fn);
    return () => globalThis.document?.removeEventListener('visibilitychange', fn);
  },
});

/** { fetchJobs() -> jobs, lookup(id) -> job, timers, visibility: { hidden(), onChange(fn) -> off } }; every part can be replaced in a test. */
export function createJobsPoller({ fetchJobs, lookup, timers = globalThis, visibility = browserVisibility(), activeMs = ACTIVE_MS, idleMs = IDLE_MS }) {
  const subscribers = new Set();
  let running = false;
  let busy = false;
  let timer = null;
  let failed = false;
  let offVisibility = null;
  let known = new Map(); // id -> job, from the last answer
  let snap = Object.freeze({ jobs: Object.freeze([]), active: 0, at: null });

  const emit = (event) => {
    for (const fn of [...subscribers]) {
      try { fn(event); } catch (err) { console.error('A jobs listener failed', err); }
    }
  };
  const clear = () => { if (timer !== null) { timers.clearTimeout(timer); timer = null; } };
  const schedule = () => {
    clear();
    if (!running || visibility.hidden()) return;
    timer = timers.setTimeout(tick, failed || snap.active === 0 ? idleMs : activeMs);
  };

  async function finishedInfo(prev, index) {
    if (index >= MAX_LOOKUPS) return { id: prev.id, type: prev.type, contentId: prev.contentId, status: 'gone', error: '' };
    try {
      const job = await lookup(prev.id);
      return { id: prev.id, type: job?.type ?? prev.type, contentId: prev.contentId, status: job?.status ?? 'gone', error: job?.last_error ?? '' };
    } catch {
      return { id: prev.id, type: prev.type, contentId: prev.contentId, status: 'gone', error: '' };
    }
  }

  async function tick() {
    timer = null;
    if (!running || busy || visibility.hidden()) return;
    busy = true;
    try {
      const jobs = (await fetchJobs()).filter((j) => ACTIVE.has(j.status)).map(normalize);
      if (!running) return;
      failed = false;
      const first = snap.at === null;
      const ids = new Set(jobs.map((j) => j.id));
      const started = first ? [] : jobs.filter((j) => !known.has(j.id));
      const gone = [...known.values()].filter((j) => !ids.has(j.id));
      const finished = await Promise.all(gone.map(finishedInfo));
      if (!running) return;
      known = new Map(jobs.map((j) => [j.id, j]));
      snap = Object.freeze({ jobs: Object.freeze(jobs), active: jobs.length, at: Date.now() });
      if (started.length || finished.length) emit({ type: 'change', started, finished });
      emit({ type: 'tick', jobs: snap.jobs, active: snap.active });
    } catch (error) {
      failed = true;
      if (running) emit({ type: 'error', error });
    } finally {
      busy = false;
      schedule();
    }
  }

  function begin() {
    running = true;
    offVisibility = visibility.onChange(() => {
      if (!running) return;
      if (visibility.hidden()) clear(); else tickNow();
    });
    if (!visibility.hidden()) tick();
  }

  function stop() {
    running = false;
    clear();
    offVisibility?.();
    offVisibility = null;
    known = new Map();
    snap = Object.freeze({ jobs: Object.freeze([]), active: 0, at: null });
  }

  function tickNow() {
    if (!running || busy) return;
    clear();
    tick();
  }

  function subscribe(fn) {
    subscribers.add(fn);
    if (!running) begin();
    return () => {
      subscribers.delete(fn);
      if (subscribers.size === 0) stop();
    };
  }

  return Object.freeze({ subscribe, snapshot: () => snap, tickNow, stop });
}

// ---------- the real poller ----------
export const lazyApi = async (...args) => (await import('./dom.js')).api(...args);

/** Jobs that are queued, running or paused: three small requests (the server filters by one status), merged by id. */
export async function fetchActiveJobs(api = lazyApi) {
  const lists = await Promise.all(['running', 'queued', 'paused'].map((s) => api('GET', `/api/jobs?status=${s}`)));
  return [...new Map(lists.flat().map((j) => [j.id, j])).values()];
}

/** Shared by every reader for a moment: the poller and the app data never ask twice at once. */
export const activeJobs = () => query('jobs:active', () => fetchActiveJobs(), { ttl: 1000, signal: null });

let shared = null;
/** The one poller of the page. */
export function getJobs() {
  shared ??= createJobsPoller({ fetchJobs: activeJobs, lookup: async (id) => (await lazyApi('GET', `/api/jobs/${encodeURIComponent(id)}`)).job });
  return shared;
}
