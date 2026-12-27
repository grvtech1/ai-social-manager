// "Facts you said" (src/web/api-said-facts.js): what is known, and one page read for one press.
export const loadFacts = (api, id) => api('GET', `/api/content/${encodeURIComponent(id)}/said-facts`);
export const checkPage = (api, id, url) => api('POST', `/api/content/${encodeURIComponent(id)}/said-facts`, { url });
