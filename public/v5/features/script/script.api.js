// App v5 P1B (PR B4): the Script screen's calls. `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError); it returns the
// answer's `data` and throws an ApiError with the server's plain message and hint. Looks and Undo are the new endpoints (P1B B3);
// the hook choice and the script rewrite already exist (src/web/api-hooks.js, api-content.js).
import { lostReply } from '../../core/write-guard.js';
import { WRITE } from '../../strings/en.write.js';
import { STRINGS } from '../../strings/en.js';
import { videoOf } from './versions.model.js';

const enc = encodeURIComponent;
// The Script screen shows which line answers each hook and whether its figures are backed: the server reads the sources only when asked.
const WITH_ANSWERS = '?hooks=answers';
const STOPPED_POSTS = Object.freeze(['pending', 'scheduled', 'missed']); // the posts a new version cancels with the OK it takes back (src/content/store.js)
const MAX_INSTRUCTIONS = 600; // the length the server keeps (regenerate in src/web/api-content.js)

/** Whether a new version would cancel a post: it cancels pending, scheduled and missed posts, and only together with the OK it takes back. Posts not read: the video state decides. */
const postWillStop = (item, posts) => (Array.isArray(posts) ? Boolean(item.approved_version_id) && posts.some((p) => STOPPED_POSTS.includes(p?.state)) : item.state === 'scheduled');

/**
 * { looks, approved, scheduled, video }. The looks must load. The video page is read for its approval and its earlier versions: when it
 * cannot be read, video is null and the video counts as approved AND scheduled, so the screen asks with the strongest warning rather than take an OK or a post away
 * without a word.
 * `scheduled` is true only when a post will really be cancelled (postWillStop), so the question names it only then.
 */
export async function loadScript(api, id) {
  const [looks, detail] = await Promise.all([
    api('GET', `/api/content/${enc(id)}/looks${WITH_ANSWERS}`),
    api('GET', `/api/content/${enc(id)}`).catch(() => null),
  ]);
  const item = detail?.item;
  if (!item) return { looks, approved: true, scheduled: true, video: null };
  return { looks, approved: Boolean(item.approved_version_id), scheduled: postWillStop(item, detail.posts), video: videoOf(detail) };
}

const instructionsOf = (text) => (typeof text === 'string' ? text.trim().slice(0, MAX_INSTRUCTIONS) : '');

const compareQuery = ({ task, contentId, target }) => new URLSearchParams({ task, contentId, ...(target ? { target } : {}) });

export const scriptApi = (api) => Object.freeze({
  looks: (id) => api('GET', `/api/content/${enc(id)}/looks${WITH_ANSWERS}`),
  // A look change writes no version: it never takes an OK away. `rev` = the line's rev the screen saw (0 when it had no look).
  setLook: (id, lineId, look, rev) => api('PUT', `/api/content/${enc(id)}/looks/${enc(lineId)}`, { look, rev }),
  // Plans a look for every line that has none; the answer is { planned, pickId }.
  plan: (id) => api('POST', `/api/content/${enc(id)}/looks/plan`, {}),
  // Puts back what the AI changed (looks, hook or cover): the pick's id is on its AI PICK note. The server needs the video's id too (422 without it).
  // `versionId` (a hook): the version the screen showed; another one is a 409 and nothing changes.
  undo: (id, pickId, versionId) => api('POST', `/api/ai-picks/${enc(pickId)}/undo?content=${enc(id)}`, versionId ? { versionId } : {}),
  // The words of one line, by hand: a new version and a render (src/web/api-line-edit.js). `versionId` = the version the screen showed; `confirm` / `confirmPosts` only when his Yes was to a question that said the OK is taken back / a post will stop.
  lineEdit: (id, lineId, { words, versionId, confirm, confirmPosts }) => api('PUT', `/api/content/${enc(id)}/lines/${enc(lineId)}`, { words, versionId, confirm, confirmPosts }),
  // A new version: the OK is taken back and a render starts (src/web/api-hooks.js). `versionId` and `text`: what the screen showed.
  chooseHook: (id, { index, versionId, text }) => api('POST', `/api/content/${enc(id)}/hooks/choose`, { index, versionId, text }),
  // Writes the script again (a new version). No instructions = "write it" and "try again".
  regenerate: (id, instructions) => {
    const text = instructionsOf(instructions);
    return api('POST', `/api/content/${enc(id)}/regenerate`, { stage: 'script', ...(text ? { instructions: text } : {}) });
  },
  // One saved version with its script. Read only.
  version: (id, versionId) => api('GET', `/api/content/${enc(id)}/versions/${enc(versionId)}`),
  // The Edit screen's draft: a version is brought back through it (src/web/api-editor.js). Reset puts a clean draft on the version in use.
  draft: (id) => api('GET', `/api/content/${enc(id)}/editor`),
  draftReset: (id, rev) => api('POST', `/api/content/${enc(id)}/editor/reset`, { rev }),
  restore: (id, { rev, versionId }) => api('POST', `/api/content/${enc(id)}/editor/restore`, { rev, versionId }),
  // Two free AIs write the same thing anew (src/web/api-ai-compare.js): task 'scene' = one line (target), 'script' = the whole script. Only a pick
  // of a whole script changes the video; a line that he takes goes through lineEdit.
  comparePlan: (query) => api('GET', `/api/ai/compare/plan?${compareQuery(query)}`),
  compareRuns: (query) => api('GET', `/api/ai/compare/runs?${compareQuery(query)}`),
  compareStart: (body) => api('POST', '/api/ai/compare', body),
  compareRun: (runId) => api('GET', `/api/ai/compare/${enc(runId)}`),
  comparePick: (runId, label) => api('POST', `/api/ai/compare/${enc(runId)}/pick`, { label }),
  // A new line for something he shows (ctl.add-line.js): the files of this video, its script, and the save as one new version.
  files: (id) => api('GET', `/api/assets?content_id=${enc(id)}`),
  detail: (id) => api('GET', `/api/content/${enc(id)}`),
  savePackage: (id, pkg, versionId, note, believes) => api('PUT', `/api/content/${enc(id)}/package`, { package: pkg, note, expectedVersionId: versionId, expectedApprovalId: believes.approvalId, expectedWaitingPostIds: believes.waitingPostIds }),
  // His answer to "What was wrong?" (src/web/api-learning.js): kept with the video, then its subject; the rules it suggests, used only after his Yes.
  feedback: (id, { rating, text }) => api('POST', `/api/content/${enc(id)}/feedback`, { rating, ...(text ? { text } : {}) }),
  feedbackPick: (fid, tag) => api('POST', `/api/feedback/${enc(fid)}/pick`, { tag }),
  rules: () => api('GET', '/api/learning/rules'),
  ruleYes: (key) => api('POST', `/api/learning/rules/${enc(key)}/confirm`, {}),
  ruleUndo: (key) => api('POST', `/api/learning/rules/${enc(key)}/undo`, {}),
});

/** The server's plain message and its hint, nothing else (no code, no stack). */
export function plainError(err, { read = false } = {}) {
  if (!read && lostReply(err)) return WRITE.unknown;
  const message = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!message) return STRINGS.script.failedGeneric;
  const hint = typeof err?.hint === 'string' ? err.hint.trim() : '';
  return hint ? `${message} ${hint}` : message;
}
