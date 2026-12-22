// App v5 (UI3 D1b): which decisions about the whole video the Post screen offers. Pure and immutable: no DOM, no network.
// The rules are the server's (src/content/states.js: what may become rejected or cancelled; src/content/store.js approve: only a video
// in review) and never looser than the older screen's (public/v2/features/videos/actions.model.js: no Reject without a script, nothing
// that stops a video already live). Input: GET /api/content/:id.
import { currentApprovalId } from '../review/review.model.js';
import { ON_PLATFORM_STATES, PLATFORM_ORDER } from './post.model.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { decide as D } from '../../strings/en.decide.js';

const REJECTABLE = new Set(['idea', 'researched', 'scripted', 'review_required']);
const CANCELLABLE = new Set(['idea', 'researched', 'scripted', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'rejected', 'expired']);
// The server moves the state with the last platform's event, so a video in one of these with a published post is live already.
const LIVE_ELSEWHERE = new Set(['uploading', 'scheduled', 'approved', 'failed']);
const STOPPED = new Set(['rejected', 'cancelled']);
const ACTIVE_JOB = new Set(['queued', 'running', 'paused']);
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** { review, reject, cancel, stopped: '' | 'rejected' | 'cancelled', sentTo: platform keys that have it or may have it }. */
export function videoChoices(detail) {
  const state = String(detail?.item?.state ?? '');
  const posts = Array.isArray(detail?.posts) ? detail.posts : [];
  const live = state === 'published' || (LIVE_ELSEWHERE.has(state) && posts.some((p) => p.state === 'published'));
  return Object.freeze({
    review: state === 'review_required',
    reject: REJECTABLE.has(state) && Boolean(detail?.version),
    cancel: CANCELLABLE.has(state) && !live,
    stopped: STOPPED.has(state) ? state : '',
    sentTo: Object.freeze(PLATFORM_ORDER.filter((key) => posts.some((p) => p.platform === key && ON_PLATFORM_STATES.includes(p.state)))),
  });
}

const contentOf = (job) => {
  if (job?.payload && typeof job.payload === 'object') return job.payload.contentId;
  try { return JSON.parse(job?.payload_json ?? '{}')?.contentId; } catch { return undefined; }
};

/**
 * Is a job of this video waiting or running? The older screen's rule (public/v2/shared/status-model.js): while one is, it offers no
 * Reject, as the job's end can move a rejected video on (src/content/states.js: rejected -> scripted). jobs = GET /api/jobs rows.
 */
export const jobsBusy = (jobs, contentId) => jobs.some((job) => ACTIVE_JOB.has(job?.status) && contentOf(job) === contentId);

/** Is the Approve box drawn? review = the Review screen's model: the checks of this file, and a video to watch. */
export const boxShown = (review) => Boolean(review) && !review.problem && Boolean(review.videoUrl);

/** The warning about copies the app cannot take back, or ''. */
export const sentNote = (keys) => (keys.length ? fmt(D.sent, { platforms: LIST.format(keys.map((k) => STRINGS.post.platform[k])) }) : '');

/** Does this reading of the video show the change? kind = 'approve' | 'reject' | 'cancel'. */
export function showsDone(kind, detail) {
  if (kind === 'approve') return detail?.item?.state === 'approved' && Boolean(currentApprovalId(detail));
  return detail?.item?.state === (kind === 'reject' ? 'rejected' : 'cancelled');
}
