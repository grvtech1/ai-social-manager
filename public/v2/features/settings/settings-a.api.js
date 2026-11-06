// R4-V2 P7-S1: the settings calls the three sections share. GET /api/settings is one shared query (same key everywhere: one request);
// a save is PUT /api/settings with a nested patch of the changed fields only, then the shared answer is dropped so the next read is fresh.
// Writes are laptop only on the server (src/web/http.js): a phone gets the code laptop_only, which the pages show in words.
import { query, invalidate } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';

export const SETTINGS_TTL_MS = 5_000;
const SETTINGS_KEY = 'settings:all';

/** The whole answer { settings, problems, aiPause, brandMemory }. */
export const loadSettings = (deps = {}) => (deps.ask ?? query)(SETTINGS_KEY, () => (deps.call ?? lazyApi)('GET', '/api/settings'), { ttl: SETTINGS_TTL_MS });

/** Saves a nested patch; resolves to the fresh answer. The shell hears about it through the same event v1 sent. */
export async function saveSettings(patch, deps = {}) {
  await (deps.call ?? lazyApi)('PUT', '/api/settings', patch);
  invalidate(SETTINGS_KEY);
  globalThis.dispatchEvent?.(new Event('app:settings-changed'));
  return loadSettings(deps);
}
