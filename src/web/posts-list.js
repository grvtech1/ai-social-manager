// What GET /api/posts answers (W1.2): the posts, newest change first, each with its cover, its manual check and its tries. The tries are one
// query for the whole list, and a render's cover is looked up on disk once, however many posts it has. With covers: false the rows come
// without canApplyCover and chosenCover (only the old Publishing page has the Apply cover button), so no render and no file is read.
import { mediaUrl } from './http.js';
import { activeApproval } from '../content/store.js';
import { needsManualCheck, manualCheckState } from '../publishing/post-check.js';
import { postCover, postCoverInfo } from '../publishing/publisher.js';

const LIMIT = 200;

/** Map(post id -> its tries, first to last). */
function attemptsOf(db, postIds) {
  const of = new Map(postIds.map((id) => [id, []]));
  if (!postIds.length) return of;
  const rows = db.all(`SELECT post_id, attempt_no, started_at, finished_at, outcome, error FROM publish_attempts WHERE post_id IN (${postIds.map(() => '?').join(',')}) ORDER BY attempt_no`, ...postIds);
  for (const { post_id: id, ...attempt } of rows) of.get(id).push(attempt);
  return of;
}

/** postCover, asked once per approval (one approval is one render): a video on YouTube and Facebook has the same cover. */
function coverOnce(db) {
  const known = new Map();
  return (_db, post) => {
    if (!known.has(post.approval_id)) known.set(post.approval_id, postCover(db, post));
    return known.get(post.approval_id);
  };
}

export function listPosts(db, { dataDir, covers = true }) {
  const rows = db.all('SELECT p.*, c.title FROM posts p JOIN content_items c ON c.id = p.content_id ORDER BY p.updated_at DESC LIMIT ?', LIMIT);
  const attempts = attemptsOf(db, rows.map((r) => r.id));
  const coverOf = covers ? coverOnce(db) : () => null;
  return rows.map((row) => {
    const { upload_session_json: _s, ...p } = row;
    const { chosenCover, canApplyCover, ...cover } = postCoverInfo(db, row, coverOf);
    const shown = chosenCover ? { choice: chosenCover.choice, id: chosenCover.id, url: mediaUrl(dataDir, chosenCover.file) } : null;
    // The active approval matters only to a post that waits for his check.
    const approval = needsManualCheck(row) ? activeApproval(db, row.content_id) : null;
    // The session itself never leaves the server; only whether the post waits for his check.
    return { ...p, ...cover, ...(covers ? { canApplyCover, chosenCover: shown } : {}), ...manualCheckState(db, row, approval), attemptsLog: attempts.get(p.id) };
  });
}
