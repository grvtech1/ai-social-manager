// Notes on a finished video (src/web/api-video-notes.js). Every write answers with the list: { versionId, notes }.
export function videoNotesApi(api, id) {
  const base = `/api/content/${encodeURIComponent(id)}/notes`;
  const one = (noteId) => `${base}/${encodeURIComponent(noteId)}`;
  return Object.freeze({
    list: () => api('GET', base),
    brief: () => api('GET', `${base}/brief`),
    add: (body) => api('POST', base, body),
    change: (noteId, text) => api('PUT', one(noteId), { text }),
    remove: (noteId) => api('DELETE', one(noteId)),
    answer: (noteId, body) => api('POST', `${one(noteId)}/answer`, body),
  });
}
