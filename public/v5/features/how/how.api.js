// The calls of "How it looks". `api(method, path, body)` is v2's transport (CSRF, ApiError with the server's message and code).
// Only `save` changes anything; nothing here leaves the laptop.
const enc = encodeURIComponent;

export const howApi = (api) => Object.freeze({
  // Who is on screen now, the files there are, and the lines with their pictures.
  presenter: (id) => api('GET', `/api/content/${enc(id)}/presenter`),
  // The version on screen, the half screen's order, the card style, and whether this is the laptop.
  storyboard: (id) => api('GET', `/api/content/${enc(id)}/storyboard`),
  coldOpen: (id) => api('GET', `/api/content/${enc(id)}/cold-open`),
  // His unsaved changes on Edit (a new version would leave them behind) and his takes, for the still.
  editor: (id) => api('GET', `/api/content/${enc(id)}/editor`),
  video: (id) => api('GET', `/api/content/${enc(id)}`),
  // What the press would start: saves nothing.
  check: (id, body) => api('POST', `/api/content/${enc(id)}/how/check`, body),
  save: (id, body) => api('PUT', `/api/content/${enc(id)}/how`, body),
});
