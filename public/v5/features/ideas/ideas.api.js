// App v5 Ideas: every call the screen makes, each one named. Reading only reads. A write is made only on his press. `api(method, path, body)` is
// v2's transport (CSRF, time limits, ApiError). Pure at import.
const enc = encodeURIComponent;

export const loadTopics = (api, status = 'candidate') => api('GET', `/api/topics?status=${status}&all=1`);
export const loadRuns = (api) => api('GET', '/api/research/runs');
/** The videos, for their topic_id: a story that already became a video says so. */
export const loadVideos = (api) => api('GET', '/api/content');
export const runResearch = (api) => api('POST', '/api/research/run');

/**
 * One request per story at a time: a second press while the first is on its way gets the same answer. The server gives the video already made
 * for a story that was made before ({ existing: true }), so a press after a lost answer makes no second video.
 */
export function createMaker(api) {
  const going = new Map();
  return (topicId) => {
    let run = going.get(topicId);
    if (!run) {
      run = api('POST', `/api/topics/${enc(topicId)}/produce`)
        .then((r) => ({ videoId: r?.item?.id ?? '', existing: Boolean(r?.existing) }))
        .finally(() => going.delete(topicId));
      going.set(topicId, run);
    }
    return run;
  };
}

export const dropTopic = (api, id, reason, opts) => api('POST', `/api/topics/${enc(id)}/dismiss`, reason ? { reason } : {}, opts);
export const addLink = (api, body) => api('POST', '/api/evidence', body);
export const flagSource = (api, id, status, note) => api('POST', `/api/evidence/${enc(id)}/status`, { status, note });
export const loadFactPack = (api, id) => api('GET', `/api/topics/${enc(id)}/factpack`);

export const loadDrafts = (api) => api('GET', '/api/ideas/drafts');
export const approveDraft = (api, id) => api('POST', `/api/ideas/drafts/${enc(id)}/approve`);
export const rejectDraft = (api, id) => api('POST', `/api/ideas/drafts/${enc(id)}/reject`);
export const askForDrafts = (api) => api('POST', '/api/ideas/refill');
export const addIdea = (api, idea) => api('POST', '/api/ideas', { idea });
export const loadJob = (api, id) => api('GET', `/api/jobs/${enc(id)}`);

export const loadTrending = (api) => api('GET', '/api/research/trending');
export const refreshTrending = (api) => api('POST', '/api/research/trending/refresh');
export const addTopic = (api, title) => api('POST', '/api/topics', { title });
export const makePicturePost = (api, topicId) => api('POST', '/api/image-posts', { kind: 'news', topicId });

export const loadChannels = (api) => api('GET', '/api/competitors');
export const refreshChannels = (api) => api('POST', '/api/competitors/refresh');
export const useChannelTopic = (api, videoId) => api('POST', `/api/competitors/${enc(videoId)}/topic`);

export const loadSources = (api) => api('GET', '/api/sources');
export const setSource = (api, id, enabled) => api('PUT', `/api/sources/${enc(id)}`, { enabled });
export const createSource = (api, body) => api('POST', '/api/sources', body);
export const deleteSource = (api, id) => api('DELETE', `/api/sources/${enc(id)}`);

export const loadStrong = (api) => api('GET', '/api/topics/strong');
/** The answers of his ready questions, for the one line under the tabs. */
export const loadWorked = (api) => api('GET', '/api/learning/worked');
export const TOPICS_CAP = 200; // GET /api/topics returns at most this many (src/web/api-content.js)
