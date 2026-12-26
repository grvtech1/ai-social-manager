// Is it still true? The pages behind videos posted in the last 120 days are read again, a few each day. Every page has its
// own day in a round of 14, so one that blocks or fails does not come first every day, and a day with the laptop off
// waits for the next round. Reading is all this does: findRevisits (revisit.js) suggests, he decides.
import { parseJson, sha256 } from '../core/util.js';

const DAY_MS = 86_400_000;
const POSTED_DAYS = 120;
const ROUND_DAYS = 14;
const PER_DAY = 15;

const numberOf = (text) => parseInt(sha256(text).slice(0, 8), 16);

/** The evidence ids to read today. */
export function postedSourcesDue(db, now = new Date()) {
  const rows = db.all(
    `SELECT DISTINCT v.package_json FROM posts p
     JOIN content_items c ON c.id = p.content_id
     JOIN content_versions v ON v.id = COALESCE(c.approved_version_id, c.current_version_id)
     WHERE p.state = 'published' AND p.published_at >= ?`,
    new Date(now.getTime() - POSTED_DAYS * DAY_MS).toISOString(),
  );
  const ids = [...new Set(rows.flatMap((r) => (parseJson(r.package_json, {}).sources ?? []).map((s) => s.evidenceId).filter(Boolean)))];
  const day = Math.floor(now.getTime() / DAY_MS);
  const round = Math.floor(day / ROUND_DAYS);
  // the order changes each round: with more pages than a day takes, the same ones are not left out every time
  return ids.filter((id) => numberOf(id) % ROUND_DAYS === day % ROUND_DAYS)
    .sort((a, b) => numberOf(`${round}:${a}`) - numberOf(`${round}:${b}`))
    .slice(0, PER_DAY);
}
