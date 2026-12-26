// What a video claims, checked against the saved words of its pages (src/web/api-storyboard.js). Read only.
export const loadClaims = (api, id) => api('GET', `/api/content/${encodeURIComponent(id)}/storyboard`);
