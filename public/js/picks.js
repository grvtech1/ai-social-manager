/**
 * Pure helper for selecting the weekly topic picks on the Ideas page.
 * No side effects, no imports — safe to use in both the browser view and Node tests.
 *
 * @param {Array}  topics  Topic objects as returned by GET /api/topics?status=candidate
 * @param {Date}   now     Reference date (default: current time)
 * @returns {Array} At most 5 topics: this-week topics first (by score), then older ones.
 */
export function pickWeeklyTopics(topics, now = new Date()) {
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const weekMs = 7 * 24 * 60 * 60 * 1000;

  // 1. Keep only valid candidates: not expired, not dismissed/archived/produced.
  const active = topics.filter((t) => {
    if (t.status && t.status !== 'candidate') return false;
    if (t.expires_at && new Date(t.expires_at).getTime() < nowMs) return false;
    return true;
  });

  // 2. Tag each topic as this-week (created or updated within the past 7 days).
  //    We use a parallel array so the original objects are never mutated.
  const tagged = active.map((t) => {
    const ts = t.updated_at || t.created_at;
    const inWeek = Boolean(ts) && nowMs - new Date(ts).getTime() <= weekMs;
    return { topic: t, inWeek };
  });

  // 3. Sort: this-week topics first, then by score descending within each group.
  tagged.sort((a, b) => {
    if (a.inWeek !== b.inWeek) return a.inWeek ? -1 : 1;
    return (b.topic.score ?? 0) - (a.topic.score ?? 0);
  });

  // 4. Return at most 5 original topic objects (never the tagged wrappers).
  return tagged.slice(0, 5).map(({ topic }) => topic);
}
