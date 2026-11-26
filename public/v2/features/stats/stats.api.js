// R4-V2 P6-B3: Stats data. loadStats() reads what the page needs through the shared query (deduped, aborted when the route changes) and
// the shared app data (for the uploads that failed, so a missing number can say "failed"). buildStats() (stats.model.js) is pure.
// Pure at import: no DOM, no network; the real api is looked up on first use, so this file runs under node --test.
import { query } from '../../core/query.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { failures } from '../../shared/status-model.js';
import { buildStats } from './stats.model.js';

export const WHY_PATH = '/api/analytics/why-views';
export const DUE_PATH = '/api/analytics/due';
const TTL_MS = 10_000;

/** An extra that may fail: its absence never blanks the page. A cancelled request (route change) is not an "extra failure". */
async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/** ['<content id>:<platform>'] for every upload that failed, from the shared video list. */
export function failedUploads(videos) {
  return (videos ?? []).flatMap((v) => failures(v)).filter((f) => f.source === 'post' && f.platform && f.fix !== 'check').map((f) => `${f.videoId}:${f.platform}`);
}

/**
 * deps (tests replace them): appData (getAppData()), ask (query), api(method, path), now.
 * Rejects only when the numbers themselves (why-views) cannot be read; the due count and the failed uploads fall back to "unknown".
 */
export async function loadStats(deps = {}) {
  const { appData = getAppData(), ask = query, api = lazyApi, now = Date.now() } = deps;
  const get = (key, path) => ask(key, () => api('GET', path), { ttl: TTL_MS });
  const [why, due] = await Promise.all([get('stats:why', WHY_PATH), soft(get('stats:due', DUE_PATH), null), soft(appData.load(), null)]);
  const videos = appData.store.get().snapshot?.videos ?? [];
  const published = appData.store.get().snapshot?.live ?? null; // the shared count of live videos: the same number Today and Videos show
  return buildStats(why, { now, failed: failedUploads(videos), due: Array.isArray(due) ? due.length : null, published });
}
