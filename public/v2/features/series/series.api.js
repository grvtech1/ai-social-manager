// Phase 1: data layer for the Series page. All calls go through the shared query/api.
// Pure module — no DOM references.
export const BASE = '/api/riso';

/** GET /api/riso/status */
export async function fetchStatus(api) {
  return api('GET', `${BASE}/status`);
}

/** GET /api/riso/takes/space (Phase 7) */
export async function fetchTakesSpace(api) {
  return api('GET', `${BASE}/takes/space`);
}

/** POST /api/riso/takes/free (Phase 7): deletes only the .wav takes of the chosen runs */
export async function freeTakes(api, runIds) {
  return api('POST', `${BASE}/takes/free`, { runIds });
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

/** GET /api/riso/voice/accounts — accounts available for Kaggle voice runs. */
export async function fetchVoiceAccounts(api) {
  return api('GET', `${BASE}/voice/accounts`);
}

/** POST /api/riso/episodes/:id/voice {account?, seeds?} — start a Kaggle voice run. Laptop only. */
export async function startVoiceRun(api, id, { account, seeds } = {}) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/voice`, { account, seeds });
}

/** POST /api/riso/voice/:runId/cancel — cancel an active voice run. Laptop only. */
export async function cancelVoiceRun(api, runId) {
  return api('POST', `${BASE}/voice/${encodeURIComponent(runId)}/cancel`);
}

/** POST /api/riso/episodes/:id/voice/local {runDir} — register local takes as a done voice step. Laptop only. */
export async function localVoiceRun(api, id, runDir) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/voice/local`, { runDir });
}

/** POST /api/riso/episodes/:id/pick {overrides?} — enqueue a riso.pick job. Laptop only. */
export async function pickTakes(api, id, { overrides } = {}) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/pick`, { overrides });
}

/** GET /api/riso/steps/:id/takes — get takes for a pick step. */
export async function fetchTakes(api, stepId) {
  return api('GET', `${BASE}/steps/${encodeURIComponent(stepId)}/takes`);
}

/** POST /api/riso/steps/:id/accept — accept a done step (pick or stills). Laptop only. */
export async function acceptStep(api, stepId) {
  return api('POST', `${BASE}/steps/${encodeURIComponent(stepId)}/accept`);
}

/** POST /api/riso/episodes/:id/timeline — enqueue a riso.timeline job. Laptop only. */
export async function buildTimeline(api, id) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/timeline`);
}

/** POST /api/riso/episodes/:id/stills — enqueue a riso.stills job. Laptop only. */
export async function makeStills(api, id) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/stills`);
}

/** POST /api/riso/episodes/:id/note {text} — append a note to notes-for-claude.md. Laptop only. */
export async function sendNote(api, id, text) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/note`, { text });
}

/** POST /api/riso/episodes/:id/render {voiceDir} — enqueue a riso.render job. Laptop only. */
export async function renderEpisode(api, id, voiceDir) {
  return api('POST', `${BASE}/episodes/${encodeURIComponent(id)}/render`, { voiceDir });
}

/** POST /api/riso/steps/:id/cancel — cancel a queued or running render step. Laptop only. */
export async function cancelStep(api, stepId) {
  return api('POST', `${BASE}/steps/${encodeURIComponent(stepId)}/cancel`);
}
