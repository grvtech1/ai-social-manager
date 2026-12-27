// Results, "What people asked": the open questions of his comments, newest first, as the app's answer holds them. Pure.
export const NEWEST = 15; // the answer holds no more than these (src/analytics/learning.js, audienceQuestions)
export const SHOWN = 3;

const isQuestion = q => q !== null && typeof q === 'object' && typeof q.id === 'string' && q.id !== ''
  && typeof q.text === 'string' && q.text.trim() !== '';

/** [{ id, text, platform, saved }], or null when the list cannot be read. */
export function askedModel(list) {
  if (!Array.isArray(list)) return null;
  return list.filter(isQuestion).map(q => ({ id: q.id, text: q.text.trim(), platform: String(q.platform ?? ''), saved: Boolean(q.idea) }));
}

/** How a press ended when it did not answer well: 'refused' (nothing was saved) or 'unknown' (it may have been). */
export const endOf = err => (err?.code !== 'offline' && err?.code !== 'timeout' && err?.status >= 400 && err?.status < 500 ? 'refused' : 'unknown');
