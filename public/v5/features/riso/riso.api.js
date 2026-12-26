// The paper reel desk's calls (src/web/api-riso.js, api-riso-content.js, api-core.js). `api(method, path, body)` is v2's transport: it gives
// the answer's `data` and throws an ApiError with the server's plain message and hint. Every write here is one press of his.
const enc = encodeURIComponent;
const RISO = '/api/riso';

export const risoApi = (api) => Object.freeze({
  settings: () => api('GET', '/api/settings'),
  status: () => api('GET', `${RISO}/status`),
  list: () => api('GET', `${RISO}/episodes`),
  add: (reel) => api('POST', `${RISO}/episodes`, { reel }),
  episode: (id) => api('GET', `${RISO}/episodes/${enc(id)}`),
  jobs: () => api('GET', '/api/jobs'),
  job: (id) => api('GET', `/api/jobs/${enc(id)}`),
  video: (id) => api('GET', `/api/content/${enc(id)}`),
  takes: (stepId) => api('GET', `${RISO}/steps/${enc(stepId)}/takes`),
  accounts: () => api('GET', `${RISO}/voice/accounts`),
  week: () => api('GET', '/api/cloud/accounts'),
  redraw: (contentId) => api('POST', `${RISO}/from-content`, { contentId }),
  voice: (id, account) => api('POST', `${RISO}/episodes/${enc(id)}/voice`, { account }),
  localVoice: (id, runDir) => api('POST', `${RISO}/episodes/${enc(id)}/voice/local`, { runDir }),
  stopVoice: (runId) => api('POST', `${RISO}/voice/${enc(runId)}/cancel`, {}),
  pick: (id, overrides) => api('POST', `${RISO}/episodes/${enc(id)}/pick`, { overrides }),
  accept: (stepId) => api('POST', `${RISO}/steps/${enc(stepId)}/accept`, {}),
  timing: (id) => api('POST', `${RISO}/episodes/${enc(id)}/timeline`, {}),
  pictures: (id) => api('POST', `${RISO}/episodes/${enc(id)}/stills`, {}),
  render: (id, voiceDir) => api('POST', `${RISO}/episodes/${enc(id)}/render`, { voiceDir }),
  stopRender: (stepId) => api('POST', `${RISO}/steps/${enc(stepId)}/cancel`, {}),
  stopJob: (jobId) => api('POST', `/api/jobs/${enc(jobId)}/cancel`, {}),
  file: (id, mode) => api('POST', `${RISO}/episodes/${enc(id)}/file`, { mode }),
  note: (id, text) => api('POST', `${RISO}/episodes/${enc(id)}/note`, { text }),
});

export const sheetUrl = (stepId) => `${RISO}/steps/${enc(stepId)}/sheet.jpg`;
export const audioUrl = (stepId, name) => `${RISO}/steps/${enc(stepId)}/audio/${enc(name)}`;
export const videoUrl = (stepId) => `${RISO}/steps/${enc(stepId)}/video`;
