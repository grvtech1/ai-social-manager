// App v5 P1A (PR 2): the Post screen's inputs from the existing API answers. Pure and immutable.
// detail = GET /api/content/:id, accounts = GET /api/accounts, settings = GET /api/settings .settings, posts = GET /api/posts (all videos).
import { currentApproval } from '../../../v2/features/videos/publishing.model.js';
import { nextFreeSlot } from '../../../js/publish-spacing.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PLATFORM_ORDER, ON_PLATFORM_STATES } from './post.model.js';
import { postStates, approvalClosed } from './states.model.js';
import { exportOffered, manualOffers } from './after-post.model.js';

const P = STRINGS.post;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const DEFAULT_TIME = '18:30'; // the same default as the v2 publish sheet

/** The posts that block a platform: copies on the platform of any version, and queued ones of the current version (the server's rules). */
const blockingPosts = (posts, versionId) => posts.filter((p) => ON_PLATFORM_STATES.includes(p.state) || !versionId || !p.version_id || p.version_id === versionId);

/** A package with a script (as src/content/recording-origin.js sees it): not one made from his recording, and not none. */
const fromScript = (pkg) => Boolean(pkg) && !(pkg.generation?.method === 'manual' && pkg.generation?.provider === 'recording');

const WAITING = Object.freeze(['pending', 'scheduled', 'missed']); // the posts a new version cancels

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
    canExport: exportOffered({ itemState: item.state ?? '', approvalId, renderId: detail?.render?.id ?? null, entries: states }) || manual.length > 0, // Export for a manual upload: also while a platform has no post of its own
    manual, // I posted it myself, on a platform with no post of its own
    closed: approvalClosed(item.state ?? '', approvalId),
    pkg: detail?.version?.package ?? null,
    madeFromScript: fromScript(detail?.version?.package), // Post links back to Make for these; a video from his recording goes back to Edit only
    versionId: detail?.version?.id ?? null, // sent with a caption save: the server refuses it when another version came meanwhile
    videoUrl: detail?.urls?.video ?? null,
    posterUrl: detail?.urls?.cover ?? null,
    tz,
    slot: Object.freeze(slot),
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
