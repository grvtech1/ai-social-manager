// App v5 (UI3 D1a): what a post can do after Post. Pure and immutable: no DOM, no network.
// The rules are the server's (src/publishing/publisher.js: retryPost, cancelPost, reschedule; src/web/api-growth.js: manual-post), read, never copied
// loosely: a button is offered only where the server would take the press, and an unknown state or case gets no button, never a default one.
import { lostReply } from '../../core/write-guard.js';
import { placeNames } from '../../core/place-names.js';
import { localParts, zonedMs, nearbyVideos } from '../../../js/publish-spacing.js';
import { whenLabel, offeredOf, PLATFORM_ORDER } from './post.model.js';
import { afterPost } from '../../strings/en.after-post.js';

const T = afterPost.time;
const NONE = Object.freeze({ primary: null, secondary: null, more: Object.freeze([]), exportToo: false });
// The video states in which the server writes an export (src/publishing/export.js); a video that is uploading right now is left alone.
const EXPORT_STATES = new Set(['approved', 'scheduled', 'failed', 'published']);
const FOLDER_MAX = 80;

/**
 * The kinds of button a phone may not press. The server's own list (src/web/phone.js PHONE_BLOCKED) refuses none of the routes these buttons
 * use, so none is limited today; test/v5-after-post-model.test.js reads that list and fails when this one stops matching it.
 */
export const PHONE_LIMITED = Object.freeze([]);

/** The buttons that send a failed post once more: as it is, or as a new video beside the one on YouTube that it repeats (states.model.js asNew). */
export const SENDS_AGAIN = Object.freeze(['tryAgain', 'sendNew']);

const act = (kind, row) => Object.freeze({ kind, postId: row.id, key: row.platform, at: row.scheduled_at ?? null });
const result = (primary, secondary = null, exportToo = false) => Object.freeze({ primary, secondary, more: NONE.more, exportToo });

/**
 * May the video's waiting posts be moved to a new time? The server (publisher.js reschedule) moves EVERY scheduled or missed post of the video,
 * the ones the screen does not show included, and refuses when any of them was made with another approval. So Change time and Choose a new time
 * are offered only when all of them carry the current one. `posts` = every post of the video (GET /api/content/:id .posts).
 */
export const moveAllowed = (posts, currentApprovalId) => Boolean(currentApprovalId)
  && posts.filter((p) => p.state === 'scheduled' || p.state === 'missed').every((p) => p.approval_id === currentApprovalId);

/**
 * The buttons of one post: { primary, secondary, exportToo } (an action is { kind, postId, key, at }). `say` is the case the screen's line
 * is about (states.model.js: '' = the state's own line). The server sends or moves a post only with the approval it was made with, so
 * Change time, Choose a new time and Try again need `currentApprovalId` to be that one; the two that move a time also need `canMove`
 * (moveAllowed over the whole video). exportToo = Export for a manual upload makes sense here.
 */
export function actionsOf(row, say, opts = {}) {
  const base = mainActions(row, say, opts);
  const list = moreOf(row, say, opts, base);
  return list.length ? Object.freeze({ ...base, more: Object.freeze(list) }) : base;
}

// A post that waits, missed its time or ended can be cancelled; the server (publisher.js cancelPost) takes these four states.
const CANCELLABLE = new Set(['scheduled', 'held_for_review', 'failed', 'missed']);
// The cases (states.model.js) in which a plain Cancel is right; an unknown case gets no button.
const CANCEL_CASES = new Set(['', 'paused', 'exportOnly', 'approvedAgain']);

/**
 * The buttons after the first two (none of them sends the video): Cancel this post, Check the platform (a look only: it asks the server with
 * lookOnly, so it never queues a publish; not for a post he recorded by hand), and I posted it myself on a failed post. Cancel and the link
 * need the video's current approval: without one, cancelling the last waiting post would set the video to approved with none.
 */
function moreOf(row, say, { currentApprovalId = null } = {}, base) {
  if (!row?.id) return [];
  const approved = Boolean(currentApprovalId);
  const failed = row.state === 'failed' && say === '';
  // He may have put the video up himself: also from a missed post, and from a waiting one that publishing is paused or export-only for.
  const byHand = failed || (row.state === 'missed' && say === '') || (row.state === 'scheduled' && (say === 'paused' || say === 'exportOnly'));
  const look = row.state === 'needs_reconciliation' && (say === 'look' || say === 'lookBlocked');
  return [
    byHand && approved ? act('postedMyself', row) : null,
    (failed || look) && row.mode !== 'manual' ? act('checkPlatform', row) : null,
    approved && CANCELLABLE.has(row.state) && CANCEL_CASES.has(say) && base.primary?.kind !== 'cancelPost' ? act('cancelPost', row) : null,
  ].filter(Boolean);
}

function mainActions(row, say, { currentApprovalId = null, canMove = false } = {}) {
  if (!row?.id) return NONE;
  const mine = Boolean(currentApprovalId) && row.approval_id === currentApprovalId;
  const askFirst = () => Object.freeze({ ...act('tryAgain', row), ask: true }); // a missed post never goes out from one press
  switch (row.state) {
    case 'scheduled':
    case 'pending':
      // "stuck" (no approval at all) gets no button: cancelling the last waiting post of a video in review sets it to approved without an approval.
      if (say === 'stuckApproved') return result(act('cancelPost', row), null, true);
      if (say === 'paused' || say === 'exportOnly') return result(null, null, true);
      return say === '' && row.state === 'scheduled' && mine && canMove ? result(act('changeTime', row)) : NONE;
    case 'held_for_review':
      return result(null, null, say === 'approvedAgain');
    case 'failed':
      return result(say === '' && mine ? act('tryAgain', row) : null, null, say === '');
    case 'missed':
      if (say !== '' || !mine) return result(null, null, say === '');
      return canMove ? result(act('chooseTime', row), askFirst(), true) : result(askFirst(), null, true);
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

// The ends of the hints a look-only check writes (src/publishing/publisher.js reconcilePost): they say which of the two it found.
const LOOKED = Object.freeze([[/Nothing was sent now\. Press Try again if you want to send it\.$/, 'notThere'], [/Nothing was sent now\. Press Try again if you want it to go on\.$/, 'partly']]);

/**
 * What his "Check the platform" found, for the row of a post that still waits for him: { text, found, when } or null. Plain words by what was found;
 * `when` = 'Looked Today 9:30 am' (the post's last change, in the publishing time zone). The server's own sentence is never shown.
 * again: Try again is a button of the row, so its words may send him there; found = the same words without that.
 */
export function lookedOf(row, { tz, now = Date.now(), again = true } = {}) {
  if (!['failed', 'needs_reconciliation'].includes(row?.state) || typeof row.recovery_hint !== 'string') return null;
  const found = LOOKED.find(([re]) => re.test(row.recovery_hint.trim()));
  if (!found) return null;
  const ms = Date.parse(row.updated_at ?? '');
  const at = Number.isFinite(ms) ? whenLabel(localParts(ms, tz), { now, tz }) : '';
  const L = afterPost.looked;
  return Object.freeze({ text: again ? `${L[found[1]]} ${L.press[found[1]]}` : L[found[1]], found: L[found[1]], when: at ? L.when.replace('{when}', at) : 'Looked' });
}

/** The action of this kind on this platform's row, or null. */
export const buttonsOf = (act) => [act?.primary, act?.secondary, ...(act?.more ?? [])].filter(Boolean);
export const findAction = (entries, kind, key) => entries.flatMap((e) => buttonsOf(e.act)).find((a) => a && a.kind === kind && a.key === key) ?? null;

/** Export for a manual upload: an approved video with a render, in a state the server exports, and a post that did not go out by itself. */
export const exportOffered = ({ itemState, approvalId, renderId, entries }) => Boolean(approvalId && renderId && EXPORT_STATES.has(itemState) && (!entries.length || entries.some((e) => e.act?.exportToo)));

// The video states in which a link may still be recorded: an earlier hand-posted link makes the video published, and the other platforms stay open.
const MANUAL_STATES = new Set(['approved', 'scheduled', 'published', 'failed']);

/**
 * I posted it myself, with no post of its own on that platform: one offer per platform the video is posted to (Facebook comes with Instagram,
 * as in the rows) that has no post row, or only a cancelled one, while the video has an approval and a render. The server (publisher.js
 * recordManualPost) records a link and refuses a platform that already has a post. A platform with a row uses that row's own buttons.
 * postId null = there is no post yet. targets = the platforms the video is meant for.
 */
export const manualOffers = ({ itemState, approvalId, renderId, targets = [], entries = [] }) => Object.freeze(
  approvalId && renderId && MANUAL_STATES.has(itemState)
    ? PLATFORM_ORDER.filter((k) => offeredOf(targets).includes(k) && entries.every((e) => e.key !== k || e.state === 'cancelled'))
      .map((k) => Object.freeze({ kind: 'postedMyself', postId: null, key: k, at: null }))
    : []);

/**
 * What a press of Save the new time does, before anything is sent (the older screen's rule: a day and a time that have passed are refused):
 * { ok: true, body, at, when, nudge } or { ok: false, message, field }. nudge = another video goes out within 20 hours of the new time.
 * `posts` = GET /api/posts rows (all videos). Times are the wall clock of `tz`.
 */
export function changeTimeCheck({ date, time, tz, now = Date.now(), posts = [], contentId = null }) {
  const fail = (message, field) => Object.freeze({ ok: false, message, field });
  if (!date) return fail(T.pick, 'date');
  if (!time) return fail(T.pick, 'time');
  if (/^\d{5,}-/.test(date)) return fail(T.year, 'date'); // a date field takes a year of up to six digits: say so before the clock does the sum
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

// Every shape of file path the server's words may carry, taken out in this order (a quoted path first: its last name may hold a space).
const QUOTED = /(['"])(?:[A-Za-z]:[\\/]|\\\\|file:\/\/|~[\\/]|\/(?=[\w.-]+\/))[^'"]*\1/;
const DRIVE = /(?<!\w)[A-Za-z]:[\\/](?:[^\\/\s'"]+(?: [^\\/\s'"]+)*[\\/])*[^\\/\s'"]*/; // a drive path, spaces allowed inside the folder names
const REST = /file:\/\/[^\s'"]*|\\\\[^\s'"]+|%[A-Za-z_][A-Za-z0-9_]*%[^\s'"]*|(?<![\w\\])\\(?=[\w.-]+\\)[^\s'"]*|(?<![\w~])~[\\/][^\s'"]*|(?<![\w:/.])\/(?=[\w.-]+\/)[^\s'"]*/; // a file URL, UNC, %VAR%, a path with no drive, ~/, a posix path
const PATHS = new RegExp([QUOTED, DRIVE, REST].map((re) => re.source).join('|'), 'g');
const NO_ANSWER = /^(?:failed to fetch|load failed|networkerror)/i;

/** A write whose answer never came back (offline, a dropped line, a timeout): the server may or may not have done it. */
export function isLost(err) {
  try { return lostReply(err); } catch { return false; }
}

/**
 * The reason shown for a refusal or a failure: the server's words and hint, with any file path taken out; one plain sentence when nothing answered.
 * Never throws: an odd error object (a getter that throws, a value that cannot be turned into text) is the same plain sentence.
 */
export function afterWhy(err) {
  try {
    const message = String(err?.message ?? '').trim();
    if (!message || err?.status === 0 || NO_ANSWER.test(message)) return afterPost.noAnswer;
    return [message, String(err?.hint ?? '').trim()].filter(Boolean).map((part) => placeNames(part).replace(PATHS, 'a file'))
      .reduce((out, part) => (out ? `${out}${/[.!?]$/.test(out) ? '' : '.'} ${part}` : part), '');
  } catch {
    return afterPost.noAnswer;
  }
}
