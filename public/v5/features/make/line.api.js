// UI3, one line of the video on Make: the calls behind "Use my own file", the AI clip box and "Other tries". `api(method,
// path, body)` is v2's transport: it returns the answer's `data` and throws an ApiError with the server's plain message.
// Nothing here costs money. clips, savePackage and chooseTries make a new version: each goes out from one press of his.
const enc = encodeURIComponent;

export const lineApi = (api) => Object.freeze({
  presenter: (id) => api('GET', `/api/content/${enc(id)}/presenter`),
  aiClips: (id) => api('GET', `/api/content/${enc(id)}/ai-clips`),
  files: (id) => api('GET', `/api/assets?content_id=${enc(id)}`),
  detail: (id) => api('GET', `/api/content/${enc(id)}`),
  draft: (id) => api('GET', `/api/content/${enc(id)}/editor`),
  draftReset: (id, rev) => api('POST', `/api/content/${enc(id)}/editor/reset`, { rev }),
  clips: (id, body) => api('POST', `/api/content/${enc(id)}/clips`, body),
  savePackage: (id, pkg, versionId, note, believes) => api('PUT', `/api/content/${enc(id)}/package`, { package: pkg, note, expectedVersionId: versionId, expectedApprovalId: believes.approvalId, expectedWaitingPostIds: believes.waitingPostIds }),
  tries: (id) => api('GET', `/api/content/${enc(id)}/voice-candidates`),
  chooseTries: (id, versionId, selections) => api('POST', `/api/content/${enc(id)}/voice-candidates/select`, { versionId, selections }),
});
