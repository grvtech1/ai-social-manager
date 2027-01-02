// App v5 (UI3 D1a): the calls behind the after-Post buttons. The routes are the ones the older screens use (public/v2/features/videos/
// actions.api.js, videos.api.js; public/js/views/studio.js openManual): nothing new on the server. `api(method, path, body)` is v2's transport.
const enc = encodeURIComponent;

export const afterApi = (api) => Object.freeze({
  /** Moves every waiting (scheduled or missed) post of the video to the day and time (wall clock of the publishing time zone). */
  reschedule: (contentId, { date, time }) => api('POST', `/api/content/${enc(contentId)}/reschedule`, { date, time }),
  /** Queues a failed or missed post (or one waiting for his check) again with the approval it was made with. repeatOk: he knows that its title or its file is on YouTube already. */
  retryPost: (postId, { repeatOk = false } = {}) => api('POST', `/api/posts/${enc(postId)}/retry`, repeatOk ? { youtubeRepeatOk: true } : {}),
  /** Cancels a waiting or ended post; notOnAccount closes a post that waits for his check ("it is not on my account"). */
  cancelPost: (postId, { notOnAccount = false } = {}) => api('POST', `/api/posts/${enc(postId)}/cancel`, notOnAccount ? { notOnAccount: true } : {}),
  /** "I posted it myself": records his own post by its link; the app stops trying to post it. */
  // approvalId = the approval this page showed: the server refuses (409) when another one is current.
  manualPost: (contentId, { platform, url, approvalId = null }) => api('POST', `/api/content/${enc(contentId)}/manual-post`, { platform, url, ...(approvalId ? { expectedApprovalId: approvalId } : {}) }),
  /** Asks the app to look at the platform for this post. lookOnly: it records what it finds, and never queues a publish; the post waits for his Try again. */
  reconcilePost: (postId) => api('POST', `/api/posts/${enc(postId)}/reconcile`, { lookOnly: true }),
  /** Writes the folder for a manual upload; answers { dir, videoUrl }. Nothing is posted. */
  exportPackage: (contentId, approvalId = null) => api('POST', `/api/content/${enc(contentId)}/export`, approvalId ? { expectedApprovalId: approvalId } : {}),
});
