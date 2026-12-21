// App v5 (UI3 D1a): what a post can do after Post. Pure and immutable: no DOM, no network.
// The rules are the server's (src/publishing/publisher.js: retryPost, cancelPost, reschedule; src/web/api-growth.js: manual-post), read, never copied
// loosely: a button is offered only where the server would take the press, and an unknown state or case gets no button, never a default one.
import { localParts, zonedMs, nearbyVideos } from '../../../js/publish-spacing.js';
import { whenLabel } from './post.model.js';
import { afterPost } from '../../strings/en.after-post.js';

const T = afterPost.time;
const NONE = Object.freeze({ primary: null, secondary: null, exportToo: false });
// The video states in which the server writes an export (src/publishing/export.js); a video that is uploading right now is left alone.
const EXPORT_STATES = new Set(['approved', 'scheduled', 'failed', 'published']);
const FOLDER_MAX = 80;

/**
 * The kinds of button a phone may not press. The server's own list (src/web/phone.js PHONE_BLOCKED) refuses none of the routes these buttons
 * use, so none is limited today; test/v5-after-post-model.test.js reads that list and fails when this one stops matching it.
 */
export const PHONE_LIMITED = Object.freeze([]);

const act = (kind, row) => Object.freeze({ kind, postId: row.id, key: row.platform, at: row.scheduled_at ?? null });
const result = (primary, secondary = null, exportToo = false) => Object.freeze({ primary, secondary, exportToo });

/**
 * The buttons of one post: { primary, secondary, exportToo } (an action is { kind, postId, key, at }). `say` is the case the screen's line
 * is about (states.model.js: '' = the state's own line). The server sends or moves a post only with the approval it was made with, so
 * Change time, Choose a new time and Try again need `currentApprovalId` to be that one. exportToo = Export for a manual upload makes sense here.
 */
export function actionsOf(row, say, { currentApprovalId = null } = {}) {
  if (!row?.id) return NONE;
  const mine = Boolean(currentApprovalId) && row.approval_id === currentApprovalId;
  switch (row.state) {
    case 'scheduled':
    case 'pending':
      // "stuck" (no approval at all) gets no button: cancelling the last waiting post of a video in review sets it to approved without an approval.
      if (say === 'stuckApproved') return result(act('cancelPost', row), null, true);
      if (say === 'paused' || say === 'exportOnly') return result(null, null, true);
      return say === '' && row.state === 'scheduled' && mine ? result(act('changeTime', row)) : NONE;
    case 'held_for_review':
      return result(null, null, say === 'approvedAgain');
    case 'failed':
      return result(say === '' && mine ? act('tryAgain', row) : null, null, say === '');
    case 'missed':
      return say === '' && mine ? result(act('chooseTime', row), act('tryAgain', row), true) : result(null, null, say === '');
    case 'cancelled':
      return result(null, null, say === '');
    case 'needs_reconciliation':
      if (say === 'look') return result(act('postedMyself', row), act('sendAgain', row), true);
      if (say === 'lookBlocked') return result(act('postedMyself', row), act('notMine', row), true);
      if (say === 'lookChecking') return result(act('postedMyself', row), null, true);
      return NONE;
    default:
      return NONE;
  }
}

/** The action of this kind on this platform's row, or null. */
export const findAction = (entries, kind, key) => entries.flatMap((e) => [e.act?.primary, e.act?.secondary]).find((a) => a && a.kind === kind && a.key === key) ?? null;

/** Export for a manual upload: an approved video with a render, in a state the server exports, and a post that did not go out by itself. */
export const exportOffered = ({ itemState, approvalId, renderId, entries }) => Boolean(approvalId && renderId && EXPORT_STATES.has(itemState) && entries.some((e) => e.act?.exportToo));

/**
 * What a press of Save the new time does, before anything is sent (the older screen's rule: a day and a time that have passed are refused):
 * { ok: true, body, at, when, nudge } or { ok: false, message, field }. nudge = another video goes out within 20 hours of the new time.
 * `posts` = GET /api/posts rows (all videos). Times are the wall clock of `tz`.
 */
export function changeTimeCheck({ date, time, tz, now = Date.now(), posts = [], contentId = null }) {
  const fail = (message, field) => Object.freeze({ ok: false, message, field });
  if (!date) return fail(T.pick, 'date');
  if (!time) return fail(T.pick, 'time');
  const at = zonedMs(date, time, tz);
  const back = Number.isFinite(at) ? localParts(at, tz) : null;
  if (!back || back.date !== date || back.time !== time) return fail(T.pick, 'date'); // not a real day or time
  if (at <= now) return fail(T.passed, 'date');
  return Object.freeze({ ok: true, body: Object.freeze({ date, time }), at, when: whenLabel({ date, time }, { now, tz }), nudge: nearbyVideos(posts, { contentId, at }).length > 0 });
}

/** The day and time the form starts with: the post's own while it is ahead; once it has passed, the usual time on no day (he picks the day). */
export function timeDefaults({ at, tz, now = Date.now(), fallbackTime = '18:30' }) {
  const ms = Date.parse(at ?? '');
  if (!Number.isFinite(ms)) return Object.freeze({ date: '', time: fallbackTime });
  const p = localParts(ms, tz);
  return Object.freeze({ date: ms > now ? p.date : '', time: p.time });
}

/** The last folder of the path the server answers with: the page shows that name as plain text and never the path. */
export const folderOf = (dir) => (typeof dir === 'string' ? (dir.split(/[\\/]+/).filter(Boolean).at(-1) ?? '').slice(0, FOLDER_MAX) : '');

const PATHS = /'?(?:(?<!\w)[A-Za-z]:[\\/]|(?<![\w:/.])\/(?=[\w.-]+\/))[^\s'"]*'?/g;
const NO_ANSWER = /^(?:failed to fetch|load failed|networkerror)/i;

/** The reason shown for a refusal or a failure: the server's words and hint, with any file path taken out; one plain sentence when nothing answered. */
export function afterWhy(err) {
  const message = String(err?.message ?? '').trim();
  if (!message || err?.status === 0 || NO_ANSWER.test(message)) return afterPost.noAnswer;
  return [message, String(err?.hint ?? '').trim()].filter(Boolean).map((part) => part.replace(PATHS, 'a file'))
    .reduce((out, part) => (out ? `${out}${/[.!?]$/.test(out) ? '' : '.'} ${part}` : part), '');
}
