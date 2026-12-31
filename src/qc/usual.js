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
  'video.present', 'video.format', 'video.faststart', 'video.size', 'video.stream_durations', 'video.black_frames', 'motion.still_run', 'cuts.frames',
  'audio.intelligible', 'captions.followed', 'edit.over_words', 'effects.missing', 'look.applied', 'package.valid', 'content.placeholders',
]);

/**
 * The only warnings that may fold: habits of how his videos are made, which mean the same thing every time. Anything
 * about this video's own words, picture or sound, and any new check, is shown.
 */
export const FOLDABLE = Object.freeze([
  'hook.formula', 'hook.length', 'hook.early_value', 'hook.opener_style', 'hook.rehook', 'hook.title_words', 'hook.first_frame',
  'content.cta', 'content.takeaway', 'content.language', 'series.length', 'demo.present',
  'title.keyword', 'writing.human', 'writing.rhythm', 'writing.spoken',
  'critic.static_stretch', 'critic.transitions', 'critic.first_word', 'critic.first_frame_motion', 'quality.numbers',
]);

/** The two numbers a still-picture finding names, in seconds (0 when it does not name one). */
const stillOf = (detail) => Object.fromEntries(Object.entries({ longest: /longest static stretch ([\d.]+) s/, first: /first new visual at ([\d.]+) s/ })
  .map(([key, re]) => [key, Number(re.exec(String(detail ?? ''))?.[1] ?? 0)]));
const NOTHING_STILL = Object.freeze({ longest: 0, first: 0 });
/** Every part of the finding is one of those two (the brackets list where): one in other words would be read as 0. */
const knownStill = (detail) => String(detail ?? '').replace(/\([^)]*\)/g, '').split(';').every((part) => /^\s*(longest static stretch|first new visual at) [\d.]+ s/.test(part));

/**
 * For the ids above that can be a habit today and a fault tomorrow: does this finding, this time, stay a habit?
 * (audio.loudness never folds: it warns only 2.5 LU or more from -14, five times what the finaliser leaves.)
 */
const STILL_A_HABIT = Object.freeze({
  // One row for many numbers: only when black frames and a frozen stretch were looked for and not found.
  'quality.numbers': (c) => Boolean(c.metrics) && c.metrics['video.black_frames'] === 'pass' && c.metrics['motion.still_run'] === 'pass',
  // No longer still, and no later first new picture, than in the videos he last approved.
  'critic.static_stretch': (c, usual) => {
    const now = stillOf(c.detail);
    return knownStill(c.detail) && now.longest <= usual.longest && now.first <= usual.first;
  },
  // Cross-fades are how the videos are made; an empty frame after a cut is a fault.
  'critic.transitions': (c) => !/empty frame/i.test(String(c.detail ?? '')),
});

/** The newest approval of each of the last five other videos he approved himself. */
function lastApproved(db, contentId) {
  const rows = db.all("SELECT content_id, render_id, acknowledged_json, created_at FROM approvals WHERE decision = 'approved' AND reviewer = 'owner' AND content_id != ? ORDER BY created_at DESC LIMIT 100", contentId);
  const videos = new Map();
  for (const r of rows) if (videos.size < USUAL_VIDEOS && !videos.has(r.content_id)) videos.set(r.content_id, r);
  return [...videos.values()];
}

/** Check ids he ticked on his last five other approved videos. */
export const usualWarnings = (db, contentId) => new Set(lastApproved(db, contentId).flatMap((r) => parseJson(r.acknowledged_json, [])));

/** The longest still picture and the latest first new picture, in seconds, that those videos were approved with. */
export function usualStill(db, contentId) {
  const found = lastApproved(db, contentId).map((a) => {
    const report = db.get('SELECT checks_json FROM qc_reports WHERE render_id = ? AND created_at <= ? ORDER BY created_at DESC LIMIT 1', a.render_id, a.created_at);
    return stillOf(parseJson(report?.checks_json, []).find((c) => c.id === 'critic.static_stretch' && c.status === 'warn')?.detail);
  });
  return { longest: Math.max(0, ...found.map((s) => s.longest)), first: Math.max(0, ...found.map((s) => s.first)) };
}

/** { care: [ids shown first], small: [ids folded into one line] }. Only warnings: a fail or his own tick is never sorted here. */
export function foldOf(checks, usual, still = NOTHING_STILL) {
  const warns = (checks ?? []).filter((c) => c.status === 'warn');
  const small = (c) => FOLDABLE.includes(c.id) && usual.has(c.id) && (STILL_A_HABIT[c.id]?.(c, still) ?? true);
  return {
    care: warns.filter((c) => CARE.includes(c.id)).map((c) => c.id),
    small: warns.filter(small).map((c) => c.id),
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
