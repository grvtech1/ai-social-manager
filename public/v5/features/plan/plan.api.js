// UI3 step 11 (B1): the picture plan screen's calls. `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError): it
// returns the answer's `data` and throws an ApiError with the server's plain message and hint. Nothing here costs money.
const enc = encodeURIComponent;

export const planApi = (api) => Object.freeze({
  // The storyboard answer: versionId, points (seconds, flags, page), plan (approval, check of scene 1, what approving starts), video, canWrite, job.
  read: (id) => api('GET', `/api/content/${enc(id)}/storyboard`),
  // The video itself, for its name and language (the storyboard answer has neither).
  video: (id) => api('GET', `/api/content/${enc(id)}`),
  // His word that a captured page shows no private details. The plan cannot be approved before it.
  looked: (assetId) => api('POST', `/api/assets/${enc(assetId)}/privacy-checked`, {}),
  // Makes the plan (a job; one at a time per video: a second press returns the same job). Answer: the job { id, status }. Laptop only.
  make: (id, versionId, asks = null) => api('POST', `/api/content/${enc(id)}/storyboard`, { ...(versionId ? { versionId } : {}), ...(asks ? { asks } : {}) }),
  // Approves exactly the plan the screen showed: `versionId` is the answer's versionId, and the server refuses an older one (409).
  // Answer: { versionNo | already, queued?, waitingFor? }. Never sent again by itself after a lost reply: read the plan first.
  // The changes to one scene. Each names the version the screen showed, so a stale screen changes nothing (409).
  place: (id, sceneId, layout, versionId) => api('PUT', `/api/content/${enc(id)}/storyboard/${enc(sceneId)}/layout`, { layout, versionId }),
  clip: (id, body) => api('POST', `/api/content/${enc(id)}/clips`, body),
  page: (id, body) => api('POST', `/api/content/${enc(id)}/clips/page`, body),
  card: (id, body) => api('POST', `/api/content/${enc(id)}/clips/motion`, body),
  move: (id, sceneId, dir, versionId) => api('POST', `/api/content/${enc(id)}/points/${enc(sceneId)}/move`, { dir, versionId }),
  takeOut: (id, sceneId, versionId) => api('DELETE', `/api/content/${enc(id)}/points/${enc(sceneId)}`, { versionId }),
  split: (id, sceneId, wordIndex, versionId) => api('POST', `/api/content/${enc(id)}/points/${enc(sceneId)}/split`, { wordIndex, versionId }),
  twice: (id, sceneId, versionId) => api('POST', `/api/content/${enc(id)}/points/${enc(sceneId)}/again`, { versionId }),
  // His order in words: a job, one at a time per video; what became of it is `chat` in read().
  // `asks`: the edit, the files and the reader of read(), so that nothing is asked about another one.
  say: (id, text, asks = null) => api('POST', `/api/content/${enc(id)}/chat`, { text, ...(asks ? { asks } : {}) }),
  // The quick video, a small picture made on this laptop (a job; it changes no version): { allowed, preview, job }.
  quick: (id) => api('GET', `/api/content/${enc(id)}/preview`),
  makeQuick: (id) => api('POST', `/api/content/${enc(id)}/preview`, {}),
  approve: (id, versionId) => (typeof versionId === 'string' && versionId
    ? api('POST', `/api/content/${enc(id)}/storyboard/approve`, { versionId })
    : Promise.reject(new TypeError('Approve needs the version the screen showed'))),
});
