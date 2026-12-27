// The calls of the second half of picture posts, to routes the server already has (src/web/api-imageposts.js, api-content.js, api-core.js). `api(method, path,
// body, opts)` is v2's transport. Nothing is sent when this object is made: a page calls one only when he presses a button.
import { endpoint } from '../../../v2/features/posts/posts.api.js';
import { isPostId } from './pictures.api.js';

const idOf = (answer) => (isPostId(answer?.post?.id) ? answer.post.id : null);
const enc = encodeURIComponent;

export const moreApi = (api, id) => {
  const send = (name, body) => { const { method, path } = endpoint(name, id); return api(method, path, body); };
  const own = (tail) => `/api/image-posts/${enc(id)}/${tail}`;
  return Object.freeze({
    /** The words go to Wikimedia Commons (free photos). */
    searchPhotos: (q) => api('POST', own('photos/search'), { q }),
    addPhoto: (body) => api('POST', own('photos'), body),
    /** The file itself as the body, as the Files screen sends it. */
    upload: (file, params) => api('POST', `/api/assets?${new URLSearchParams(params)}`, file, { raw: true, headers: { 'Content-Type': file.type || 'image/png' } }),
    privacyChecked: (assetId) => api('POST', `/api/assets/${enc(assetId)}/privacy-checked`),
    addShot: (body) => api('POST', own('shots'), body),
    /** -> the id of the copy (the one made before, when there is one). */
    copyToTemplate: async () => idOf(await send('copyToTemplate', {})),
    runChecks: () => send('runChecks', {}),
    aiLabel: (on) => api('PUT', own('ai-label'), { on }),
    /** -> the id of the new single picture. */
    single: async (slideId) => idOf(await send('single', { slideId })),
    exportSingle: () => send('exportSingle', {}),
    saveAlt: ({ caption, hashtags, altText }) => send('caption', { caption, hashtags, altText }),
  });
};

/** The settings of the daily drafts (PUT /api/settings keeps every other setting as it is). */
export const saveDaily = (api, imagePosts) => api('PUT', '/api/settings', { imagePosts });
