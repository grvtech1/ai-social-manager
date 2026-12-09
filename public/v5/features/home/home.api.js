// App v5 P1A: Home's calls to the existing API (src/web/api-content.js, src/web/api-preflight.js). No new endpoint.

/** GET /api/preflight -> its data, or null when the endpoint is absent or fails (the band is then hidden). */
export async function loadPreflight(api) {
  try {
    return await api('GET', '/api/preflight');
  } catch {
    return null;
  }
}

/**
 * Starts a video from his own topic: POST /api/topics { title }, then POST /api/topics/:id/produce (queues the script).
 * The two calls are not one step on the server, so `made` (title -> topic id, kept by the page) remembers a topic whose
 * start failed: a retry starts THAT topic instead of making a second one. Resolves to { topicId, item, jobId }.
 */
export async function startVideo(api, title, made) {
  let topicId = made.get(title);
  if (topicId === undefined) {
    topicId = (await api('POST', '/api/topics', { title })).id;
    made.set(title, topicId);
  }
  const started = await api('POST', `/api/topics/${encodeURIComponent(topicId)}/produce`);
  made.delete(title);
  return { topicId, item: started?.item ?? null, jobId: started?.jobId ?? null };
}
