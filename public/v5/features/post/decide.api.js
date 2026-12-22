// App v5 (UI3 D1b): the calls behind Reject and Cancel video, the routes the older screens use (public/v2/features/videos/
// actions.api.js): nothing new on the server. `api(method, path, body)` is v2's transport. (The third decision, the OK for a video,
// is sent only by features/approve/.)
const enc = encodeURIComponent;

const ACTIVE = Object.freeze(['running', 'queued', 'paused']);

export const decideApi = (api, contentId) => Object.freeze({
  /** Every job that is waiting or running, one read per status (the older screens' way, public/v2/core/jobs.js). Throws if one fails. */
  jobs: async () => {
    const lists = await Promise.all(ACTIVE.map((status) => api('GET', `/api/jobs?status=${status}`)));
    if (!lists.every(Array.isArray)) throw new Error('no job list');
    return lists.flat();
  },
  /** The server needs a reason; it keeps at most 500 characters. */
  reject: (reason) => api('POST', `/api/content/${enc(contentId)}/reject`, { reason }),
  /** Takes the approval away and cancels the posts that have not left the laptop. */
  cancel: () => api('POST', `/api/content/${enc(contentId)}/cancel`, {}),
});
