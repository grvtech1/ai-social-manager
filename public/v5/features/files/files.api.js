// UI3 "Your files": the server calls. `api(method, path, body, opts)` is v2's transport: it returns the answer's `data` and
// throws an ApiError with the server's plain message and hint. Nothing here costs money or leaves the laptop.
const enc = encodeURIComponent;

export const filesApi = (api) => Object.freeze({
  list: ({ kind = '', q = '', after = '' } = {}) => {
    const params = new URLSearchParams(Object.entries({ kind, q, after }).filter(([, value]) => value)).toString();
    return api('GET', `/api/files${params ? `?${params}` : ''}`);
  },
  // His word that it shows nothing private: sent only from his own press.
  looked: (id) => api('POST', `/api/assets/${enc(id)}/privacy-checked`, {}),
  remove: (id) => api('DELETE', `/api/assets/${enc(id)}`),
  // The file itself as the body; `params` from add.model.js. No time limit: a screen recording is converted inside the request.
  add: (file, params) => api('POST', `/api/assets?${new URLSearchParams(params)}`, file, { raw: true, headers: { 'Content-Type': file.type || 'application/octet-stream' } }),
});
