// App v5 P1A: Home's calls to the existing API (src/web/api-content.js, src/web/api-preflight.js). No new endpoint.
import { setupDone } from './home.model.js';

/** GET /api/preflight -> its data, or null when the endpoint is absent or fails (the band is then hidden). */
export async function loadPreflight(api) {
  try {
    return await api('GET', '/api/preflight');
  } catch {
    return null;
  }
}

/** Is a phone added? A paired phone is refused this page (laptop_only), which answers it too. null when it cannot be told. */
async function phoneAdded(api) {
  try {
    const answer = await api('GET', '/api/phone');
    return Boolean(answer?.serving && answer.devices?.length > 0);
  } catch (err) {
    return err?.code === 'laptop_only' ? true : null;
  }
}

/** The count in the head of the setup list -> { done, total }, or null when a reading failed. */
export async function loadSetupDone(api) {
  try {
    const [core, accounts, phone] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/accounts'), phoneAdded(api)]);
    return setupDone({ settings: core?.settings, accounts, phone });
  } catch {
    return null;
  }
}

/**
 * Starts a video from his own topic: POST /api/topics { title }, then POST /api/topics/:id/produce (queues the script).
 * The two calls are not one step on the server, so `made` (title -> topic id, kept by the page) remembers a topic whose
 * start failed: a retry starts THAT topic instead of making a second one (unless the server said 404 or 400: then it is forgotten).
 * Resolves to { topicId, item, jobId }.
 */
export async function startVideo(api, title, made) {
  let topicId = made.get(title);
  if (topicId === undefined) {
    topicId = (await api('POST', '/api/topics', { title })).id;
    made.set(title, topicId);
  }
  let started;
  try {
    started = await api('POST', `/api/topics/${encodeURIComponent(topicId)}/produce`);
  } catch (err) {
    if (err?.status === 404 || err?.status === 400) made.delete(title); // the topic is gone or expired: a retry needs a fresh one
    throw err;
  }
  made.delete(title);
  return { topicId, item: started?.item ?? null, jobId: started?.jobId ?? null };
}
