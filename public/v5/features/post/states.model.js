// App v5 W3.2 S3: what each platform's post is doing and what he can do about it. Pure and immutable: no DOM, no network.
// Input: the post rows and approvals of GET /api/content/:id, newest first. The server's hint and error text are not shown as they are:
// a failed post's reason goes through fail.model.js.
import { localParts } from '../../../js/publish-spacing.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { afterPost } from '../../strings/en.after-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { PLATFORM_ORDER, ON_PLATFORM_STATES, HELD, whenLabel } from './post.model.js';
import { actionsOf, moveAllowed, lookedOf, SENDS_AGAIN } from './after-post.model.js';
import { failOf } from './fail.model.js';

const P = STRINGS.post;
const S = STRINGS.postStates;
const X = postExtra.approval;
// What has to happen first, by video state. Only a video in review_required takes his OK (store.js approve).
const WAIT = Object.freeze({ idea: X.make, researched: X.make, scripted: X.make, failed: X.make, rendered: X.checks, expired: X.expired, published: X.published, approved: X.approved });
/** '' = the video waits for his OK now, so a sentence may point at Review; else what has to happen before that. */
export const beforeApproval = (itemState) => (itemState === 'review_required' ? '' : (Object.hasOwn(WAIT, itemState) ? WAIT[itemState] : X.notNow));

/** The line for a case: where a button now does the job, the after-Post words; otherwise the state's own line from en.js. */
const sayText = (key) => (Object.hasOwn(afterPost.says, key) ? afterPost.says[key] : S[key]);
const QUEUED = new Set(['pending', 'scheduled']);
const TRY_AGAIN = new Set(['failed', 'missed', 'cancelled']); // ended without reaching the platform: he may still send it
const DROPPED = Object.freeze({ rejected: 'videoRejected', cancelled: 'videoCancelled' }); // video states that send nothing more
// Video states in which, with no approval, approving is refused (store.js approve needs review_required) and nothing moves it back.
const CLOSED = Object.freeze({ published: 'closed', approved: 'noApproval' });
/** For this long after its time a waiting post is being sent, not late: the worker takes a moment ("Post now", "Try again"). */
const SENDING_MS = 3 * 60_000;
const WARN = new Set(['held_for_review', 'needs_reconciliation', 'failed', 'missed']);
// The reasons publisher.js writes on the approval it takes back when it holds a post.
const HELD_BY = Object.freeze({
  'cover changed after approval': 'cover',
  'quality checks changed before publishing': 'checks',
  'sources changed before publishing': 'sources',
});

/** The one row that says where a platform stands: a copy that is on it, then a queued one, then how this version's last try ended. */
function rowFor(rows, versionId) {
  const mine = (p) => !versionId || !p.version_id || p.version_id === versionId;
  return rows.find((p) => p.state === 'published')
    ?? rows.find((p) => ON_PLATFORM_STATES.includes(p.state))
    ?? rows.find((p) => mine(p) && QUEUED.has(p.state))
    ?? rows.find(mine)
    ?? null;
}

/** A line from the strings, with the row's own values in it. `say` = which case the line is about ('' = the state's own line); the buttons follow it. */
const line = (word, todo, tone, { open = false, again = false, say = '' } = {}) => ({ word, todo, tone, open, again, say });

/** No approval can be given any more: only a video in review is approved, and these do not go back there by approving. */
export const approvalClosed = (itemState, currentApprovalId) => !currentApprovalId && Boolean(CLOSED[itemState] || Object.hasOwn(DROPPED, itemState));

/** Held, or still queued on an approval that was taken back. closed = no approval can be given any more. */
function heldText(approval, row, { currentApprovalId, itemState, closed }) {
  const approved = Boolean(currentApprovalId) && currentApprovalId !== row.approval_id;
  const word = approved ? S.approvedAgain.word : S.held_for_review.word;
  if (Object.hasOwn(DROPPED, itemState)) return line(S.approvedAgain.word, S[DROPPED[itemState]], 'warn', { say: DROPPED[itemState] });
  if (closed) return line(S.approvedAgain.word, S[CLOSED[itemState]], 'warn', { say: CLOSED[itemState] });
  const waiting = beforeApproval(itemState);
  // A queued row blocks a second post of this version (publisher.js): it must be cancelled first.
  if (QUEUED.has(row.state)) {
    const say = approved ? 'stuckApproved' : 'stuck';
    return line(word, say === 'stuck' && waiting ? `${X.stuck} ${waiting}` : sayText(say), 'warn', { open: true, say });
  }
  // He has approved since the hold: asking him to approve again would be wrong.
  const why = HELD_BY[approval?.revoked_reason] ?? 'other';
  const todo = approved ? S.approvedAgain.todo : waiting ? `${X.heldWhy[why]} ${waiting}` : S.held[why];
  return line(word, todo, 'warn', { open: true, say: approved ? 'approvedAgain' : 'held' });
}

/** The app sends one platform after another: while this video goes to one, the others whose time has come wait for their turn. */
const oneGoes = (posts, row) => posts.some((p) => p.state === 'uploading' && p.id !== row.id);

/** Which case a queued, unknown or ended post is in, where the state alone does not say: the key of its line. '' = the state's own line. */
function caseKey(row, { posts, currentApprovalId, itemState, paused, exportOnly, closed, now }) {
  if (QUEUED.has(row.state)) {
    if (Object.hasOwn(DROPPED, itemState)) return DROPPED[itemState];
    if (paused) return 'paused';
    if (exportOnly) return 'exportOnly';
    const past = now - Date.parse(row.scheduled_at ?? '');
    if (!(past >= 0)) return ''; // its time is ahead, or it has none
    if (oneGoes(posts, row)) return 'turn';
    return past < SENDING_MS ? 'sending' : 'late';
  }
  if (row.state === 'needs_reconciliation') {
    if (!row.needsManualCheck) return '';
    if (row.checking) return 'lookChecking'; // the app is looking right now: only his own word can settle it
    return row.retryBlocked ? 'lookBlocked' : 'look';
  }
  if (!TRY_AGAIN.has(row.state)) return '';
  if (Object.hasOwn(DROPPED, itemState)) return DROPPED[itemState];
  if (closed) return CLOSED[itemState];
  return currentApprovalId ? '' : 'approveFirst';
}

function textOf(row, ctx) {
  const approval = ctx.approvals.find((a) => a.id === row.approval_id);
  const closed = approvalClosed(ctx.itemState, ctx.currentApprovalId);
  if (row.state === 'held_for_review' || (QUEUED.has(row.state) && approval?.revoked_at)) return heldText(approval, row, { ...ctx, closed });
  const known = Object.hasOwn(S, row.state) && typeof S[row.state].todo === 'string' ? S[row.state] : S.unknown;
  const at = Date.parse(row.scheduled_at ?? '');
  const values = { name: P.platform[row.platform], when: (Number.isFinite(at) && whenLabel(localParts(at, ctx.tz), ctx)) || S.setTime };
  const say = caseKey(row, { ...ctx, closed });
  const waiting = beforeApproval(ctx.itemState); // then no sentence sends him to Review
  const words = waiting && say === 'approveFirst' ? `${X.missed} ${waiting}` : waiting && known === S.unknown ? X.unknown : say ? sayText(say) : known.todo;
  const todo = fmt(words, values);
  const tone = row.state === 'published' ? 'ok' : WARN.has(row.state) || known === S.unknown ? 'warn' : 'len';
  const again = TRY_AGAIN.has(row.state) && !Object.hasOwn(DROPPED, ctx.itemState) && !closed;
  return line({ sending: S.uploading.word, turn: S.turn.word }[say] ?? known.word, todo, tone, { open: again, again, say });
}

/** The reason a post failed. Connected again since then: no connect button, the reason stays as what happened. */
function whyFailed(row, account, at) {
  const why = failOf(row, at);
  const since = Date.parse(account?.connected_at ?? '') > Date.parse(row.updated_at ?? '');
  return why.connect && account?.status === 'connected' && since ? Object.freeze({ ...why, help: '', connect: '' }) : why;
}

/** One entry per platform that has a post worth showing: { key, name, postId, state, word, todo, tone, open, sent, earlier }, in the screen's platform order. */
export function postStates({ posts = [], approvals = [], versionId = null, currentApprovalId = null, itemState = '', paused = false, exportOnly = false, tz, now = Date.now(), accounts = null }) {
  const ctx = { posts, approvals, currentApprovalId, itemState, paused, exportOnly, tz, now };
  // Changing a time moves every waiting post of the video, the older ones this screen does not show too: asked once, over all of them.
  const canMove = moveAllowed(posts, currentApprovalId);
  return Object.freeze(PLATFORM_ORDER.flatMap((key) => {
    const row = rowFor(posts.filter((p) => p.platform === key), versionId);
    const sent = row ? ON_PLATFORM_STATES.includes(row.state) : false;
    const earlier = sent && Boolean(row.version_id && versionId && row.version_id !== versionId); // a copy of an older version
    if (!row) return [];
    const text = textOf(row, ctx);
    const offered = actionsOf(row, text.say, { currentApprovalId, canMove });
    const mayAgain = text.again && !text.say; // nothing but the platform stood in its way
    const byHand = offered.more.some((a) => a.kind === 'postedMyself');
    const failed = row.state === 'failed' ? whyFailed(row, accounts?.[key], { tz, now, out: itemState === 'published', byHand }) : null;
    const act = mayAgain && exportOnly ? withoutSend(offered) : failed?.cause === 'repeat' ? asNew(offered) : offered;
    // Where Choose a new time is a button of this row, the line points at it instead of at "below".
    // Export only, or a repeat whose OK is gone: no button sends it again, so nothing here says to. A sign-in still has its own button.
    const noSend = failed?.cause === 'repeat' ? act.primary?.kind !== 'sendNew' : mayAgain && exportOnly && !failed?.connect;
    const why = failed && noSend ? Object.freeze({ ...failed, help: '' }) : failed;
    // What helps for this cause stands where the general line stood; with no such help, or about something else, the line stays.
    // A failed post that can be sent again says that one way, the one its button is for.
    const again = why && !text.say && act.primary?.kind === 'tryAgain' ? afterPost.says.again : text.todo;
    const said = act.primary?.kind === 'chooseTime' ? afterPost.says.missed : act.primary?.ask ? afterPost.says.missedTry : again;
    const waits = mayAgain && (exportOnly ? S.exportOnly : paused ? afterPost.says.againPaused : '');
    const looked = lookedOf(row, { tz, now, again: [act.primary, act.secondary].some((a) => ['tryAgain', 'sendAgain'].includes(a?.kind)) });
    const saidByLook = looked && said === afterPost.says.again; // what he saw on the platform already says what to press
    const todo = waits || (saidByLook || (why?.help && !text.say) ? '' : said);
    return [Object.freeze({ key, name: P.rowName[key], postId: row.id, state: row.state, sent, earlier, ...text, todo, act, why, looked })];
  }));
}

/** No send button where the platform cannot take the video now (Export may still make sense). */
const withoutSend = (act) => Object.freeze({ primary: null, secondary: null, more: act.more, exportToo: act.exportToo });

/** The app stopped it as a repeat, and would stop the same try again: its button asks whether it goes out as a new video. */
const asNew = (act) => (act.primary?.kind === 'tryAgain' ? Object.freeze({ ...act, primary: Object.freeze({ ...act.primary, kind: 'sendNew' }) }) : act);

/**
 * An ended post on a platform that cannot take the video now: its line points at the reason, not at a time to choose. So does one that goes out as
 * a repeat on YouTube (repeatOk): his yes stands under Where, and only the main button sends it along.
 */
export const linesFor = (states, rows) => Object.freeze(states.map((s) => {
  const row = rows.find((r) => r.key === s.key);
  return s.again && (!row?.canPost || row.repeatOk) && !HELD.has(row?.block) ? Object.freeze({ ...s, todo: S.blocked, act: withoutSend(s.act), looked: s.looked && Object.freeze({ ...s.looked, text: s.looked.found }) }) : s;
}));

/** A used-up limit: nothing on the row helps now, the time offered below is after it. */
export const waitsForLimit = (why) => why.cause === 'limit' && why.wait;
/** A failed post's row has the screen's black button (Try again or Connect again): the post bar's button is then not black. */
export const rowLeads = (states, rows) => linesFor(states, rows).some((s) => Boolean(s.why) && (Boolean(s.why.connect) || s.why.hand || Boolean(s.why.fix) || (SENDS_AGAIN.includes(s.act.primary?.kind) && !waitsForLimit(s.why))));

/** A platform can still take the video from here: now, or after one more step of his (fix). */
export const canStill = (rows) => rows.some((r) => r.canPost || r.fix);

/**
 * The screen then has no post button: there are posts to show and either no approval can be given any more (closed), or no
 * platform can take the video, none can be made ready here (fix) and no post still waits for him (open).
 */
export const postingDone = (rows, states, closed = false) => states.length > 0
  && (closed || (!canStill(rows) && states.every((s) => !s.open)));

/** Done, and nothing left that a change to the cover or caption could reach. */
export const settled = (rows, states, closed = false) => postingDone(rows, states, closed) && (closed || states.every((s) => s.sent));
