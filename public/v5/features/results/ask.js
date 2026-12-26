// Results: ask the platform for one post's numbers (POST /api/posts/:id/collect) and watch the job until it ends.
import { createJobWatch } from '../ideas/job-watch.js';

const EVERY_MS = 2000;
const LOOKS = 45; // a minute and a half, then it stops looking

/**
 * -> { end: 'error', err } when the press itself failed, else { end: 'done' | 'failed' | 'later' | 'slow', job }. It never answers once the
 * page was left (`live()` is false).
 */
export async function askPlatform({ api, timers = globalThis, live, postId, label }) {
  let started;
  try {
    // `label`: the check-in this answers, so that what comes back closes it, as typed numbers do.
    started = await api('POST', `/api/posts/${encodeURIComponent(postId)}/collect`, label ? { label } : undefined);
  } catch (err) {
    return { end: 'error', err };
  }
  return new Promise(resolve => {
    createJobWatch({ api, timers, alive: live }, { every: EVERY_MS, looks: LOOKS, onEnd: (end, job) => resolve({ end, job }) }).start(started.id);
  });
}

/** The connected platforms, or none when the accounts cannot be read (typing still works). */
export async function connectedPlatforms(api) {
  try {
    const accounts = await api('GET', '/api/accounts');
    return Object.fromEntries(['youtube', 'instagram', 'facebook'].map(p => [p, accounts?.[p]?.status === 'connected']));
  } catch {
    return {};
  }
}
