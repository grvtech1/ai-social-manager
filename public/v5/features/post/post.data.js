// App v5 P1A (PR 2): the Post screen's inputs from the existing API answers. Pure and immutable.
// detail = GET /api/content/:id, accounts = GET /api/accounts, settings = GET /api/settings .settings, posts = GET /api/posts (all videos).
import { currentApproval } from '../../../v2/features/videos/publishing.model.js';
import { nextFreeSlot, localParts } from '../../../js/publish-spacing.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PLATFORM_ORDER, ON_PLATFORM_STATES, whenLabel } from './post.model.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { postStates, approvalClosed } from './states.model.js';
import { exportOffered, manualOffers } from './after-post.model.js';
import { isRecordingOrigin } from '../../core/recording-origin.js';

const P = STRINGS.post;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const DEFAULT_TIME = '18:30'; // the same default as the v2 publish sheet
const AFTER_RESET_MS = 10 * 60_000; // a little after a limit starts again, not on the minute

/**
 * What this video's failed posts hold back: waits { key: when its limit starts again }, held { key: { block, reason } } for a
 * platform nothing can be sent to from here. YouTube with early upload takes the file when he presses Schedule, so no later
 * time helps before its limit starts again.
 */
function holdsOf(states, { tz, now, early, posted, approvalId }) {
  const waits = {};
  const held = {};
  for (const { key, why, postId } of states) {
    if (!why) continue;
    const values = { name: P.platform[key] };
    if (why.hand) held[key] = { block: 'byHand', reason: fmt(CHECK_POST.off.byHand, values) };
    // Refused for what it says, and this OK still says the same: its post above is the one place that offers it (not the bar too).
    else if ((why.fix || why.cause === 'repeat') && posted.find((p) => p.id === postId)?.approval_id === approvalId) held[key] = { block: 'refused', reason: fmt(CHECK_POST.off[why.fix ? 'refused' : 'repeat'], values) };
    else if (why.free > now && key === 'youtube' && early) {
      const when = whenLabel(localParts(why.free, tz), { now, tz }).replace(/^(Today|Tomorrow)\b/, (day) => day.toLowerCase());
      held[key] = { block: 'limit', reason: fmt(CHECK_POST.off.limit, { ...values, when }) };
    } else if (why.free > now) waits[key] = why.free;
  }
  return { waits, held };
}

/** The posts that block a platform: copies on the platform of any version, and queued ones of the current version (the server's rules). */
const blockingPosts = (posts, versionId) => posts.filter((p) => ON_PLATFORM_STATES.includes(p.state) || !versionId || !p.version_id || p.version_id === versionId);

/** A package with a script (as src/content/recording-origin.js sees it): not one made from his recording, and not none. */
const fromScript = (pkg) => Boolean(pkg) && !isRecordingOrigin(pkg);

const WAITING = Object.freeze(['pending', 'scheduled', 'missed']); // the posts a new version cancels

/** { same, day, at, out } of the video on YouTube that this one would repeat (the server's youtubeRepeat), or null. at: his yes names it by that; out: this one is out elsewhere, so its title stays. */
const repeatOf = (found, { tz, out }) => (found ? Object.freeze({ same: found.same, out, at: found.at, day: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: tz }).format(new Date(found.at)) }) : null);

export function fromDetail({ detail, accounts = null, settings, ops = null, posts = [], now = Date.now() }) {
  const item = detail?.item ?? {};
  const versionId = detail?.version?.id ?? item.current_version_id ?? null;
  const pub = settings?.publishing ?? {};
  const tz = pub.timezone;
  const duration = Number(detail?.render?.duration_s);
  const usualTime = pub.postTimes?.youtube ?? DEFAULT_TIME;
  const slot = nextFreeSlot(posts, { contentId: item.id, now, time: usualTime, tz, plannedAt: item.scheduled_at ?? null });
  const approvalId = (detail?.item && currentApproval({ ...detail, approvals: detail.approvals ?? [] })?.id) ?? null;
  const posted = Array.isArray(detail?.posts) ? detail.posts : [];
  const paused = Boolean(ops?.emergencyStop || ops?.paused?.publishing);
  const exportOnly = pub.mode === 'export_only';
  const states = postStates({ accounts, posts: posted, approvals: detail?.approvals ?? [], versionId, currentApprovalId: approvalId, itemState: item.state ?? '', paused, exportOnly, tz, now });
  const { waits, held } = holdsOf(states, { tz, now, early: pub.youtube?.uploadEarlyWithPublishAt === true, posted, approvalId });
  const waiting = PLATFORM_ORDER.filter((k) => waits[k]);
  const later = waiting.length ? Object.freeze({
    ...nextFreeSlot(posts, { contentId: item.id, now, time: usualTime, tz, plannedAt: item.scheduled_at ?? null, notBefore: Math.max(...waiting.map((k) => waits[k])) + AFTER_RESET_MS }),
    after: LIST.format(waiting.map((k) => P.platform[k])),
  }) : null;
  const closed = approvalClosed(item.state ?? '', approvalId);
  const manual = manualOffers({ itemState: item.state ?? '', approvalId, renderId: detail?.render?.id ?? null, targets: Array.isArray(item.targetPlatforms) ? item.targetPlatforms : [], entries: states });
  return Object.freeze({
    id: item.id ?? null,
    title: String(item.title ?? ''),
    lang: item.language === 'hinglish' ? 'hi-Latn' : '',
    renderId: detail?.render?.id ?? null,
    approvalId,
    // What a new version would cost, as this page read it: a save says so, and the server refuses it when that is no longer true.
    believes: Object.freeze({
      approvalId: (detail?.approvals ?? []).find((a) => a.decision === 'approved' && !a.revoked_at)?.id ?? null,
      waitingPostIds: Object.freeze(posted.filter((p) => WAITING.includes(p.state)).map((p) => p.id)),
    }),
    states,
    gone: detail?.filmDeleted?.at ? detail.filmDeleted : null, // he deleted the file: no player, no export
    canExport: !detail?.filmDeleted && (exportOffered({ itemState: item.state ?? '', approvalId, renderId: detail?.render?.id ?? null, entries: states }) || manual.length > 0), // Export for a manual upload: also while a platform has no post of its own
    manual, // I posted it myself, on a platform with no post of its own
    closed,
    pkg: detail?.version?.package ?? null,
    madeFromScript: fromScript(detail?.version?.package), // Post links back to Make for these; a video from his recording goes back to Edit only
    versionId: detail?.version?.id ?? null, // sent with a caption save: the server refuses it when another version came meanwhile
    videoUrl: detail?.urls?.video ?? null,
    posterUrl: detail?.urls?.cover ?? null,
    tz,
    slot: Object.freeze(slot),
    later, // the offered slot while a platform waits for its limit (post.model.js slotFor)
    waits: Object.freeze(waits),
    // what the Settings change about "goes to ...": nothing goes out, or YouTube does not show it to everyone (public on time = the upload waits private, then opens)
    rules: Object.freeze({ paused, exportOnly, youtubeAs: pub.youtube?.privacyStatus ?? 'public', publicOnTime: pub.youtube?.uploadEarlyWithPublishAt === true }),
    usualTime,
    rowsInput: Object.freeze({
      targets: Array.isArray(item.targetPlatforms) ? item.targetPlatforms : [],
      enabled: Array.isArray(pub.platforms) ? pub.platforms : [],
      accounts,
      media: Object.freeze({ durationS: duration > 0 ? duration : null, fbReady: Boolean(detail?.urls?.fb), fbNeedsReview: Boolean(detail?.urls?.fbNeedsReview) }),
      posts: blockingPosts(posted, versionId),
      pkg: detail?.version?.package ?? null,
      held: Object.freeze(held),
      repeat: closed ? null : repeatOf(detail?.youtubeRepeat, { tz, out: item.state === 'published' && states.some((s) => s.sent) }), // closed: nothing can be sent any more
    }),
  });
}

const names = (rows) => LIST.format(PLATFORM_ORDER.filter((k) => rows.some((r) => r.key === k)).map((k) => P.platform[k]));

/** 'Instagram and YouTube are ready. Facebook is off: see why at Where.' */
export function headLine(rows) {
  const ready = rows.filter((r) => r.canPost);
  const off = rows.filter((r) => !r.canPost);
  if (!ready.length) return P.noneReady;
  const first = fmt(ready.length === 1 ? P.readyOne : P.readyMany, { names: names(ready) });
  return off.length ? `${first} ${fmt(off.length === 1 ? P.offOne : P.offMany, { names: names(off) })}` : first;
}
