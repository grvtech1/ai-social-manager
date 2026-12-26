// A square or a wide copy of the finished video (src/web/api-editor-delivery.js). The laptop makes it; nothing is posted, and the copy has no approval.
const path = (id) => `/api/content/${encodeURIComponent(id)}/editor/delivery`;

export const shapesApi = (api, id) => Object.freeze({
  read: () => api('GET', path(id)),
  // The same video in the same shape is given back at once: the laptop makes it only one time.
  make: (body) => api('POST', path(id), body),
});
