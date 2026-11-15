// A YouTube upload that repeats one already published (same title, or the same video file) in the last 30 days.
// 15 Nov audit: GPT-6-Cyber (10 Nov, twice in 4 h), "Step by step" (13 + 14 Nov), PHP2Shell and AI police went up
// twice; the repeats got 0-2 views. Returns { postId, url, publishedAt } of the earlier upload, or null.

const WINDOW_MS = 30 * 86_400_000;

const normalTitle = (title) => String(title ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export function youtubeDuplicate(db, { postId, title, sha256, now = Date.now() }) {
  const since = new Date(now - WINDOW_MS).toISOString();
  const rows = db.all(
    `SELECT p.id, p.remote_url, p.published_at, v.package_json,
            (SELECT r.video_sha256 FROM renders r WHERE r.version_id = p.version_id AND r.video_sha256 IS NOT NULL ORDER BY r.created_at DESC LIMIT 1) AS sha
       FROM posts p LEFT JOIN content_versions v ON v.id = p.version_id
      WHERE p.platform = 'youtube' AND p.state = 'published' AND p.id != ? AND p.published_at >= ?`,
    postId, since,
  );
  const wanted = normalTitle(title);
  for (const row of rows) {
    let earlierTitle = '';
    try { earlierTitle = JSON.parse(row.package_json || '{}')?.platforms?.youtube?.title ?? ''; } catch { /* unreadable package: title not compared */ }
    const sameTitle = wanted !== '' && normalTitle(earlierTitle) === wanted;
    const sameFile = Boolean(sha256) && row.sha === sha256;
    if (sameTitle || sameFile) return { postId: row.id, url: row.remote_url, publishedAt: row.published_at };
  }
  return null;
}
