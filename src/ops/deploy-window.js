// A deploy stops the app. It must not land while a post is going out or is about to (6 Dec: he moved Ep.13 to
// 10:05 and its 3 posts went out while a release waited to deploy). scripts/deploy.ps1 asks this before stopping.

export const DEPLOY_WINDOW_MINUTES = 60;
const GOING_OUT = ['uploading', 'publishing'];

/**
 * Plain-English reasons not to deploy now (empty = safe). `db.all(sql, ...params)` returns rows: the app db or a
 * read-only node:sqlite wrapper.
 */
export function deployBlockers(db, { now = new Date(), windowMinutes = DEPLOY_WINDOW_MINUTES } = {}) {
  const until = new Date(now.getTime() + windowMinutes * 60_000).toISOString();
  const blockers = [];
  for (const p of db.all(`SELECT platform, state, scheduled_at FROM posts WHERE state IN (${GOING_OUT.map(() => '?').join(', ')})`, ...GOING_OUT)) {
    blockers.push(`${p.platform} post is ${p.state} right now`);
  }
  for (const p of db.all("SELECT platform, scheduled_at FROM posts WHERE state = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at", until)) {
    const minutes = Math.round((Date.parse(p.scheduled_at) - now.getTime()) / 60_000);
    blockers.push(minutes <= 0 ? `${p.platform} post is overdue (scheduled ${p.scheduled_at})` : `${p.platform} post goes out in ${minutes} min (${p.scheduled_at})`);
  }
  for (const j of db.all("SELECT type FROM jobs WHERE status = 'running' AND type LIKE 'publish.%'")) {
    blockers.push(`${j.type} job is running`);
  }
  return blockers;
}
