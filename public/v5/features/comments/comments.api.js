// App v5 Comments: every call of the screen and its three tools. `api(method, path, body)` is v2's transport (CSRF, ApiError).
// One method is one request. Nothing here repeats a call by itself: whether a reply may go out again is the server's decision.
const enc = encodeURIComponent;
const comment = (id) => `/api/comments/${enc(id)}`;
const video = (id) => `/api/content/${enc(id)}`;

export function createCommentsApi(api) {
  return Object.freeze({
    list: () => api('GET', '/api/comments?waiting=1'),
    count: () => api('GET', '/api/comments/waiting'),
    posts: () => api('GET', '/api/posts?covers=0'),
    accounts: () => api('GET', '/api/accounts'),
    settings: () => api('GET', '/api/settings'),
    draft: (id) => api('POST', `${comment(id)}/draft`), // -> { reply, method }
    /** Puts his text on the comment as the reply to go. The server cuts at its limit, so the page never hands it a longer one. */
    saveReply: (id, text) => api('PUT', comment(id), { status: 'approved', draft_reply: text }),
    /** Queues the send. `body` = { confirmNotPosted } only after he chose "it is not there" (see queueReplySend). */
    send: (id, body) => (body ? api('POST', `${comment(id)}/send`, body) : api('POST', `${comment(id)}/send`)),
    job: async (id) => (await api('GET', `/api/jobs/${enc(id)}`)).job,
    setStatus: (id, status) => api('PUT', comment(id), { status }),
    topic: (id) => api('POST', `${comment(id)}/topic`),
    fetchNow: () => api('POST', '/api/comments/fetch'),
    listStatus: (status) => api('GET', `/api/comments?status=${enc(status)}`),
    cancelJob: (id) => api('POST', `/api/jobs/${enc(id)}/cancel`),
    importLines: (body) => api('POST', '/api/comments/import', body),
    corrections: () => api('GET', '/api/corrections'),
    addCorrection: (claimText, reason) => api('POST', '/api/corrections', { claimText, reason }),
    setCorrection: (id, status) => api('POST', `/api/corrections/${enc(id)}/status`, { status }),
    dmList: () => api('GET', '/api/keyword-dm'),
    dmOne: (id) => api('GET', `${video(id)}/keyword-dm`),
    dmSave: (id, rule) => api('PUT', `${video(id)}/keyword-dm`, rule),
    dmCheck: (id) => api('POST', `${video(id)}/keyword-dm/check`), // a dry run: reads Instagram, sends nothing
    comparePlan: (id) => api('GET', `/api/ai/compare/plan?task=comments&target=${enc(id)}`),
    compareStart: (id) => api('POST', '/api/ai/compare', { task: 'comments', target: id }),
    compareRun: (runId) => api('GET', `/api/ai/compare/${enc(runId)}`),
    comparePick: (runId, label) => api('POST', `/api/ai/compare/${enc(runId)}/pick`, { label }),
  });
}
