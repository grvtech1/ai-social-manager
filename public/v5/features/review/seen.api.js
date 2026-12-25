// "Have I shown this before?": the one read (src/web/api-seen.js). With pictures, the server first makes the small pictures it
// does not have yet, so that ask takes a few seconds the first time.
export const loadSeen = (api, id, { pictures = false } = {}) => api('GET', `/api/content/${encodeURIComponent(id)}/seen${pictures ? '?pictures=1' : ''}`);
