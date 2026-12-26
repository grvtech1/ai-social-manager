// The calls of "Show a web page". `api(method, path, body)` is v2's transport (CSRF, ApiError with the server's message and code).
// Only `capture` visits another site (from this laptop); nothing here posts or costs money.
const enc = encodeURIComponent;

export const pageApi = (api) => Object.freeze({
  // The line's words, the script's sources, the pictures taken before, and what is on the line now.
  presenter: (id) => api('GET', `/api/content/${enc(id)}/presenter`),
  // The version on screen, whether the plan has his OK, and whether this is the laptop.
  storyboard: (id) => api('GET', `/api/content/${enc(id)}/storyboard`),
  video: (id) => api('GET', `/api/content/${enc(id)}`),
  capture: (id, body) => api('POST', `/api/content/${enc(id)}/pages/capture`, body),
  picture: (assetId) => api('GET', `/api/assets/${enc(assetId)}/page`),
  frames: (id, body) => api('POST', `/api/content/${enc(id)}/clips/page/preview`, body),
  // His word that the picture shows nothing private. Sent only after he ticked it.
  looked: (assetId) => api('POST', `/api/assets/${enc(assetId)}/privacy-checked`, {}),
  // `versionId` is the version the screen showed: a newer script is refused with 409 and nothing changes.
  put: (id, body) => api('POST', `/api/content/${enc(id)}/clips/page`, body),
});
