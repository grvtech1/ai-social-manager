// What he has seen before, so the Check screen can stay quiet: the warnings most of his last approved videos had, and how long
// his last posted videos were. Nothing is taken out of a report here; the screen only folds some warnings into one line.
import { parseJson } from '../core/util.js';

export const USUAL_VIDEOS = 5;
const MOST = 3; // of those five: a warning he let through once or twice is no habit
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
 * The only warnings that may fold: habits of how his videos are made, which mean much the same every time. Anything
 * about this video's own words, picture or sound, and any new check, is shown.
 */
export const FOLDABLE = Object.freeze([
  'hook.formula', 'hook.length', 'hook.early_value', 'hook.opener_style', 'hook.rehook', 'hook.title_words', 'hook.first_frame',
  'content.cta', 'content.takeaway', 'content.language', 'series.length', 'demo.present',
  'title.keyword', 'writing.human', 'writing.rhythm', 'writing.spoken',
  'critic.static_stretch', 'critic.transitions', 'critic.first_word', 'critic.first_frame_motion', 'quality.numbers',
]);

/** The two numbers a still-picture finding names, in seconds (0 when it does not name one). */
const stillOf = ({ detail }) => Object.fromEntries(Object.entries({ longest: /longest static stretch ([\d.]+) s/, first: /first new visual at ([\d.]+) s/ })
  .map(([key, re]) => [key, Number(re.exec(String(detail ?? ''))?.[1] ?? 0)]));
/** Every part of the finding is one of those two (the brackets list where): one in other words would be read as 0. */
const knownStill = ({ detail }) => String(detail ?? '').replace(/\([^)]*\)/g, '').split(';').every((part) => /^\s*(longest static stretch|first new visual at) [\d.]+ s/.test(part));
/** The number `re` finds in this finding is not above the one in the earlier finding; without a number the answer is no. */
const noMore = (re) => (c, was) => Number(re.exec(String(c.detail ?? ''))?.[1] ?? NaN) <= Number(re.exec(String(was.detail ?? ''))?.[1] ?? NaN);
const missed = (metrics) => Object.keys(metrics ?? {}).filter((id) => metrics[id] === 'warn');

/**
 * For the ids above that can be a habit today and a fault tomorrow: is this finding (c) no worse than the one an earlier
 * video had (was)? (audio.loudness never folds: it warns only 2.5 LU or more from -14, five times what the finaliser leaves.)
 */
const NO_WORSE = Object.freeze({
  // One row for many numbers: each one that missed had missed then too, and black or frozen picture was looked for and not found.
  'quality.numbers': (c, was) => c.metrics?.['video.black_frames'] === 'pass' && c.metrics['motion.still_run'] === 'pass'
    && missed(c.metrics).every((id) => was.metrics?.[id] === 'warn'),
  'critic.static_stretch': (c, was) => knownStill(c) && stillOf(c).longest <= stillOf(was).longest && stillOf(c).first <= stillOf(was).first,
  // Cross-fades are how the videos are made; an empty frame after a cut is a fault.
  'critic.transitions': (c) => !/empty frame/i.test(String(c.detail ?? '')),
  'critic.first_word': noMore(/starts at ([\d.]+) ms/),
  'hook.length': noMore(/([\d.]+) s\b/),
});

/** The newest approval of each of the last five other videos he approved himself. */
function lastApproved(db, contentId) {
  const rows = db.all("SELECT content_id, render_id, acknowledged_json, created_at FROM approvals WHERE decision = 'approved' AND reviewer = 'owner' AND content_id != ? ORDER BY created_at DESC LIMIT 100", contentId);
  const videos = new Map();
  for (const r of rows) if (videos.size < USUAL_VIDEOS && !videos.has(r.content_id)) videos.set(r.content_id, r);
  return [...videos.values()];
}

/** For each of those videos the warnings he approved it with: Map(check id -> the finding of its report at that time). */
export function usualFindings(db, contentId) {
  return lastApproved(db, contentId).map((a) => {
    const report = db.get('SELECT checks_json FROM qc_reports WHERE render_id = ? AND created_at <= ? ORDER BY created_at DESC LIMIT 1', a.render_id, a.created_at);
    const found = parseJson(report?.checks_json, []).filter((c) => c.status === 'warn');
    return new Map(parseJson(a.acknowledged_json, []).map((id) => [id, found.find((c) => c.id === id) ?? {}]));
  });
}

/**
 * { care: [ids shown first], small: [ids folded into one line] }. A warning folds when at least three of the earlier videos
 * (usualFindings) had it too, no less bad than now. Only warnings: a fail or his own tick is never sorted here.
 */
export function foldOf(checks, before) {
  const warns = (checks ?? []).filter((c) => c.status === 'warn');
  const small = (c) => FOLDABLE.includes(c.id)
    && before.filter((had) => had.has(c.id) && (NO_WORSE[c.id]?.(c, had.get(c.id)) ?? true)).length >= MOST;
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
