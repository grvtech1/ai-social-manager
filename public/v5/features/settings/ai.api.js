// App v5 (UI3 Settings slice B2): the AI group's calls to the existing API (src/web/api-*.js). No new endpoint and no call that spends money:
// every read below only lists things (the models of an AI, the day's numbers of the free AIs, the NAMES of the saved keys). The three instant
// switches use the same PUT /api/settings as the Save bar, with a small patch. `request(method, path, body)` is the Settings screen's own.
const SETTINGS_PATH = '/api/settings';
const HEALTH_PATH = '/api/ai/health';
const SECRETS_PATH = '/api/secrets';

/** GET /api/ai/models?provider=<choice>[&refresh=1]: the models the AI offers with the saved key (a read; the app lists, it does not use the AI). */
export const loadModels = (request, choiceId, { refresh = false } = {}) => request('GET', `/api/ai/models?provider=${encodeURIComponent(choiceId)}${refresh ? '&refresh=1' : ''}`);

/** The day's numbers of the free AIs (read from the app's own counters), or null when it cannot be read: a note, never a reason to stop. */
export const loadHealth = async (request) => { try { return await request('GET', HEALTH_PATH); } catch { return null; } };

/** The list of key slots (names and "saved or not"; a key value is never sent by the app), or null when it cannot be read. */
export const loadKeys = async (request) => { try { return await request('GET', SECRETS_PATH); } catch { return null; } };

/** PUT /api/settings with the small patch of one switch. */
export const saveSwitch = (request, patch) => request('PUT', SETTINGS_PATH, patch);

/** GET /api/settings: what the app holds now (read again after every switch: the value pressed is never trusted). */
export const readSettings = (request) => request('GET', SETTINGS_PATH);
