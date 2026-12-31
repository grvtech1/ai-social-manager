// The Takes screen's calls (src/web/api-takes.js, api-content.js, api-core.js). `api(method, path, body)` is v2's transport:
// it returns the answer's `data` and throws an ApiError with the server's plain message and hint.
const enc = encodeURIComponent;

export const takesApi = (api) => Object.freeze({
  takes: (id) => api('GET', `/api/content/${enc(id)}/takes`),
  words: (id) => api('GET', `/api/content/${enc(id)}/takes/words`),
  // The video itself, for its name, language and whether it is approved.
  video: (id) => api('GET', `/api/content/${enc(id)}`),
  jobs: () => api('GET', '/api/jobs'),
  // The take's light copy for the player: { state: 'ready', url } | { state: 'making' | 'failed' | 'skipped' }.
  proxy: (takeId) => api('POST', `/api/takes/${enc(takeId)}/proxy`, {}),
  // The parts of a take never to use; the whole list is sent each time.
  exclude: (takeId, ranges) => api('PUT', `/api/assets/${enc(takeId)}/exclude`, { ranges }),
  // `reader`: who the page says reads the words. `again`: takes to listen to once more. `takeIds`: the takes without words that the page shows; they are listened to as well. `asks`: what the page showed of the takes, as the server gave it.
  hear: (id, again, reader, takeIds = null, asks = null) => api('POST', `/api/content/${enc(id)}/takes/transcribe`, { ...(again.length ? { again } : {}), ...(reader ? { reader } : {}), ...(takeIds ? { takeIds } : {}), ...(asks ? { asks } : {}) }),
  stop: (jobId) => api('POST', `/api/jobs/${enc(jobId)}/cancel`, {}),
  // The words of takes that wait two minutes for more of them are written now.
  start: (id) => api('POST', `/api/content/${enc(id)}/takes/start`, {}),
  choose: (id, asks = null) => api('POST', `/api/content/${enc(id)}/takes/plan`, asks ? { asks } : {}),
  join: (id) => api('POST', `/api/content/${enc(id)}/takes/join`, {}),
  remove: (takeId) => api('DELETE', `/api/assets/${enc(takeId)}`),
  // "Your lines": the draft of Edit with every take's words, one change in it, and the check before it.
  editor: (id) => api('GET', `/api/content/${enc(id)}/editor`),
  draftReset: (id, rev) => api('POST', `/api/content/${enc(id)}/editor/reset`, { rev }),
  command: (id, rev, command) => api('POST', `/api/content/${enc(id)}/editor/command`, { rev, command }),
  lineWords: (id, ask) => api('GET', `/api/content/${enc(id)}/editor/line-words?${new URLSearchParams(ask)}`),
});
