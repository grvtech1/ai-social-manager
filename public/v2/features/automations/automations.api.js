// R4-V2 P6-CAL: Automations data and the server calls. loadAutomations() reads the settings and the pauses (one cheap request: GET /api/settings
// carries both) and the recent jobs through the shared query (deduped, aborted when the route changes); the videos come from the shared app data
// (the next upload). The calls are the v1 endpoints (public/js/views/operations.js and setup.js), unchanged. Pure at import: no DOM, no network.
import { query, invalidate } from '../../core/query.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';

const TTL_MS = 2_000;
export const KEYS = Object.freeze({ settings: 'automations:settings', jobs: 'automations:jobs' });

/** An extra that may fail: its absence never blanks the page. A cancelled request (route change) is passed on. */
async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/** The shell keeps the shared app data fresh (getAppData().start()): a page reads what is there and asks only when nothing has loaded yet, so a store change
 *  never starts another load (a page that repaints on a store change would otherwise loop). */
const ensureShared = (appData) => (appData.store.get().snapshot ? Promise.resolve() : soft(appData.load(), null));

/**
 * deps (tests replace them): appData, ask (query), api(method, path). Rejects only when the settings cannot be read.
 * A failing job list leaves the routines without a last run (jobsFailed); a failing shared load leaves the next upload as "Nothing scheduled".
 */
export async function loadAutomations({ appData = getAppData(), ask = query, api = lazyApi } = {}) {
  const [config, jobs] = await Promise.all([
    ask(KEYS.settings, () => api('GET', '/api/settings'), { ttl: TTL_MS }),
    soft(ask(KEYS.jobs, () => api('GET', '/api/jobs'), { ttl: TTL_MS }), null),
    ensureShared(appData),
  ]);
  return {
    settings: config.settings, ops: config.ops, defaults: config.defaults ?? {},
    jobs: Array.isArray(jobs) ? jobs : [], jobsFailed: !Array.isArray(jobs),
    videos: appData.store.get().snapshot?.videos ?? [],
  };
}

/** The next load asks the server again (after a switch, a pause, a run). */
export function forgetAutomations(drop = invalidate) {
  Object.values(KEYS).forEach((key) => drop(key));
}

/** change = togglePatch() of the model: a settings patch or a pause. */
export async function applyToggle(send, change) {
  if (!change) throw new TypeError('applyToggle needs a change');
  if (change.kind === 'settings') return send('PUT', '/api/settings', change.patch);
  return send('POST', '/api/ops/pause', { component: change.component, paused: change.paused });
}
export const resume = (send, component) => send('POST', '/api/ops/pause', { component, paused: false });
export const setStop = (send, on) => send('POST', '/api/ops/emergency-stop', { on: Boolean(on) });
export const runNow = (send, type) => send('POST', `/api/jobs/run/${encodeURIComponent(type)}`);
