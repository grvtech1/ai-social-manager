// UI3 "Your files": the server calls. `api(method, path, body, opts)` is v2's transport: it returns the answer's `data` and
// throws an ApiError with the server's plain message and hint. Nothing here costs money. Only the clip search and the clip
// download leave the laptop, and only from his own press.
const enc = encodeURIComponent;

const queryOf = (values) => new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();

export const filesApi = (api) => Object.freeze({
  list: ({ kind = '', q = '', after = '' } = {}) => {
    const params = queryOf({ kind, q, after });
    return api('GET', `/api/files${params ? `?${params}` : ''}`);
  },
  // His word that it shows nothing private: sent only from his own press.
  looked: (id) => api('POST', `/api/assets/${enc(id)}/privacy-checked`, {}),
  remove: (id) => api('DELETE', `/api/assets/${enc(id)}`),
  // The file itself as the body; `params` from add.model.js or record.model.js. No time limit: a screen recording is
  // converted inside the request.
  add: (file, params) => api('POST', `/api/assets?${new URLSearchParams(params)}`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } }),

  // The laptop notes where the mouse is while he records a whole screen.
  trackStart: () => api('POST', '/api/screen-record/start', {}),
  trackStop: (trackId) => api('POST', '/api/screen-record/stop', { trackId }),

  // Private text in a screen recording.
  screen: (id) => api('GET', `/api/assets/${enc(id)}/screen`),
  scan: (id) => api('POST', `/api/assets/${enc(id)}/screen/scan`, {}),
  keep: (id, itemId, keep, at) => api('POST', `/api/assets/${enc(id)}/screen/items/${enc(itemId)}`, { keep, at }),

  // A free clip.
  stockSearch: (q) => api('GET', `/api/stock/search?q=${enc(q)}`, undefined, { timeoutMs: 30_000 }),
  stockAdd: (videoId, contentId = '') => api('POST', '/api/files/stock', { videoId, ...(contentId ? { contentId } : {}) }),

  // Another file in the place of a missing one: the change goes into the video's Edit work.
  choices: (assetId, contentId) => api('GET', `/api/files/replace?${queryOf({ asset: assetId, video: contentId })}`),
  draft: (contentId) => api('GET', `/api/content/${enc(contentId)}/editor`),
  relink: (contentId, rev, assetId, replacementAssetId) => api('POST', `/api/content/${enc(contentId)}/editor/command`, { rev, command: { type: 'asset.relink', assetId, replacementAssetId } }),
});
