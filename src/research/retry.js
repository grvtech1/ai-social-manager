// The tries that wait after a research run which read no source (jobs/handlers.js deferResearch): research.run jobs that carry a
// networkWaits count. One try waits at a time, and it gives way as soon as another run takes its place.
import { nowIso } from '../core/util.js';

const COUNT = "COALESCE(json_extract(payload_json, '$.networkWaits'), 0)";
const WAITING = `type = 'research.run' AND status = 'queued' AND ${COUNT} > 0`;

/** When the waiting try runs, or null. */
export const nextTryAt = (db) => db.get(`SELECT run_after FROM jobs WHERE ${WAITING} ORDER BY run_after LIMIT 1`)?.run_after ?? null;

export function dropWaitingTries(db) {
  db.run(`UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE ${WAITING}`, nowIso());
}

/** Why a try that is due now should not read the sources, or null. `day`: the local day its tries began. */
export function replacedTry(db, { day, today }) {
  if (day && day !== today) return 'a new day has its own research run';
  const fresh = db.get(`SELECT 1 AS found FROM jobs WHERE type = 'research.run' AND status IN ('queued', 'running') AND ${COUNT} = 0 LIMIT 1`);
  return fresh ? 'another research run is waiting' : null;
}
