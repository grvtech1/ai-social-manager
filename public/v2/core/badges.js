// R4-V2 wave 2: the two rail badges that are not about videos. The rail shows "comments waiting" (Inbox) and "image posts to review" (Posts)
// on EVERY page, so the shared app data (core/store.js) reads them together with the rest and sends all four numbers in one app:counts.
// A badge is { key, path, count }: `key` is its query key (the app data drops it on a forced load), `path` the GET it reads, and
// `count(answer)` the number. The rules are the pages' own (isQueued of the Inbox model, postsNeedYou of the Posts model), so a badge
// cannot disagree with the page it opens. The page modules load on first use (dynamic import): the shell does not carry them at boot.
// Pure at import: no window, no network. Used by getAppData() in store.js.

const asList = (rows) => (Array.isArray(rows) ? rows : []);

export const BADGES = Object.freeze({
  // GET /api/comments lists the comments that are not ignored, newest first (src/web/api-growth.js); the Inbox queues the ones in isQueued().
  inbox: Object.freeze({
    key: 'app:comments',
    path: '/api/comments',
    count: async (rows) => {
      const { isQueued } = await import('../features/inbox/inbox.model.js');
      return asList(rows).filter(isQueued).length;
    },
  }),
  // GET /api/image-posts?state=review lists the image posts waiting for his review (src/web/api-imageposts.js); the Posts page counts the same state.
  // Known limit, left as it is on purpose: the server returns at most LIMITS.listCap (60) posts, newest first, and postsNeedYou counts only those. With
  // more than 60 posts waiting the rail badge shows 60 (the true number is higher); the Posts page says so with a "+" (model.capped). A real count
  // would need a count endpoint on the server; 60 posts waiting is far beyond what one person reviews.
  posts: Object.freeze({
    key: 'app:image-posts-review',
    path: '/api/image-posts?state=review',
    count: async (rows) => {
      const { postsNeedYou } = await import('../features/posts/posts.api.js');
      return postsNeedYou(asList(rows));
    },
  }),
});
