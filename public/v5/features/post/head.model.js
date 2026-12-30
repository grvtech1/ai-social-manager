// App v5 Post screen: what the head says about the video, and which parts of the page it needs. Pure: no DOM, no network.
// The head says the state (where it is posted, when it goes out, what failed, or what has to happen first). null = the video is
// approved and can be posted: the head keeps its own words (post.view.js headView).
import { localParts } from '../../../js/publish-spacing.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { settings } from '../../strings/en.settings.js';
import { PLATFORM_ORDER, HELD, whenLabel } from './post.model.js';
import { beforeApproval } from './states.model.js';

const H = CHECK_POST.head;
const P = STRINGS.post;
const X = postExtra.approval;
const NAMES = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' }); // no comma before "and"
const ENDED_BY = Object.freeze({
  'cover changed after approval': X.heldWhy.cover,
  'quality checks changed before publishing': X.heldWhy.checks,
  'sources changed before publishing': X.heldWhy.sources,
});
const STUCK = new Set(['stuck', 'stuckApproved', 'videoRejected', 'videoCancelled', 'closed', 'noApproval']);
const WAITS = new Set(['paused', 'exportOnly', 'late', 'sending', 'turn']);
const QUEUED = new Set(['pending', 'scheduled']);
const BY_STATE = Object.freeze({
  published: 'posted', failed: 'failed', missed: 'missed', held_for_review: 'held', needs_reconciliation: 'unknown',
  uploaded_private: 'hidden', uploaded_unlisted: 'hidden', uploading: 'sending', processing_remote: 'sending',
  pending: 'goes', scheduled: 'goes', scheduled_remote: 'goes',
});
/** Problems first, then what is out, then what is coming. */
const ORDER = Object.freeze(['failed', 'unconnected', 'missed', 'held', 'unknown', 'stopped', 'hidden', 'paused', 'exportOnly', 'late', 'posted', 'sending', 'turn', 'goes']);

/** Why the last OK ended, or '' when this video never had one (or still has it). */
export function endedOk(detail, approvalId = null) {
  if (approvalId) return '';
  const last = (detail?.approvals ?? []).find((a) => a.decision === 'approved' && a.revoked_at);
  if (!last) return '';
  return /^superseded/.test(last.revoked_reason ?? '') ? H.changed : ENDED_BY[last.revoked_reason] ?? X.heldWhy.other;
}

function kindOf(entry) {
  if (STUCK.has(entry.say)) return 'stopped';
  if (WAITS.has(entry.say)) return entry.say;
  if (entry.say === 'approvedAgain' || entry.say === 'held') return 'held';
  return BY_STATE[entry.state] ?? null; // a cancelled post says nothing about where the video stands
}

const sentence = (kind, keys, when = '') => {
  const form = H[kind][keys.length === 1 ? 'one' : 'many'];
  return fmt(form, { names: NAMES.format(keys.map((k) => P.platform[k])), when });
};

function timeOf(entry, posts, clock) {
  const at = Date.parse(posts.find((p) => p.id === entry.postId)?.scheduled_at ?? '');
  // Inside a sentence "today" and "tomorrow" have no capital.
  return Number.isFinite(at) ? whenLabel(localParts(at, clock.tz), clock).replace(/^(Today|Tomorrow)\b/, (day) => day.toLowerCase()) : '';
}

/** A post that still has to go out on a platform whose account is not connected: it will not, until he connects. */
const cutOff = (entry, rows) => (QUEUED.has(entry.state) || entry.state === 'missed') && rows.some((r) => r.key === entry.key && r.block === 'account');
const UNSENT = new Set(['goes', 'late', 'sending', 'turn']);

/** [{ kind, keys, when }] for the posts, problems first; platforms that stand the same are named together. */
function groupsOf(states, posts, clock, on) {
  const rows = states.flatMap((s) => {
    const stands = kindOf(s);
    const kind = UNSENT.has(stands) && cutOff(s, on) ? 'unconnected' : stands;
    return kind ? [{ kind, key: s.key, when: kind === 'goes' ? timeOf(s, posts, clock) : '' }] : [];
  });
  const ids = [...new Set(rows.map((r) => `${r.kind}|${r.when}`))];
  return ids.map((id) => {
    const same = rows.filter((r) => `${r.kind}|${r.when}` === id);
    return { kind: same[0].kind, when: same[0].when, keys: PLATFORM_ORDER.filter((k) => same.some((r) => r.key === k)) };
  }).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

const say = (g) => (g.kind === 'goes' && !g.when ? sentence('own', g.keys) : sentence(g.kind, g.keys, g.when));

function fromPosts(groups, { rows, states, approvalId, ended }) {
  const [first] = groups;
  const rest = approvalId ? rows.filter((r) => r.canPost && !states.some((s) => s.key === r.key && kindOf(s))).map((r) => r.key) : [];
  const more = [ended, rest.length ? fmt(H.still, { names: NAMES.format(rest.map((k) => P.platform[k])) }) : ''];
  const oneTime = groups.length === 1 && first.kind === 'goes' && first.when;
  const title = oneTime ? fmt(H.when, { when: first.when }) : groups.length === 1 ? say(first) : groups.map((g) => `${say(g)}.`).join(' ');
  const line = [oneTime ? fmt(H.on, { names: NAMES.format(first.keys.map((k) => P.platform[k])) }) : '', ...more].filter(Boolean).join(' ');
  return { title, line };
}

/**
 * { title, line, open: { href, label } | null } or null. states = the posts as the screen shows them, posts = the raw post rows
 * (for their times), rows = platformRows(), detail = GET /api/content/:id.
 */
export function postHead({ states = [], posts = [], rows = [], detail = null, approvalId = null, contentId = null, tz, now = Date.now() }) {
  const ended = endedOk(detail, approvalId);
  const state = String(detail?.item?.state ?? '');
  const check = contentId ? { href: `#/review/${encodeURIComponent(contentId)}`, label: H.openCheck } : null;
  const boxBelow = Boolean(ended) && state === 'review_required'; // the Approve box stands under the head then
  const open = !approvalId && !boxBelow && state !== 'published' ? check : null;
  const groups = groupsOf(states, posts, { tz, now }, rows);
  if (groups.length) return Object.freeze({ ...fromPosts(groups, { rows, states, approvalId, ended }), open: ended ? open : null });
  if (!approvalId) {
    if (ended) return Object.freeze({ title: H.again, line: [ended, beforeApproval(state)].filter(Boolean).join(' '), open });
    return Object.freeze({ title: H.check, line: beforeApproval(state) || H.notApproved, open });
  }
  if (rows.some((r) => r.canPost || r.fix)) return null;
  if (rows.some((r) => r.block === 'unknown')) return Object.freeze({ title: H.unread, line: '', open: null }); // the list under it says what to do
  const connect = rows.some((r) => r.reason === P.notConnectedFacebook || r.reason === fmt(P.notConnected, { name: P.platform[r.key] }));
  return Object.freeze({
    title: H.noPlace,
    line: '', // the list under it says why, platform by platform
    open: Object.freeze({ href: connect ? '#/settings/accounts' : rows.some((r) => r.block === 'off') ? '#/settings/rules' : '#/settings', label: H.openSettings }),
  });
}

/** The rows the Where sheet offers: he can switch them, make what they need, or a post of theirs waits to be sent again. */
export const chooseRows = (rows, states) => rows.filter((r) => r.canPost || r.fix || (!HELD.has(r.block) && states.some((s) => s.key === r.key && s.again)));

/**
 * Why the other platforms are not offered, as one short list for the head: those with no account together in one sentence, the
 * rest with their own reason. A platform that has a post to show says nothing here. The place names are the app's own sentences'.
 */
export function offLines(rows, states) {
  const offered = chooseRows(rows, states);
  const off = rows.filter((r) => !offered.includes(r) && !states.some((s) => s.key === r.key && kindOf(s) && !cutOff(s, rows)));
  const apart = off.filter((r) => r.reason === P.notConnectedFacebook || r.reason === fmt(P.notConnected, { name: P.platform[r.key] }));
  const together = apart.length > 1 ? [fmt(H.notConnected, { names: NAMES.format(apart.map((r) => P.platform[r.key])), section: settings.groups.accounts })] : [];
  const lines = [...together, ...off.filter((r) => !together.length || !apart.includes(r))
    .map((r) => (r.reason === P.switchedOff ? fmt(H.offFor, { name: P.platform[r.key], why: r.reason }) : r.reason))];
  return Object.freeze([...new Set(lines)]); // one sentence may stand for several platforms
}
