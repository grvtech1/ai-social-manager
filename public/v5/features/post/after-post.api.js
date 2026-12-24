// App v5 (UI3 D1a): the calls behind the after-Post buttons. The routes are the ones the older screens use (public/v2/features/videos/
// actions.api.js, videos.api.js; public/js/views/studio.js openManual): nothing new on the server. `api(method, path, body)` is v2's transport.
const enc = encodeURIComponent;

export const afterApi = (api) => Object.freeze({
  /** Moves every waiting (scheduled or missed) post of the video to the day and time (wall clock of the publishing time zone). */
  reschedule: (contentId, { date, time }) => api('POST', `/api/content/${enc(contentId)}/reschedule`, { date, time }),
  /** Queues a failed or missed post (or one waiting for his check) again with the approval it was made with. */
  retryPost: (postId) => api('POST', `/api/posts/${enc(postId)}/retry`, {}),
  /** Cancels a waiting or ended post; notOnAccount closes a post that waits for his check ("it is not on my account"). */
  cancelPost: (postId, { notOnAccount = false } = {}) => api('POST', `/api/posts/${enc(postId)}/cancel`, notOnAccount ? { notOnAccount: true } : {}),
  /** "I posted it myself": records his own post by its link; the app stops trying to post it. */
  manualPost: (contentId, { platform, url }) => api('POST', `/api/content/${enc(contentId)}/manual-post`, { platform, url }),
  /** Asks the app to look at the platform again for this post (the app's own check; it does not send the video). */
  reconcilePost: (postId) => api('POST', `/api/posts/${enc(postId)}/reconcile`, {}),
  /** Writes the folder for a manual upload; answers { dir, videoUrl }. Nothing is posted. */
  exportPackage: (contentId) => api('POST', `/api/content/${enc(contentId)}/export`, {}),
});
