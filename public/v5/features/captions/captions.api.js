// "Captions and sound": its calls. The draft and its commands are the editor's own (src/web/api-editor.js); the still is read only
// (src/content/caption-still.js); Save is the editor's apply, which makes one version and its small preview.
const enc = encodeURIComponent;

export const captionsApi = (api) => {
  const at = (id) => `/api/content/${enc(id)}`;
  return Object.freeze({
    detail: (id) => api('GET', at(id)),
    editor: (id) => api('GET', `${at(id)}/editor`),
    settings: () => api('GET', '/api/settings').then((r) => r?.settings ?? {}),
    still: (id) => api('GET', `${at(id)}/editor/caption-still`),
    // Only for what the page says (can a preview be made, how long the last one took): without it the page still works.
    preview: (id) => api('GET', `${at(id)}/preview`).catch(() => null),
    tunes: (id) => api('GET', `/api/editor/media?${new URLSearchParams({ contentId: id, kind: 'music' })}`),
    command: (id, rev, command) => api('POST', `${at(id)}/editor/command`, { rev, command }),
    apply: (id, rev) => api('POST', `${at(id)}/editor/apply`, { rev }),
    undo: (id, rev) => api('POST', `${at(id)}/editor/undo`, { rev }),
    reset: (id, rev) => api('POST', `${at(id)}/editor/reset`, { rev }),
  });
};
