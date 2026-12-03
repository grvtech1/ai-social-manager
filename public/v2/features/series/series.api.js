// Phase 1: data layer for the Series page. All calls go through the shared query/api.
// Pure module — no DOM references.
export const BASE = '/api/riso';

/** GET /api/riso/status */
export async function fetchStatus(api) {
  return api('GET', `${BASE}/status`);
}

/** GET /api/riso/episodes */
export async function fetchEpisodes(api) {
  return api('GET', `${BASE}/episodes`);
}

/** POST /api/riso/episodes {reel} */
export async function registerEpisode(api, reel) {
  return api('POST', `${BASE}/episodes`, { reel });
}

/** GET /api/riso/episodes/:id */
export async function fetchEpisode(api, id) {
  return api('GET', `${BASE}/episodes/${encodeURIComponent(id)}`);
}

/** POST /api/riso/episodes/:id/file {mode} — enqueue a riso.file job (dry or save). */
export async function fileEpisode(api, id, mode) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/file`, { mode });
}

/** GET /api/jobs/:id — fetch one job row for polling. */
export async function fetchJob(api, id) {
  return api('GET', `/api/jobs/${encodeURIComponent(id)}`);
}
