// App v5 W3.2 S4: the Review screen's one call. It only reads (GET /api/content/:id, src/web/api-content.js).
export const loadReview = (api, id) => api('GET', `/api/content/${encodeURIComponent(id)}`);
