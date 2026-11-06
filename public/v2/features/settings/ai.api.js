// R4-V2 P7-S1: AI and keys data. Reads use the shared query; a key typed into a field is sent once in the body of PUT /api/secrets/:name and
// is never returned, kept, logged or put into a message. The server answers GET /api/secrets with names and "configured" only.
// Real endpoints: public/js/views/setup.js (ai, secrets), ai-chooser.js and src/web/api-*.js (v1 consumers).
import { query, invalidate } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { loadSettings, saveSettings } from './settings-a.api.js';
import { secretRows } from './secrets.model.js';

const TTL_MS = 5_000;
const SECRETS_KEY = 'settings:secrets';

async function soft(promise, fallback = null) {
  try { return await promise; } catch (err) { if (err?.name === 'AbortError') throw err; return fallback; }
}

/** The key list as the page may see it (names, labels, is-set, dates). */
export async function loadSecrets(deps = {}) {
  const list = await (deps.ask ?? query)(SECRETS_KEY, () => (deps.call ?? lazyApi)('GET', '/api/secrets'), { ttl: TTL_MS });
  return secretRows(list);
}

/** Everything the AI tab needs. Extras (health of the free AIs, readiness of the free tools) fall back to null. */
export async function loadAi(deps = {}) {
  const ask = deps.ask ?? query;
  const call = deps.call ?? lazyApi;
  const [answer, secrets, health, tools] = await Promise.all([
    loadSettings(deps),
    loadSecrets(deps),
    soft(ask('settings:ai-health', () => call('GET', '/api/ai/health'), { ttl: TTL_MS })),
    soft(ask('settings:tools', () => call('GET', '/api/production/tools'), { ttl: TTL_MS })),
  ]);
  return { settings: answer.settings, aiPause: answer.aiPause ?? null, problems: answer.problems ?? [], secrets, legBudgets: health?.legs ?? [], tools };
}

/** The models a provider offers with the saved key. { models: [{ id, price }], source: 'live'|'cached', note, keySet }. */
export const loadModels = (choiceId, { refresh = false } = {}, deps = {}) => (deps.call ?? lazyApi)('GET', `/api/ai/models?provider=${encodeURIComponent(choiceId)}${refresh ? '&refresh=1' : ''}`);

/** Saves a key. The value goes to the server and nowhere else. */
export async function saveSecret(name, value, deps = {}) {
  await (deps.call ?? lazyApi)('PUT', `/api/secrets/${encodeURIComponent(name)}`, { value });
  invalidate(SECRETS_KEY);
  invalidate('settings:ai-health');
}

export async function removeSecret(name, deps = {}) {
  await (deps.call ?? lazyApi)('DELETE', `/api/secrets/${encodeURIComponent(name)}`);
  invalidate(SECRETS_KEY);
  invalidate('settings:ai-health');
}

export { saveSettings };
