// W0.4 F2: why a post missed its slot, in words. Until 13 Dec every miss said "computer asleep, off or offline", also on 12 Nov
// when the app was awake and a 44 min script job held the only worker. The cause is read from what the database recorded:
// a retry's own error, a sleep gap the scheduler logged, a job that was running when the publish fell due, a revoked approval.
import { parseJson } from '../core/util.js';

/** The old words, kept when nothing on record explains the miss. */
const UNKNOWN = '(computer asleep, off or offline)';
const BUSY_MIN_WAIT_MS = 60_000; // a wait shorter than this is not "a job in the way"

/** Plain-English reason per code, for the catch-up offer: "Missed at 4:45 PM because ...". */
export const MISS_BECAUSE = Object.freeze({
  asleep: 'the laptop was asleep or off',
  lane_busy: 'the app was busy sending another video',
  worker_busy: 'the app was busy with another job', // rows written before the publish lane (a long job of another kind held the one worker)
  approval_revoked: 'its approval was revoked',
  retry: 'a retry after an earlier failure came too late',
  other: 'the app was off or offline',
});

/** The code behind a stored miss message (older rows have no code): its words say which reason it was. */
export function missCodeFromText(text) {
  const said = String(text ?? '');
  if (/while trying again after/.test(said)) return 'retry';
  if (/computer asleep or off\)/.test(said)) return 'asleep';
  if (/busy sending another video/.test(said)) return 'lane_busy';
  if (/waited \d+ min behind/.test(said)) return 'worker_busy';
  if (/its approval was revoked/.test(said)) return 'approval_revoked';
  return 'other';
}

function sleptDuring(db, startMs, endMs) {
  const rows = db.all("SELECT details_json FROM audit_log WHERE action = 'sleep_gap' AND at >= ? ORDER BY id DESC LIMIT 50", new Date(startMs).toISOString());
  return rows.some((r) => {
    const gap = parseJson(r.details_json, {});
    return Date.parse(gap.from) < endMs && Date.parse(gap.to) > startMs;
  });
}

/** Another publish job that was running when this one fell due. Since the publish lane (F1) only a publish can hold a publish. */
function blockingJob(db, jobId, dueMs) {
  const due = new Date(dueMs).toISOString();
  return db.get(
    `SELECT type FROM jobs WHERE id != ? AND type LIKE 'publish.%' AND started_at IS NOT NULL AND started_at < ?
       AND ((finished_at IS NOT NULL AND finished_at >= ?) OR (finished_at IS NULL AND status = 'running')) ORDER BY started_at ASC LIMIT 1`,
    jobId ?? '', due, due,
  );
}

/**
 * { code, text } for a post whose publish started `at` (ms) past its slot. `text` goes after "Missed its slot by N min ".
 * Order: a retry's own cause, a sleep, another publish in the way, a revoked approval, else the old words.
 */
export function missReason(db, { job = null, post, at = Date.now() }) {
  const earlier = job?.payload?.retryOfJobId && post.last_error ? String(post.last_error).replace(/ \(retrying\)$/, '') : null;
  if (earlier) return { code: 'retry', text: `while trying again after: ${earlier.slice(0, 240)}` };
  const dueMs = Date.parse(job?.run_after ?? post.scheduled_at);
  if (sleptDuring(db, dueMs, at)) return { code: 'asleep', text: '(computer asleep or off)' };
  const waitedMs = at - dueMs;
  const blocker = job && waitedMs >= BUSY_MIN_WAIT_MS ? blockingJob(db, job.id, dueMs) : null;
  if (blocker) return { code: 'lane_busy', text: `(the app was busy sending another video: waited ${Math.round(waitedMs / 60_000)} min)` };
  const approval = db.get('SELECT revoked_at, revoked_reason FROM approvals WHERE id = ?', post.approval_id);
  if (approval?.revoked_at && approval.revoked_at <= new Date(at).toISOString()) {
    return { code: 'approval_revoked', text: `(its approval was revoked${approval.revoked_reason ? `: ${approval.revoked_reason}` : ''})` };
  }
  return { code: 'other', text: UNKNOWN };
}
