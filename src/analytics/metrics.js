// Platform metric definitions (from official docs, 2026-10-01) and calculated metrics.
// Raw observations are stored as-is; everything below is computed on read.
export const METRIC_DEFINITIONS = [
  ['youtube', 'shownInFeed', 'Shown in feed', 'Times this Short appeared in the Shorts feed. Enter the count from YouTube Studio.', 'count', 'https://support.google.com/youtube/answer/12942217'],
  ['youtube', 'views', 'Views', 'Since 31 Mar 2025, a Shorts view counts every time it starts to play or replay (no minimum watch time).', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'engagedViews', 'Engaged views', 'Shorts views where the viewer chose to keep watching (the pre-2025 view definition; used for revenue).', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'estimatedMinutesWatched', 'Minutes watched', 'Estimated minutes watched.', 'minutes', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'averageViewDuration', 'Avg view duration', 'Average length of playback, in seconds.', 'seconds', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'averageViewPercentage', 'Avg % viewed', 'Average percentage of the video watched per view.', 'percent', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'likes', 'Likes', 'Likes.', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'comments', 'Comments', 'Comments.', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'shares', 'Shares', 'Times shared through the Share button.', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'subscribersGained', 'Subscribers gained', 'Subscribers gained on this video\'s watch page.', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['youtube', 'stayedToWatchPct', 'Stayed to watch', 'Shorts: share of views where the viewer kept watching instead of swiping away (YouTube Studio → Analytics → Engagement → "How viewers engaged"). The Analytics API does not return it, so you type it in.', 'percent', null],
  ['youtube', 'subscribersLost', 'Subscribers lost', 'Subscribers lost on this video\'s watch page.', 'count', 'https://developers.google.com/youtube/analytics/metrics'],
  ['instagram', 'views', 'Views', 'Times the reel started to play or replay (replaced plays/impressions from 21 Apr 2025).', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'reach', 'Reach', 'Unique accounts that saw the reel.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'saved', 'Saves', 'Times the reel was saved.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'shares', 'Shares', 'Times the reel was shared.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'likes', 'Likes', 'Likes.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'comments', 'Comments', 'Comments.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'total_interactions', 'Interactions', 'Likes + comments + saves + shares.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'ig_reels_avg_watch_time', 'Avg watch time', 'Average milliseconds played per session, including replays.', 'ms', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'ig_reels_video_view_total_time', 'Total watch time', 'Total milliseconds played across sessions, including replays.', 'ms', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'follows', 'Follows', 'Follows attributed to the reel (added to the API in 2026; may be unavailable on older media).', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'profile_visits', 'Profile visits', 'Profile visits attributed to the reel.', 'count', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['instagram', 'reels_skip_rate', 'Skip rate', 'Share of views skipped within the first 3 seconds (viewed-vs-skipped signal).', 'percent', 'https://developers.facebook.com/docs/instagram-platform/insights/'],
  ['facebook', 'views', 'Plays', 'Times the reel started to play after an impression, replays included (fb_reels_total_plays).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'plays', 'Plays (no replays)', 'Times the reel started to play, replays not counted (blue_reels_play_count).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'replays', 'Replays', 'Times the reel played again after the first play (fb_reels_replay_count).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'reach', 'Reach', 'People who saw the reel at least once. Facebook no longer gives it for Reels (post_impressions_unique is refused), so it shows as unavailable.', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'fb_reels_avg_watch_time', 'Avg watch time', 'Average milliseconds played per play, replays included (post_video_avg_time_watched).', 'ms', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'fb_reels_view_total_time', 'Total watch time', 'Total milliseconds played, replays included (post_video_view_time).', 'ms', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'follows', 'Follows', 'Follows from the reel (post_video_followers).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'likes', 'Reactions', 'Likes and other reactions on the reel (post_video_likes_by_reaction_type).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'comments', 'Comments', 'Comments on the reel (post_video_social_actions).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
  ['facebook', 'shares', 'Shares', 'Times the reel was shared (post_video_social_actions).', 'count', 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/'],
];

export function seedMetricDefinitions(db) {
  for (const [platform, metric, label, definition, unit, url] of METRIC_DEFINITIONS) {
    db.run('INSERT OR REPLACE INTO metric_definitions (platform, metric, label, definition, unit, source_url) VALUES (?, ?, ?, ?, ?, ?)', platform, metric, label, definition, unit, url);
  }
}

/** The rates and their two counts: [top, bottom]. */
export const RATES = Object.freeze({
  engaged_view_rate: ['engagedViews', 'views'], shares_per_1k_views: ['shares', 'views'], subs_per_1k_engaged: ['subscribersGained', 'engagedViews'],
  shares_per_1k_reach: ['shares', 'reach'], saved_per_1k_reach: ['saved', 'reach'], follows_per_1k_reach: ['follows', 'reach'],
});
/** What a top count is divided by: the snapshot's own number, unless it was read too long before or after (`bottoms`, collect.js pickSnapshot; null = none fits). */
export const bottomFor = (raw, bottoms, top, bottom) => (`${top}/${bottom}` in bottoms ? bottoms[`${top}/${bottom}`] : raw[bottom]);

/**
 * Derived metrics from one snapshot's raw values. Undefined when inputs are missing. `bottoms`: see bottomFor.
 */
export function calculated(platform, raw, durationSeconds, bottoms = {}) {
  const rate = (num, den) => (raw[num] !== undefined && bottomFor(raw, bottoms, num, den) ? raw[num] / bottomFor(raw, bottoms, num, den) : undefined);
  const per1k = (num, den) => (rate(num, den) === undefined ? undefined : rate(num, den) * 1000);
  if (platform === 'youtube') {
    return {
      avg_view_pct: raw.averageViewPercentage,
      engaged_view_rate: rate('engagedViews', 'views'),
      shares_per_1k_views: per1k('shares', 'views'),
      subs_per_1k_engaged: per1k('subscribersGained', 'engagedViews'),
      net_subscribers: raw.subscribersGained !== undefined ? raw.subscribersGained - (raw.subscribersLost ?? 0) : undefined,
    };
  }
  // Instagram and Facebook report an average watch time per play (ms), each under its own name (Facebook's counts
  // replays, so its share is capped at 100%). Facebook's was read from Instagram's field, so it never had one.
  const avgMs = platform === 'facebook' ? raw.fb_reels_avg_watch_time : raw.ig_reels_avg_watch_time;
  const avgWatchS = avgMs !== undefined ? avgMs / 1000 : undefined;
  return {
    avg_view_pct: avgWatchS !== undefined && durationSeconds ? Math.min(100, (avgWatchS / durationSeconds) * 100) : undefined,
    shares_per_1k_reach: per1k('shares', 'reach'),
    saved_per_1k_reach: per1k('saved', 'reach'),
    follows_per_1k_reach: per1k('follows', 'reach'),
    skip_rate: raw.reels_skip_rate,
  };
}

export const CALCULATED_LABELS = {
  avg_view_pct: 'Avg % viewed (YouTube: reported; Instagram and Facebook: avg watch time ÷ duration, replays included on Facebook)',
  engaged_view_rate: 'Engaged views ÷ views',
  shares_per_1k_views: 'Shares per 1k views',
  subs_per_1k_engaged: 'Subscribers per 1k engaged views',
  net_subscribers: 'Net subscribers',
  shares_per_1k_reach: 'Shares per 1k reach',
  saved_per_1k_reach: 'Saves per 1k reach',
  follows_per_1k_reach: 'Follows per 1k reach',
  skip_rate: 'Skip rate (first 3 s)',
};
