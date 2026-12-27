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
    /** Only for a short guide whose letters are small on a phone: he approves it all the same. */
    approveSmall: () => send('approve', versioned({ smallText: true })),
    reject: (reason) => send('reject', { reason }),
    postBoth: () => send('publishAll', versioned()),
    postInstagram: () => send('publish', versioned()),
    postFacebook: () => send('publishFacebook', versioned()),
    /** Only after his confirm: `sentAt` names the send he looked at, so an old page cannot confirm a newer one. */
    sendFacebookAgain: (sentAt) => send('sendFacebookAgain', versioned({ confirm: true, sentAt: sentAt ?? null })),
    markPosted: (platform, url = '') => send('posted', { platform, ...(url ? { url } : {}) }),
  });
};

/**
 * The autosave of the text: the whole document in one PUT, against the version he saw. takeBackApproval only when he agreed to give up the approval.
 * -> { specHash, drawing }: the new version, and whether the pictures are being drawn again (the server answers 202 with a job).
 */
export async function saveDocument(api, id, { doc, expectedHash, takeBackApproval = false }) {
  // The one write the older Posts screen's table does not have yet (it saves slides and caption in two calls); the route is in src/web/api-imageposts.js.
  const method = 'PUT', path = `/api/image-posts/${id}/document`;
  const body = { expectedHash, slides: doc.slides, caption: doc.caption, hashtags: doc.hashtags, ...(takeBackApproval ? { takeBackApproval: true } : {}) };
  const answer = await api(method, path, body);
  return { specHash: answer?.specHash ?? null, drawing: Boolean(answer?.job) };
}

const idOf = (answer) => (isPostId(answer?.post?.id) ? answer.post.id : null);

/** GET /api/image-posts/options: what a new post can be about, the looks, and who writes it. */
export const loadOptions = (api) => { const { method, path } = endpoint('options'); return api(method, path); };

/** Starts ONE new post (the AI writes it, the app draws it). -> the id of the new post, or null when the answer names none. */
export async function createPost(api, body) {
  const { method, path } = endpoint('create');
  return idOf(await api(method, path, body));
}

/** Sets this post aside for good and starts a new one about the same thing. -> the id of the NEW post, or null when the answer names none. */
export async function writeAgain(api, id, { instructions = '', template = null } = {}) {
  const { method, path } = endpoint('rewrite', id);
  return idOf(await api(method, path, { ...(instructions ? { instructions } : {}), ...(template ? { template } : {}) }));
}

/** Puts another of the AI's lines on the cover, on the version he saw (another tab's change is refused). The slides are drawn again. */
export const useLine = (api, id, { hook, expectedHash }) => { const { method, path } = endpoint('hook', id); return api(method, path, { hook, ...(expectedHash ? { expectedHash } : {}) }); };

/** The words the app holds NOW drawn again (read just before: another tab may have changed them), for a drawing that stopped or failed. No AI is asked. */
export async function drawAgain(api, id) {
  const { slides } = (await loadPost(api, id)).spec;
  const { method, path } = endpoint('slides', id);
  return api(method, path, { slides });
}
