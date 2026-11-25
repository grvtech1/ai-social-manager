// A derived, read-only view of where an image post really is. The stored state reads 'published' as soon as ONE platform
// took the post (Facebook can be live while Instagram failed), so the pages need this to say "partly published".
// A platform is "selected" once it has a posted time or link, saved progress (pictures sent), or a failure naming it
// (last_error starts with the platform's name). YouTube is posted by hand: it can be live, but is never missing.

const STARTS_WITH = Object.freeze({ instagram: /^(?:Not sent to )?Instagram\b/, facebook: /^(?:Not sent to )?Facebook\b/ });

const isLive = (post, platform) => Boolean({
  instagram: post.igPostedAt || post.igUrl, facebook: post.fbPostedAt || post.fbUrl, youtube: post.ytPostedAt || post.ytUrl,
}[platform]);

const wasTried = (post, platform) => Boolean({ instagram: post.igState, facebook: post.fbState }[platform])
  || STARTS_WITH[platform].test(String(post.lastError ?? ''));

/** @returns {{ status: 'live'|'partial'|'none', live: string[], missing: string[] }} */
export function publishStatus(post) {
  const live = ['instagram', 'facebook', 'youtube'].filter((p) => isLive(post, p));
  const missing = ['instagram', 'facebook'].filter((p) => !isLive(post, p) && wasTried(post, p));
  const status = live.length === 0 ? 'none' : missing.length ? 'partial' : 'live';
  return { status, live, missing };
}
