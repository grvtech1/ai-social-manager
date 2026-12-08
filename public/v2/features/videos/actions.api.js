// v2 Videos fix (9 Nov), group 2: the calls behind the actions of a video page. The server routes are the ones the old page used (nothing
// new on the server). After a change the video and the shared data are read again, so the status line, the list and the counts move at once.
import { dropDetail, loadVideos } from './videos.api.js';
export { retryPost } from './videos.api.js';

const http = async (method, path, body) => (await import('../../core/dom.js')).api(method, path, body);
const enc = encodeURIComponent;

async function change(id, send) {
  const done = await send();
  dropDetail(id);
  await loadVideos({ force: true });
  return done;
}

/** Regenerate: stage qc | render | script (instructions for a new script, at most 600 characters). Answers the queued job. */
export const remake = (id, stage, instructions = '') => change(id, () => http('POST', `/api/content/${enc(id)}/regenerate`, { stage, instructions: String(instructions).trim().slice(0, 600) || null }));
/** Undo of Regenerate: a job that has not started yet can be cancelled (the server refuses a running one). */
export const stopJob = (id, jobId) => change(id, () => http('POST', `/api/jobs/${enc(jobId)}/cancel`));
export const rejectVideo = (id, reason) => change(id, () => http('POST', `/api/content/${enc(id)}/reject`, { reason: String(reason).trim().slice(0, 500) }));
/** Answers the item and alreadyOnPlatforms: the platforms that still show the video (the app cannot take it back from them). */
export const cancelVideo = (id) => change(id, () => http('POST', `/api/content/${enc(id)}/cancel`));
/** A new video in Hinglish from the same sources; answers { contentId }. */
export const makeHinglish = (id) => change(id, () => http('POST', `/api/content/${enc(id)}/variant`, { language: 'hinglish' }));
/** The video's script as a Riso reel: queues the job; answers { episodeId } (its page in Series). */
export const makeRiso = (id) => http('POST', '/api/riso/from-content', { contentId: id });
/** The folder for a manual upload; answers { dir, videoUrl }. Nothing is posted. */
export const exportPackage = (id) => http('POST', `/api/content/${enc(id)}/export`);
/** Undo of Change time: the planned posts move back to the day and time they had. */
export const moveBack = (id, { date, time }) => change(id, () => http('POST', `/api/content/${enc(id)}/reschedule`, { date, time }));
/** "It is not on my account" on a post waiting for his check: the post is closed. Nothing is uploaded. */
export const closePost = (id, postId) => change(id, () => http('POST', `/api/posts/${enc(postId)}/cancel`, { notOnAccount: true }));
