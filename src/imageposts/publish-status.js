// A derived, read-only view of where an image post really is. The stored state reads 'published' as soon as ONE platform
// took the post (Facebook can be live while Instagram failed), so the pages need this to say "partly published".
// A platform is "selected" once it has a posted time or link, a saved record (pictures sent, or an attempt that failed:
// publish-notes.js), or a note naming it (last_error starts with its name). YouTube is posted by hand: it can be live,
// but is never missing.

const TRACKED = Object.freeze(['instagram', 'facebook']);
const STARTS_WITH = Object.freeze({ instagram: /^(?:Not sent to )?Instagram\b/, facebook: /^(?:Not sent to )?Facebook\b/ });
// The words of a note that asks him to look at the profile (publish failures, the app's restart recovery).
const ASKS_TO_CHECK = /\bCheck (?:your )?(?:Instagram|Facebook)\b|inspect the remote post/;

const isLive = (post, platform) => Boolean({
  instagram: post.igPostedAt || post.igUrl, facebook: post.fbPostedAt || post.fbUrl, youtube: post.ytPostedAt || post.ytUrl,
}[platform]);

const saved = (post, platform) => ({ instagram: post.igState, facebook: post.fbState })[platform];

/** The post's one note, when it is about this platform. */
const ownNote = (post, platform) => (STARTS_WITH[platform].test(String(post.lastError ?? '')) ? post.lastError : null);

export const PLATFORM_NAME = Object.freeze({ instagram: 'Instagram', facebook: 'Facebook' });
const PROFILE = Object.freeze({ instagram: 'Instagram profile', facebook: 'Facebook Page' });

/** Saved publish progress that cannot be read (store.js `unreadable`): it may hold a post that went out. */
const isUnreadable = (post, platform) => Boolean(post.unreadable?.includes(platform));
export const unreadableAdvice = (platform) => `Check your ${PROFILE[platform]}: if the post is there, mark it as posted. If it is not there, make a new post.`;
export const unreadableNote = (platform) => `The saved ${PLATFORM_NAME[platform]} publishing progress of this post cannot be read, so nothing was sent. ${unreadableAdvice(platform)}`;

/**
 * The platform may already show the post: the carousel was made, the Page post request went out, or the saved progress
 * cannot be read.
 */
export const isStarted = (post, platform) => isUnreadable(post, platform) || Boolean(platform === 'instagram'
  ? post.igState?.carouselId || post.igState?.mediaId
  : post.fbState?.postSent || post.fbState?.postId);

export const asksToCheck = (note) => ASKS_TO_CHECK.test(String(note ?? ''));

// The states in which a post may be published.
const PUBLISHABLE = new Set(['approved', 'publishing', 'published']);

/**
 * A Facebook send that was never confirmed (the request went out, no post id, not marked posted) on a post that may be
 * published: { sentAt } of the latest send, else null. Only then can he "Send to Facebook again".
 */
export function unconfirmedFacebookSend(post) {
  const s = post.fbState;
  if (!PUBLISHABLE.has(post.state) || isLive(post, 'facebook') || !s?.postSent || s.postId) return null;
  return { sentAt: s.lastSentAt ?? s.sentAt ?? null };
}

// How a refusal's note starts: nothing was sent (publish-notes.js savingRefusal).
export const REFUSAL = /^(?:Held:|Not sent to )/;

/** A fresh approval answers a refusal, unless it asks him to check or its platform may already show the post. */
const isAnswered = (post, platform, note) => REFUSAL.test(String(note ?? '')) && !asksToCheck(note) && !(platform && isStarted(post, platform));

/**
 * What a fresh approval makes out of date.
 * @returns {{ note: boolean, platforms: string[] }} the post's one note, and the platforms whose saved failure it is
 */
export function answeredByApproval(post) {
  const named = TRACKED.find((p) => !isLive(post, p) && STARTS_WITH[p].test(String(post.lastError ?? '')));
  return {
    note: isAnswered(post, named, post.lastError),
    platforms: TRACKED.filter((p) => { const failure = saved(post, p)?.failure; return failure && !failure.check && isAnswered(post, p, failure.note); }),
  };
}

/** @returns {{ status: 'live'|'partial'|'none', live: string[], missing: string[] }} */
export function publishStatus(post) {
  const live = [...TRACKED, 'youtube'].filter((p) => isLive(post, p));
  const missing = TRACKED.filter((p) => !isLive(post, p) && Boolean(saved(post, p) || ownNote(post, p) || isUnreadable(post, p)));
  const status = live.length === 0 ? 'none' : missing.length ? 'partial' : 'live';
  return { status, live, missing };
}

// A note written after Instagram took the post, about how it took it (publishing/instagram.js configIssueNote).
const ABOUT_THE_LIVE_POST = /^Instagram published this\b/;

/**
 * The post's note as the pages show it: null once a finished publish made it out of date. A platform's own note is old
 * once that platform has the post; a "Held:" note once Instagram or Facebook has it and nothing is missing. Every other
 * note stays. Nothing stored changes.
 */
export function currentNote(post) {
  const note = post.lastError ?? null;
  if (!note || ABOUT_THE_LIVE_POST.test(note)) return note;
  const posted = TRACKED.filter((p) => isLive(post, p));
  const answered = posted.some((p) => STARTS_WITH[p].test(note))
    || (note.startsWith('Held:') && posted.length > 0 && publishStatus(post).missing.length === 0);
  return answered ? null : note;
}

/**
 * What to tell him about the missing platforms: `unconfirmed` ones may already show the post (he looks at the profile
 * before publishing again); `notes` is each one's latest saved words. `running`: platforms a publish job is on now.
 * @returns {{ unconfirmed: string[], notes: Record<string, string> }}
 */
export function publishAttention(post, running = []) {
  const open = publishStatus(post).missing.filter((p) => !running.includes(p));
  // Unreadable progress always says what to do, also when the post's one note is about the other platform.
  const noteOf = (p) => (isUnreadable(post, p) ? unreadableNote(p) : ownNote(post, p) ?? saved(post, p)?.failure?.note ?? null);
  return {
    unconfirmed: open.filter((p) => isStarted(post, p) || Boolean(saved(post, p)?.failure?.check) || asksToCheck(noteOf(p))),
    notes: Object.fromEntries(open.map((p) => [p, noteOf(p)]).filter(([, note]) => note)),
  };
}
