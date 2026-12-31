// What he has seen before, so the Check screen can stay quiet: the warnings his last approved videos had, and how long
// his last posted videos were. Nothing is taken out of a report here; the screen only folds some warnings into one line.
import { parseJson } from '../core/util.js';

export const USUAL_VIDEOS = 5;
export const POSTED_VIDEOS = 10;

/** Looked at before a post (privacy, rights and labels, a platform that would refuse, a broken file): shown first, always. */
export const CARE = Object.freeze([
  'privacy.screen_scan', 'privacy.text', 'content.links', 'presenter.review',
  'assets.rights', 'assets.voice', 'disclosure.stock', 'disclosure.ai', 'disclosure.voice_match', 'human.only',
  'instagram.safe', 'instagram.caption_hashtags', 'metadata.limits', 'youtube.chapters', 'facebook.version',
  'video.present', 'video.format', 'video.faststart', 'video.size', 'video.stream_durations', 'video.black_frames', 'cuts.frames',
  'audio.intelligible', 'captions.followed', 'edit.over_words', 'effects.missing', 'look.applied', 'package.valid', 'content.placeholders',
]);

/**
 * The only warnings that may fold: habits of how his videos are made, which mean the same thing every time. Anything
 * about this video's own words, picture or sound, and any new check, is shown.
 */
export const FOLDABLE = Object.freeze([
  'video.duration', 'audio.loudness', 'audio.true_peak',
  'hook.formula', 'hook.length', 'hook.early_value', 'hook.opener_style', 'hook.rehook', 'hook.title_words', 'hook.first_frame', 'hook.first_change',
  'content.cta', 'content.takeaway', 'content.language', 'series.length', 'demo.present',
  'title.keyword', 'writing.human', 'writing.rhythm', 'writing.spoken',
  'critic.static_stretch', 'critic.transitions', 'critic.first_word', 'critic.first_frame_motion',
  'cuts.per_min', 'motion.mean', 'motion.still_run', 'quality.numbers', 'recording.quality',
]);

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
  return {
    care: warns.filter((id) => CARE.includes(id)),
    small: warns.filter((id) => FOLDABLE.includes(id) && usual.has(id)),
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
