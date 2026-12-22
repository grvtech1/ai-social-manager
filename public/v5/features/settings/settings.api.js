// App v5 (UI3 parity, slice A): the Settings screen's calls to the existing API (src/web/api-core.js). No new endpoint.
// `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError). The save itself is the older screens' createSaveController: it sends
// PUT /api/settings with only the changed fields and PUT /api/brand-memory with the whole memory when that changed.
import { refusalOf } from './settings.refusal.js';

/**
 * GET /api/settings -> { settings, memory, problems, aiPause }. aiPause is only the name of the main AI that is skipped for now (or null): the app's own
 * reason text is not kept. The answer also carries values this screen never draws; they are not kept.
 */
export async function loadSettings(api) {
  const answer = await api('GET', '/api/settings');
  return Object.freeze({
    settings: answer?.settings ?? {},
    memory: answer?.brandMemory ?? {},
    problems: Array.isArray(answer?.problems) ? answer.problems : [],
    aiPause: typeof answer?.aiPause?.model === 'string' && answer.aiPause.model.trim() ? Object.freeze({ model: answer.aiPause.model }) : null,
  });
}

/**
 * The same request function, but a failure comes back with plain words: the save bar shows err.message, and the server's own sentence for
 * a refusal can name a file (a setting that only the laptop's own files may change). The code and status stay for anyone who asks, and `path` is
 * the setting a refusal is about (the page focuses it), or null.
 */
export const plainRequests = (api) => async (method, path, body, opts) => {
  try {
    return await (opts === undefined ? api(method, path, body) : api(method, path, body, opts)); // a 4th argument (a raw upload) goes through as it is; a request without one is called exactly as before
  } catch (err) {
    const { text, path: field } = refusalOf(err);
    // The Facebook Pages a "choose a Page" answer lists are the one thing a caller needs from `details`; nothing else of it comes through.
    const pages = err?.code === 'choose_page' && Array.isArray(err.details?.pages) ? { details: { pages: err.details.pages } } : {};
    // The Series list card names the item a refusal is about by its place ("series.2.durationSeconds"): only those paths come through, never the app's words.
    const places = err?.code === 'validation_failed' && Array.isArray(err.details)
      ? { problems: err.details.map((d) => d?.path).filter((p) => typeof p === 'string' && (p === 'series' || p.startsWith('series.'))) } : {};
    throw Object.assign(new Error(text), { code: err?.code, status: err?.status, path: field }, pages, places);
  }
};
