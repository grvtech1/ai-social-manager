// UI3 step 9: the calls of Picture posts to the routes that already exist (src/web/api-imageposts.js). No new endpoint. `api(method, path, body)` is
// v2's transport (CSRF, timeouts, ApiError). The verbs and paths come from the older Posts screen's table, not a second copy.
// Reading only reads. Every write is one named call in picturesApi(); a page makes one only when he presses a button (never on load, typing or Enter).
import { endpoint } from '../../../v2/features/posts/posts.api.js';

const POST_ID = /^ip_[0-9a-z]+$/; // the same shape the server accepts (api-imageposts.js POST_ID)

/** Is this a picture post id the server could know? Checked before the address is used to ask for anything. */
export const isPostId = (id) => typeof id === 'string' && id.length <= 80 && POST_ID.test(id);

/** GET /api/image-posts: at most 60 rows. */
export const loadList = (api) => { const { method, path } = endpoint('list'); return api(method, path); };

/** GET /api/image-posts/:id: the post, with its pictures, caption and what each platform lacks. */
export const loadPost = (api, id) => { const { method, path } = endpoint('get', id); return api(method, path); };

/**
 * The seven writes of the decision. Nothing is sent when this object is made. `seen()` = the specHash of the version on his screen: Approve, Post and Send
 * Facebook again carry it, so the server refuses them when the post changed since he looked (409). None known: the body is as it was.
 */
export const picturesApi = (api, id, seen = () => undefined) => {
  const send = (name, body) => { const { method, path } = endpoint(name, id); return api(method, path, body); };
  const versioned = (body = {}) => { const expectedHash = seen(); return typeof expectedHash === 'string' && expectedHash ? { ...body, expectedHash } : body; };
  return Object.freeze({
    approve: () => send('approve', versioned()),
    reject: (reason) => send('reject', { reason }),
    postBoth: () => send('publishAll', versioned()),
    postInstagram: () => send('publish', versioned()),
    postFacebook: () => send('publishFacebook', versioned()),
    /** Only after his confirm: `sentAt` names the send he looked at, so an old page cannot confirm a newer one. */
    sendFacebookAgain: (sentAt) => send('sendFacebookAgain', versioned({ confirm: true, sentAt: sentAt ?? null })),
    markPosted: (platform, url = '') => send('posted', { platform, ...(url ? { url } : {}) }),
  });
};
