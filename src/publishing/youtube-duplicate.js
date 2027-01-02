// A YouTube upload that repeats one already published (same title, or the same video file) in the last 30 days.
// 15 Nov audit: GPT-6-Cyber (10 Nov, twice in 4 h), "Step by step" (13 + 14 Nov), PHP2Shell and AI police went up
// twice; the repeats got 0-2 views. 2 Jan: a repaired film was stopped as well, with no way on. He may now let one post repeat the
// uploads that are there ("Send it as a new video": their ids are kept in the post's options_json.repeatOf); a later upload stops it again.
import { localDate, parseJson } from '../core/util.js';

const WINDOW_MS = 30 * 86_400_000;

// A title cut in the middle of an emoji comes out of SQLite with other halves than out of JSON: what is left of it is dropped.
const normalTitle = (title) => String(title ?? '').toWellFormed().replace(/\uFFFD+/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Every earlier upload this one would repeat, newest first: [{ postId, url, publishedAt, same: 'title' | 'file' }]. */
export function youtubeRepeats(db, { postId = '', title, sha256, now = Date.now() }) {
  const since = new Date(now - WINDOW_MS).toISOString();
  const rows = db.all(
    `SELECT p.id, p.remote_url, p.published_at,
            CASE WHEN json_valid(v.package_json) THEN json_extract(v.package_json, '$.platforms.youtube.title') END AS title,
            (SELECT r.video_sha256 FROM renders r WHERE r.version_id = p.version_id AND r.video_sha256 IS NOT NULL ORDER BY r.created_at DESC LIMIT 1) AS sha
       FROM posts p LEFT JOIN content_versions v ON v.id = p.version_id
      WHERE p.platform = 'youtube' AND p.state = 'published' AND p.id != ? AND p.published_at >= ?
      ORDER BY p.published_at DESC`,
    postId, since,
  );
  const wanted = normalTitle(title);
  const sameAs = (row) => (sha256 && row.sha === sha256 ? 'file' : wanted !== '' && normalTitle(row.title) === wanted ? 'title' : '');
  return rows.map((row) => ({ postId: row.id, url: row.remote_url, publishedAt: row.published_at, same: sameAs(row) })).filter((r) => r.same);
}

/** The newest of them, without the ones he let pass (`allowed`), or null. */
export const youtubeDuplicate = (db, { allowed = [], ...video }) => youtubeRepeats(db, video).find((r) => !allowed.includes(r.postId)) ?? null;

/** What his yes covers: of these repeats the one he was told of (isIt) and every older one; none when he was told of none of them. */
export function repeatsTold(repeats, isIt) {
  const n = repeats.findIndex(isIt);
  return n < 0 ? [] : repeats.slice(n).map((r) => r.postId);
}

/** The uploads he let this post repeat. A post he cancelled asks again. */
export function repeatsAllowed(post) {
  if (post?.state === 'cancelled') return [];
  const ids = parseJson(post?.options_json, {})?.repeatOf;
  return Array.isArray(ids) ? ids : [];
}

const SAID = Object.freeze({ title: 'A video with this YouTube title is already on YouTube', file: 'This video file is already on YouTube' });
/** The refusal in words. The Post screen reads the address and the day out of it (public/v5/features/post/fail.model.js). */
export const repeatLine = (dup, timeZone) => `${SAID[dup.same]} (${dup.url ?? 'published'} on ${localDate(new Date(dup.publishedAt), timeZone)})`;
/** Does this refusal name that upload? */
export const namesRepeat = (line, { url }) => String(line ?? '').includes(`(${url ?? 'published'} on `);

// A YouTube post in one of these can still be sent from the Post screen; in any other state it waits for its time, or is on its way or there.
const NOT_SENT = new Set(['failed', 'missed', 'cancelled', 'held_for_review']);

/**
 * What the Post screen says before he plans it: { same, at } of the newest upload this video would repeat and he has not let pass yet, or null.
 * detail = contentDetail().
 */
export function repeatToSay(db, { item, version, render, posts }) {
  const mine = posts.filter((p) => p.platform === 'youtube');
  if (!version || !item.targetPlatforms.includes('youtube') || mine.some((p) => !NOT_SENT.has(p.state))) return null;
  const allowed = mine.filter((p) => p.version_id === version.id).flatMap(repeatsAllowed);
  const dup = youtubeDuplicate(db, { title: version.package?.platforms?.youtube?.title, sha256: render?.video_sha256, allowed });
  return dup ? { same: dup.same, at: dup.publishedAt } : null;
}
