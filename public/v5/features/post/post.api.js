// App v5 P1A (PR 2): the Post screen's calls to the existing API (src/web/api-content.js, api-growth.js, api-covers.js,
// api-fb-version.js, api-core.js). No new endpoint. `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError).
const enc = encodeURIComponent;
const soft = (p, fallback) => p.catch(() => fallback);

/** { detail, accounts, settings, posts }. The video must load; accounts (null = unknown) and posts ([] = no spacing check) may fail. */
export async function loadPost(api, id) {
  const [detail, accounts, settings, posts] = await Promise.all([
    api('GET', `/api/content/${enc(id)}`),
    soft(api('GET', '/api/accounts'), null),
    api('GET', '/api/settings'),
    soft(api('GET', '/api/posts'), []),
  ]);
  return { detail, accounts, settings: settings?.settings ?? {}, posts: Array.isArray(posts) ? posts : [] };
}

/** GET /api/renders/:id/covers, or null when the video has no render yet. */
export const loadCovers = async (api, renderId) => (renderId ? api('GET', `/api/renders/${enc(renderId)}/covers`) : null);

/** The open AI cover picks of the video (what Undo can put back). Any failure is an empty list: Undo then clears the cover as before. */
export const loadCoverPicks = async (api, id) => {
  if (!id) return [];
  const answer = await api('GET', `/api/content/${enc(id)}/ai-picks?kind=cover&open=true`).catch(() => null);
  return Array.isArray(answer?.picks) ? answer.picks : [];
};

/** true on the laptop, false on the phone: the looks answer's own flag (P1B). Unreadable counts as the phone, so no Undo is offered by mistake. */
export const loadCanWrite = async (api, id) => (await api('GET', `/api/content/${enc(id)}/looks`).catch(() => null))?.canWrite === true;

export const postApi = (api) => Object.freeze({
  // Puts back what the AI chose; the server needs the video's id too (422 without it).
  undoPick: (id, pickId) => api('POST', `/api/ai-picks/${enc(pickId)}/undo?content=${enc(id)}`, {}),
  publish: (id, body) => api('POST', `/api/content/${enc(id)}/publish`, body),
  // A new version of the package (captions per platform): this takes the approval away (src/content/store.js addVersion).
  // expectedVersionId = the version the edit was made on: the server answers 409 when another version came meanwhile.
  savePackage: (id, pkg, expectedVersionId = null) => api('PUT', `/api/content/${enc(id)}/package`,
    { package: pkg, note: 'Caption edited on the Post screen', ...(expectedVersionId ? { expectedVersionId } : {}) }),
  // Starts the covers job (202); the covers appear in GET .../covers when it is done.
  makeCovers: (renderId, line) => api('POST', `/api/renders/${enc(renderId)}/covers`, { line }),
  chooseCover: (renderId, { run, id }) => api('PUT', `/api/renders/${enc(renderId)}/cover`, { run, id }),
  clearCover: (renderId) => api('DELETE', `/api/renders/${enc(renderId)}/cover`),
  makeFbVersion: (id) => api('POST', `/api/content/${enc(id)}/fb-version`, {}),
});
