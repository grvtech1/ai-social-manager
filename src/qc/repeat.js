// The same story twice splits its views (17-18 Oct: the murder tip went out twice, a day apart, under one title; the
// second got no reach of its own). A video whose story matches one posted in the last REPEAT.days days is a warning to
// acknowledge — a deliberate repeat (a test of a new telling) stays his call; it never blocks.
import { jaccard, keywords, parseJson } from '../core/util.js';

export const REPEAT = Object.freeze({ days: 21, similar: 0.5 });

/** One QC check: is this story one already posted (topic_history, written when a video is published)? */
export function repeatStoryCheck(db, contentId, pkg, { now = new Date(), rules = REPEAT } = {}) {
  const label = 'Not a story already posted';
  const mine = keywords(`${pkg.topic?.title ?? ''} ${pkg.topic?.question ?? ''}`);
  const since = new Date(now.getTime() - rules.days * 86_400_000).toISOString();
  const rows = db.all('SELECT title, keywords_json, covered_at FROM topic_history WHERE content_id != ? AND covered_at >= ? ORDER BY covered_at DESC', contentId, since);
  const hit = rows
    .map((r) => ({ ...r, same: jaccard(mine, parseJson(r.keywords_json, [])) }))
    .filter((r) => r.same >= rules.similar)
    .sort((a, b) => b.same - a.same)[0];
  if (!hit) return { id: 'content.repeat_story', group: 'Content', label, status: 'pass', detail: `No video posted in the last ${rules.days} days tells this story.`, fix: null };
  return {
    id: 'content.repeat_story', group: 'Content', label, status: 'warn',
    detail: `"${hit.title}" was posted on ${hit.covered_at.slice(0, 10)} (${Math.round(hit.same * 100)}% the same words). The same story twice splits its views.`,
    fix: 'Give it a clearly new angle and title, or pick another topic. Acknowledge it if the repeat is a deliberate test.',
  };
}
