// Is it still true? The pages behind videos posted in the last 120 days are read again, a few each day. Every page has its
// own day in a round of 14, so one that blocks or fails does not come first every day, and a day with the laptop off
// waits for the next round. Reading is all this does: findRevisits (revisit.js) suggests, he decides.
import { parseJson, sha256 } from '../core/util.js';

const DAY_MS = 86_400_000;
const POSTED_DAYS = 120;
const ROUND_DAYS = 14;
const PER_DAY = 15;

const numberOf = (text) => parseInt(sha256(text).slice(0, 8), 16);

/**
 * Pages that something still waiting to go out cites. Publishing reads them itself just before it sends; a read days
 * earlier that met a short outage would leave a flag that holds that post although the page is fine by then.
 */
function stillToGoOut(db) {
  const videos = db.all(
    `SELECT v.package_json FROM content_items c
     JOIN content_versions v ON v.id = COALESCE(c.approved_version_id, c.current_version_id)
     WHERE c.state IN ('approved', 'scheduled', 'uploading')
        OR EXISTS (SELECT 1 FROM posts p WHERE p.content_id = c.id AND p.state IN ('pending', 'scheduled', 'missed'))`,
  );
  const pictures = db.all("SELECT evidence_ids_json FROM image_posts WHERE state IN ('approved', 'publishing')");
  return new Set([...videos.flatMap((r) => citedBy(r.package_json)), ...pictures.flatMap((r) => parseJson(r.evidence_ids_json, []))]);
}

const citedBy = (packageJson) => (parseJson(packageJson, {}).sources ?? []).map((s) => s.evidenceId).filter(Boolean);

/** The evidence ids to read today. */
export function postedSourcesDue(db, now = new Date()) {
  const rows = db.all(
    `SELECT DISTINCT v.package_json FROM posts p
     JOIN content_items c ON c.id = p.content_id
     JOIN content_versions v ON v.id = COALESCE(c.approved_version_id, c.current_version_id)
     WHERE p.state = 'published' AND p.published_at >= ?`,
    new Date(now.getTime() - POSTED_DAYS * DAY_MS).toISOString(),
  );
  const waiting = stillToGoOut(db);
  const ids = [...new Set(rows.flatMap((r) => citedBy(r.package_json)))].filter((id) => !waiting.has(id));
  const day = Math.floor(now.getTime() / DAY_MS);
  const round = Math.floor(day / ROUND_DAYS);
  // the order changes each round: with more pages than a day takes, the same ones are not left out every time
  return ids.filter((id) => numberOf(id) % ROUND_DAYS === day % ROUND_DAYS)
    .sort((a, b) => numberOf(`${round}:${a}`) - numberOf(`${round}:${b}`))
    .slice(0, PER_DAY);
}
