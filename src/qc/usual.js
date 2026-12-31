// What he has seen before, so the Check screen can stay quiet: the warnings his last approved videos had, and how long
// his last posted videos were. Nothing is taken out of a report here; the screen only folds some warnings into one line.
import { parseJson } from '../core/util.js';

export const USUAL_VIDEOS = 5;
export const POSTED_VIDEOS = 10;

/** Warnings that are shown however often he has seen them. */
export const NEVER_FOLDED = Object.freeze({
  // Looked at before a post: privacy, rights and labels, a platform that would refuse, broken sound or picture.
  care: Object.freeze([
    'privacy.screen_scan', 'privacy.text', 'content.links', 'presenter.review',
    'assets.rights', 'assets.voice', 'disclosure.stock', 'disclosure.ai', 'disclosure.voice_match', 'human.only',
    'instagram.safe', 'instagram.caption_hashtags', 'metadata.limits', 'youtube.chapters', 'facebook.version',
    'video.present', 'video.format', 'video.faststart', 'video.size', 'video.stream_durations', 'video.black_frames', 'cuts.frames',
    'audio.intelligible', 'captions.followed', 'edit.over_words', 'effects.missing', 'look.applied', 'package.valid', 'content.placeholders',
  ]),
  // About this video's own words: the same check id last week was about another sentence.
  words: Object.freeze([
    'sources.fresh', 'claims.sourced', 'claims.rumor', 'claims.attribution', 'claims.prediction', 'claims.numbers', 'claims.quoted', 'claims.dates',
    'post.facts', 'facts.onscreen', 'facts.spoken', 'facts.pack', 'motion.quotes', 'motion.quote_who', 'narration.matches_script', 'critic.story',
  ]),
});
// A note about his own habit, never news: small even the first time.
const ALWAYS_SMALL = new Set(['video.duration']);

/** Check ids he ticked on his last five other approved videos. */
export function usualWarnings(db, contentId) {
  const rows = db.all("SELECT content_id, acknowledged_json FROM approvals WHERE decision = 'approved' AND reviewer = 'owner' AND content_id != ? ORDER BY created_at DESC LIMIT 100", contentId);
  const videos = new Map();
  for (const r of rows) if (videos.size < USUAL_VIDEOS && !videos.has(r.content_id)) videos.set(r.content_id, parseJson(r.acknowledged_json, []));
  return new Set([...videos.values()].flat());
}

/** { care: [ids shown first], small: [ids folded into one line] }. Only warnings: a fail or his own tick is never sorted here. */
export function foldOf(checks, usual) {
  const warns = (checks ?? []).filter((c) => c.status === 'warn').map((c) => c.id);
  const care = new Set(NEVER_FOLDED.care);
  const words = new Set(NEVER_FOLDED.words);
  return {
    care: warns.filter((id) => care.has(id)),
    small: warns.filter((id) => !care.has(id) && !words.has(id) && (ALWAYS_SMALL.has(id) || usual.has(id))),
  };
}

/** Seconds of his last posted videos, newest first (this one left out). */
export function postedLengths(db, contentId) {
  return db.all(
    `SELECT r.duration_s AS seconds, MAX(p.published_at) AS at FROM posts p JOIN approvals a ON a.id = p.approval_id JOIN renders r ON r.id = a.render_id
     WHERE p.state = 'published' AND p.content_id != ? AND r.duration_s > 0 GROUP BY p.content_id ORDER BY at DESC LIMIT ${POSTED_VIDEOS}`,
    contentId,
  ).map((r) => r.seconds);
}
