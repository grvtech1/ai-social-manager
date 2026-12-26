// "Have I shown this before?": the one read (src/web/api-seen.js). With pictures, the server first makes the small pictures it
// does not have yet. That can take longer than a read is normally waited for, so it has no time limit of its own and ends
// when he leaves the page (`signal`).
export function loadSeen(api, id, { pictures = false, signal } = {}) {
  const path = `/api/content/${encodeURIComponent(id)}/seen`;
  return pictures ? api('GET', `${path}?pictures=1`, undefined, { timeoutMs: 0, signal }) : api('GET', path);
}
