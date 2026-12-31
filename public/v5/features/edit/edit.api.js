// App v5 P1C (PR C4): the Edit screen's calls to the existing API (and, since editor phase 2b, the take's light copy): the editor draft and its commands
// (src/web/api-editor.js), the AI first pass (api-editor-ai-pass.js), the takes (api-takes.js), the waveform
// (api-waveform.js) and the preflight (api-preflight.js). His files are added by features/add.
// `api(method, path, body, opts)` is v2's transport (CSRF, timeouts, ApiError).
import { loadPost } from '../post/post.api.js';
import { readSettings } from '../review/remake.api.js';
import { loadReview } from '../review/review.api.js';

const enc = encodeURIComponent;
const soft = (p, fallback) => p.catch(() => fallback);

/** { detail, accounts, settings, posts, editor, takes, preflight }. The preflight may fail (null); the rest must load. */
export async function loadEdit(api, id) {
  const [post, editor, takes, preflight] = await Promise.all([
    loadPost(api, id),
    api('GET', `/api/content/${enc(id)}/editor`),
    api('GET', `/api/content/${enc(id)}/takes`),
    soft(api('GET', '/api/preflight'), null),
  ]);
  return { ...post, editor, takes, preflight };
}

export const editApi = (api) => {
  const draft = (id, step) => (rev) => api('POST', `/api/content/${enc(id)}/editor/${step}`, { rev });
  const command = (id, rev, one) => api('POST', `/api/content/${enc(id)}/editor/command`, { rev, command: one });
  return Object.freeze({
    command,
    // One change that is several commands (a cut over two takes): one history step on the server, so one Undo.
    commands: (id, rev, list) => (list.length === 1 ? command(id, rev, list[0]) : api('POST', `/api/content/${enc(id)}/editor/commands`, { rev, commands: list })),
    takes: (id) => api('GET', `/api/content/${enc(id)}/takes`),
    undo: (id, rev) => draft(id, 'undo')(rev),
    redo: (id, rev) => draft(id, 'redo')(rev),
    reset: (id, rev) => draft(id, 'reset')(rev),
    // Apply = one new version of the video (src/content/edit-drafts.js applyEditorDraft): the OK is taken back, if any.
    // make: 'full' = the finished video comes of it (src/content/make-video.js), not the older look's quick copy.
    apply: (id, rev) => api('POST', `/api/content/${enc(id)}/editor/apply`, { rev, make: 'full' }),
    // What the question before it is made from: how far the finished video is now, and his publishing settings.
    beforeNext: async (id) => { const [detail, settings] = await Promise.all([loadReview(api, id), readSettings(api)]); return { detail, settings }; },
    lineAction: (id, step, body) => api('POST', `/api/content/${enc(id)}/editor/line-actions/${enc(step)}`, body),
    // "Fine as it is" under a sentence that leans on a cut one (api-editor-loose.js).
    /** "It is right": a word he listened to is not asked again. -> { heardWords } */
    wordFine: (id, key) => api('POST', `/api/content/${enc(id)}/editor/words/fine`, { key }),
    looseFine: (id, lineId) => api('POST', `/api/content/${enc(id)}/editor/loose-ends/fine`, { lineId }),
    /** A first edit from every take of this video; ai: the free AI may read the words; asks: what the page showed of the takes. Answers { job }. */
    makeFirst: (id, ai, reader, takeIds, asks) => api('POST', `/api/content/${enc(id)}/editor/first/make`, { ai, ...(reader ? { reader } : {}), ...(takeIds ? { takeIds } : {}), ...(asks ? { asks } : {}) }),
    // How a question of the first edit was listened to: counts only (api-editor-first.js).
    firstHeard: (id, counts) => api('POST', `/api/content/${enc(id)}/editor/first/heard`, counts),
    cleanup: (id, rev) => draft(id, 'cleanup')(rev),
    undoCleanup: (id, rev) => draft(id, 'cleanup/undo')(rev),
    editor: (id) => api('GET', `/api/content/${enc(id)}/editor`),
    // The join's own plan of the draft (api-editor-plan.js): where every word stands in the video, and how long it gets.
    plan: (id) => api('GET', `/api/content/${enc(id)}/editor/plan`),
    // "Try another opening": how the video could start, each with the plan it would have (api-editor-openings.js); line: the sentence he chose himself.
    openings: (id, rev, { line, plan, skip } = {}) => api('GET', `/api/content/${enc(id)}/editor/openings?${new URLSearchParams({ rev, ...(line ? { line } : {}), ...(plan ? { plan } : {}), ...(skip ? { skip: '1' } : {}) })}`),
    // P10 E2: the pacing hints (src/web/api-editor-pacing.js) and keeping one as it is; { key, reason } only.
    pacing: (id) => api('GET', `/api/content/${enc(id)}/editor/pacing`),
    dismissPacing: (id, key, reason) => api('POST', `/api/content/${enc(id)}/editor/pacing/dismiss`, { key, reason }),
    waveform: (takeId) => api('GET', `/api/assets/${enc(takeId)}/waveform`),
    // The take's light copy for the player (api-takes.js): { state: 'ready', url } | { state: 'making' | 'failed' | 'skipped' }.
    proxy: (takeId) => api('POST', `/api/takes/${enc(takeId)}/proxy`, {}),
    // Editor 2c: a few seconds of the edit from `from` (s after cuts) (api-editor-window.js): { state, preview, job }.
    windowPreview: (id, rev, line, until) => api('POST', `/api/content/${enc(id)}/editor/window-preview`, { rev, line, ...(until ? { until } : {}) }),
    // The job that makes it (api-core.js GET /api/jobs/:id): only the job, never its log.
    job: (jobId) => api('GET', `/api/jobs/${enc(jobId)}`).then((r) => r?.job ?? null),
    // The app looks for his face in his takes (api-takes.js): { id } of the job.
    lookForFace: (id) => api('POST', `/api/content/${enc(id)}/takes/face`, {}),
    // The app listens to his takes now, not two minutes after the last one (api-takes.js).
    start: (id) => api('POST', `/api/content/${enc(id)}/takes/start`, {}),
    // His own press: the words of every take that has none, or of the takes in `again`; for a recording the edit follows (jobs/handlers.js).
    // `asks`: what the page showed of the takes, as the server gave it.
    hear: (id, again = [], reader = null, takeIds = null, asks = null) => api('POST', `/api/content/${enc(id)}/takes/transcribe`, { ...(again.length ? { again } : {}), ...(reader ? { reader } : {}), ...(takeIds ? { takeIds } : {}), ...(asks ? { asks } : {}) }),
    exclude: (takeId, ranges) => api('PUT', `/api/assets/${enc(takeId)}/exclude`, { ranges }),
  });
};
