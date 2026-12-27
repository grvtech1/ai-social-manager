// App v5 P1A (PR 2): the Post screen's calls to the existing API (src/web/api-content.js, api-growth.js, api-covers.js,
// api-fb-version.js, api-core.js). No new endpoint. `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError).
const enc = encodeURIComponent;
const soft = (p, fallback) => p.catch(() => fallback);

/** { detail, accounts, settings, ops, posts }. The video must load; accounts (null = unknown) and posts ([] = no spacing check) may fail. */
export async function loadPost(api, id) {
  const [detail, accounts, settings, posts] = await Promise.all([
    api('GET', `/api/content/${enc(id)}`),
    soft(api('GET', '/api/accounts'), null),
    api('GET', '/api/settings'),
    soft(api('GET', '/api/posts?covers=0'), []),
  ]);
  return { detail, accounts, settings: settings?.settings ?? {}, ops: settings?.ops ?? null, posts: Array.isArray(posts) ? posts : [] };
}

/** { [postId]: raw numbers, newest first } of the posts that are live: only what the app already holds. A failed read shows none. */
export async function loadViews(api, postIds) {
  const answers = await Promise.all(postIds.map((postId) => soft(api('GET', `/api/analytics/observations/${enc(postId)}`), null)));
  return Object.fromEntries(postIds.map((postId, i) => [postId, Array.isArray(answers[i]?.raw) ? answers[i].raw : []]));
}

/** GET /api/renders/:id/covers, or null when the video has no render yet. */
export const loadCovers = async (api, renderId) => (renderId ? api('GET', `/api/renders/${enc(renderId)}/covers`) : null);

/**
 * { picks, canWrite } from GET .../ai-picks: the open AI cover picks (what Undo can put back) and whether this is the laptop (true)
 * or the phone (false). A failed or odd answer is no picks and canWrite null (unknown): the cover's own clear Undo then works as before.
 */
export const loadCoverPicks = async (api, id) => {
  const none = Object.freeze({ picks: [], canWrite: null });
  if (!id) return none;
  const answer = await api('GET', `/api/content/${enc(id)}/ai-picks?kind=cover&open=true`).catch(() => null);
  return Object.freeze({ picks: Array.isArray(answer?.picks) ? answer.picks : [], canWrite: typeof answer?.canWrite === 'boolean' ? answer.canWrite : null });
};

export const postApi = (api) => Object.freeze({
  // Puts back what the AI chose; the server needs the video's id too (422 without it).
  undoPick: (id, pickId) => api('POST', `/api/ai-picks/${enc(pickId)}/undo?content=${enc(id)}`, {}),
  publish: (id, body) => api('POST', `/api/content/${enc(id)}/publish`, body),
  // A new version of the package (captions per platform): this takes the approval away (src/content/store.js addVersion).
  // expectedVersionId = the version the edit was made on: the server answers 409 when another version came meanwhile.
  // note = what the version list says was edited (the caption, or the "Before it goes out" slip).
  // believes = { approvalId, waitingPostIds } as the page read them: 409 approval_changed when the OK or a waiting post changed since.
  savePackage: (id, pkg, expectedVersionId = null, note = 'Caption edited on the Post screen', believes = null) => api('PUT', `/api/content/${enc(id)}/package`, {
    package: pkg, note, ...(expectedVersionId ? { expectedVersionId } : {}),
    ...(believes ? { expectedApprovalId: believes.approvalId, expectedWaitingPostIds: believes.waitingPostIds } : {}),
  }),
  // Starts the covers job (202); the covers appear in GET .../covers when it is done. `options` = badge, prop, frames, looks, from (cover-options.js).
  makeCovers: (renderId, line, options = {}) => api('POST', `/api/renders/${enc(renderId)}/covers`, { line, ...options }),
  chooseCover: (renderId, { run, id }) => api('PUT', `/api/renders/${enc(renderId)}/cover`, { run, id }),
  clearCover: (renderId) => api('DELETE', `/api/renders/${enc(renderId)}/cover`),
  makeFbVersion: (id) => api('POST', `/api/content/${enc(id)}/fb-version`, {}),
});
