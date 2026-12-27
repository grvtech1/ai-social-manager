// Results, "Time and money": what GET /api/analytics/efficiency holds, or nothing at all. Pure.
const whole = n => Number.isInteger(n) && n >= 0;
const amount = n => Number.isFinite(n) && n >= 0;

/** { days, videos, timed, minutes, spent, each } or null when the answer cannot be read. Never a made-up zero. */
export function costModel(data) {
  if (data === null || typeof data !== 'object') return null;
  const { days, approvedVideos, timedVideos, avgMinutesPerVideo, costUsd, costPerVideo } = data;
  if (!whole(days) || !whole(approvedVideos) || !whole(timedVideos) || !amount(costUsd)) return null;
  if (timedVideos > 0 && !amount(avgMinutesPerVideo)) return null;
  if (approvedVideos > 0 && !amount(costPerVideo)) return null;
  return {
    days, videos: approvedVideos, timed: timedVideos, spent: costUsd,
    minutes: timedVideos > 0 ? avgMinutesPerVideo : null,
    each: approvedVideos > 0 ? costPerVideo : null,
  };
}
