// App v5 (UI3 parity, slice A): the Settings screen's calls to the existing API (src/web/api-core.js). No new endpoint.
// `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError). The save itself is the older screens' createSaveController: it sends
// PUT /api/settings with only the changed fields and PUT /api/brand-memory with the whole memory when that changed.
import { refusalText } from './settings.model.js';

/** GET /api/settings -> { settings, memory, problems }. The answer also carries values this screen never draws; they are not kept. */
export async function loadSettings(api) {
  const answer = await api('GET', '/api/settings');
  return Object.freeze({
    settings: answer?.settings ?? {},
    memory: answer?.brandMemory ?? {},
    problems: Array.isArray(answer?.problems) ? answer.problems : [],
  });
}

/**
 * The same request function, but a failure comes back with plain words: the save bar shows err.message, and the server's own sentence for
 * a refusal can name a file (a setting that only the laptop's own files may change). The code and status stay for anyone who asks.
 */
export const plainRequests = (api) => async (method, path, body) => {
  try {
    return await api(method, path, body);
  } catch (err) {
    throw Object.assign(new Error(refusalText(err)), { code: err?.code, status: err?.status });
  }
};
