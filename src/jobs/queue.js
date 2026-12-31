// Durable job queue on SQLite. Jobs survive restarts; a crashed job's lease expires and it is
// either re-queued (idempotent work) or handed to reconciliation (publishing).
import { newId, nowIso, parseJson } from '../core/util.js';
import { notFound, conflict, isDiskFull, diskFull } from '../core/errors.js';
import { redactString } from '../core/logger.js';
import { noteScriptFailure } from '../content/script-failure.js';

/** Job types whose side effects are external and must never be blindly retried after a crash. */
// M6: riso.voice.dispatch is non-idempotent (starts a GPU run on Kaggle — never auto-retry).
// Phase 3B: riso.render / riso.gate are never auto-retried (low disk or cancel must not loop).
export const NON_IDEMPOTENT = new Set(['publish.post', 'community.send_reply', 'imagepost.publish', 'imagepost.publish_facebook','veo.submit', 'riso.file', 'riso.voice.dispatch', 'riso.render', 'riso.gate']);

/** Job types that are asked for again, never re-run from the job list (a retry would skip the checks made when asking): { type: plain message }. */
export const ASK_AGAIN_ONLY = Object.freeze({
  'content.edit_propose': 'Press Ask for suggestions again',
  'riso.file': 'Run the check again from the Series page',
  'riso.voice.dispatch': 'Start the voice run again from the episode page',
  // A retry from the job list would skip the route's checks (accepted pick, one job per episode, laptop only).
  'riso.timeline': 'Build the timing again from the episode page',
  'riso.stills': 'Make the stills again from the episode page',
  'riso.from_content': 'Press Riso reel again on the video page',
  'riso.pick': 'Pick the takes again from the episode page',
  'riso.render': 'Start the render again from the episode page',
  'riso.gate': 'Render again from the episode page: the quality check runs after it',
  // A retry from the job list would skip the remake checks (one job per shot, shots waiting, remakes per version).
  'shot.render': 'Press Make it again on the shot in Make',
});

/** A hearing of his takes that names none of them (an older app): it would listen to whatever is there now. */
export const HEAR_AGAIN = 'Open Your takes and press "Find my words" or "Write the words again" there: it says which files are listened to and who reads the words now';
/**
 * Why this job is asked for again and not re-run from the job list, in plain words; null when it may be. A press of his is about what the page showed
 * then, and another one may wait by now (hear-press.js); a hearing that the app queued by itself, with its takes named, is tried again.
 */
export function askAgainOf({ type, payload }) {
  if (Object.hasOwn(ASK_AGAIN_ONLY, type)) return ASK_AGAIN_ONLY[type];
  return type === 'takes.transcribe' && (payload.press || !(payload.auto || payload.chain) || !Array.isArray(payload.only)) ? HEAR_AGAIN : null;
}

const BACKOFF_BASE_MS = 30_000;
const BACKOFF_CAP_MS = 60 * 60_000;
// A reconciliation asks the platform what happened to an upload; while the network is down it keeps asking for about
// an hour (30 s, 1, 2, 4, 8, 16, 32 min) instead of giving up after two minutes and leaving the post waiting.
export const RECONCILE_MAX_ATTEMPTS = 8;

export function backoffMs(attempt, random = Math.random) {
  const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp * (0.8 + random() * 0.4));
}

/**
 * Add a job. With an idempotency key, an existing job with the same key is returned instead of
 * creating a duplicate — including finished ones, so "once per day" keys stay once per day.
 * Pass allowRepeat for work that may legitimately run again after it finished.
 */
export function enqueue(db, { type, payload = {}, runAfter = null, maxAttempts = 3, priority = 0, idempotencyKey = null, allowRepeat = false }) {
  return db.tx(() => {
    if (idempotencyKey) {
      const existing = db.get('SELECT * FROM jobs WHERE idempotency_key = ?', idempotencyKey);
      if (existing && (['queued', 'running', 'paused'].includes(existing.status) || !allowRepeat)) return decode(existing);
      if (existing) db.run('UPDATE jobs SET idempotency_key = NULL WHERE id = ?', existing.id);
    }
    const now = nowIso();
    const id = newId('job');
    db.run(
      `INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, idempotency_key, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, 0, ?, ?, ?, ?, ?)`,
      id, type, JSON.stringify(payload), priority, maxAttempts, runAfter ?? now, idempotencyKey, now, now
    );
    addEvent(db, id, 'info', `queued ${type}`);
    return getJob(db, id);
  });
}

/** `types`: take only these job types (a reserved lane). `excludeTypes`: never take these (the other workers). Both optional. */
export function claimNext(db, workerId, leaseMs, now = new Date(), { types = null, excludeTypes = null } = {}) {
  const only = types?.length ? ` AND type IN (${types.map(() => '?').join(', ')})` : '';
  const not = excludeTypes?.length ? ` AND type NOT IN (${excludeTypes.map(() => '?').join(', ')})` : '';
  const due = `status = 'queued' AND run_after <= ?${only}${not}`;
  const params = [now.toISOString(), ...(types ?? []), ...(excludeTypes ?? [])];
  // A plain read first: an idle poll takes no write lock, so it never waits (with the whole app) for another program that holds it.
  // Only a hint: the SELECT inside the transaction below is the claim.
  if (!db.get(`SELECT 1 AS due FROM jobs WHERE ${due} LIMIT 1`, ...params)) return null;
  return db.tx(() => {
    const row = db.get(
      `SELECT * FROM jobs WHERE ${due} ORDER BY priority DESC, run_after ASC, created_at ASC, rowid ASC LIMIT 1`, // rowid = order queued (the id has a random tail: two jobs queued in one millisecond must not swap); the same tie-break as the queue shown on the Make screen (shot-rows.js)
      ...params
    );
    if (!row) return null;
    const lease = new Date(now.getTime() + leaseMs).toISOString();
    // A reply send starts every run without the record of an earlier one: a "not delivered" left by a pause must not outlive a run that dies mid-send.
    db.run(
      `UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_owner = ?, lease_expires_at = ?, started_at = ?, updated_at = ?,
         result_json = CASE WHEN type = 'community.send_reply' THEN NULL ELSE result_json END WHERE id = ? AND status = 'queued'`,
      workerId, lease, now.toISOString(), now.toISOString(), row.id
    );
    addEvent(db, row.id, 'info', `started (attempt ${row.attempts + 1}/${row.max_attempts})`);
    return getJob(db, row.id);
  });
}

export function heartbeat(db, jobId, leaseMs) {
  db.run("UPDATE jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'running'", new Date(Date.now() + leaseMs).toISOString(), nowIso(), jobId);
}

export function complete(db, jobId, result = null) {
  const now = nowIso();
  db.run(
    "UPDATE jobs SET status = 'succeeded', result_json = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ?, last_error = NULL WHERE id = ?",
    result ? JSON.stringify(result) : null, now, now, jobId
  );
  addEvent(db, jobId, 'info', 'succeeded');
}

/** A script job gave up: its video says why. */
const noteFailed = (db, job, why) => {
  const { contentId, again } = parseJson(job.payload_json, {});
  noteScriptFailure(db, contentId, why, { again: Boolean(again) });
};

/**
 * Record a failure. Retryable errors go back to the queue with exponential backoff until
 * max_attempts; everything else stops in 'failed' with the error shown in the UI.
 */
export function fail(db, jobId, error, { retryable = false, paused = false } = {}) {
  return db.tx(() => {
    const job = db.get('SELECT * FROM jobs WHERE id = ?', jobId);
    if (!job) return null;
    // The saved text is served to the browser (the jobs routes): no key, token or secret may be in it. Only the text is changed;
    // whether to retry comes from error.retryable and the job's own rules, never from the words.
    const said = isDiskFull(error) ? diskFull() : error; // a full disk in plain words; retries still follow `error`
    const message = redactString(String(said?.message ?? said)).slice(0, 2000);
    const hint = said?.hint ? ` — ${redactString(String(said.hint))}` : '';
    const now = new Date();
    if (paused) {
      db.run("UPDATE jobs SET status = 'paused', last_error = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?", message + hint, now.toISOString(), jobId);
      addEvent(db, jobId, 'warn', `paused: ${message}${hint}`);
      return getJob(db, jobId);
    }
    // A timeout/network error does not prove that an external side effect failed. These
    // jobs must use their platform-specific reconciliation path, even if attempts remain.
    // publish.post creates classified follow-up retries atomically in its handler. Image
    // publishing remains one attempt per Publish press, with saved progress for manual resume.
    if (retryable && !NON_IDEMPOTENT.has(job.type) && job.attempts < job.max_attempts) {
      // Never earlier than the provider asked (Retry-After on a rate limit).
      const waitMs = Math.max(backoffMs(job.attempts), (Number(error?.details?.retryAfterSec) || 0) * 1000);
      const runAfter = new Date(now.getTime() + waitMs).toISOString();
      db.run(
        "UPDATE jobs SET status = 'queued', run_after = ?, last_error = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?",
        runAfter, message + hint, now.toISOString(), jobId
      );
      addEvent(db, jobId, 'warn', `retry scheduled at ${runAfter}: ${message}`);
    } else {
      db.run(
        "UPDATE jobs SET status = 'failed', last_error = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ?",
        message + hint, now.toISOString(), now.toISOString(), jobId
      );
      addEvent(db, jobId, 'error', `failed: ${message}${hint}`);
      if (job.type === 'content.script') noteFailed(db, job, message);
    }
    return getJob(db, jobId);
  });
}

/**
 * Called at start-up and periodically. A 'running' job whose lease expired was interrupted
 * (crash, sleep, kill). Idempotent jobs are re-queued; non-idempotent ones are failed and
 * returned so the caller can start remote-state reconciliation instead of a blind retry.
 * `exclude`: the jobs this app's worker is running right now (after the PC slept, their lease
 * looks expired until the next heartbeat; they are alive). A job interrupted more often than
 * its attempts allow plus one is failed, not re-queued: a job that ends the app would
 * otherwise run again on every start.
 */
export function recoverExpiredLeases(db, now = new Date(), { exclude = [] } = {}) {
  const live = new Set(exclude);
  const stale = db.all("SELECT * FROM jobs WHERE status = 'running' AND lease_expires_at < ?", now.toISOString()).filter((j) => !live.has(j.id));
  const needsReconciliation = [];
  let stopped = 0;
  let handedOff = 0;
  for (const job of stale) {
    const handoff = savedPublishRetry(db, job);
    if (handoff) {
      // The handler committed its known-safe retry, then the worker died before complete().
      // Its follow-up may already be running: never create a second reconciliation path.
      db.run("UPDATE jobs SET status = 'succeeded', last_error = NULL, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ?",
        now.toISOString(), now.toISOString(), job.id);
      addEvent(db, job.id, 'info', `interrupted after classified retry handoff — follow-up ${handoff.id} owns the remaining work`);
      handedOff++;
      continue;
    }
    if (!NON_IDEMPOTENT.has(job.type) && job.attempts > Math.max(1, job.max_attempts)) {
      db.run(
        "UPDATE jobs SET status = 'failed', last_error = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ?",
        `Interrupted ${job.attempts} times (the app stopped while it ran); not started again: start it from the job when ready`, now.toISOString(), now.toISOString(), job.id
      );
      addEvent(db, job.id, 'warn', `interrupted again after ${job.attempts} attempts — stopped, not re-queued`);
      if (job.type === 'content.script') noteFailed(db, job, 'Interrupted');
      stopped += 1;
      continue;
    }
    if (NON_IDEMPOTENT.has(job.type)) {
      db.run(
        "UPDATE jobs SET status = 'failed', last_error = 'Interrupted mid-run; remote state must be reconciled before any retry', lease_owner = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ?",
        now.toISOString(), now.toISOString(), job.id
      );
      addEvent(db, job.id, 'warn', 'interrupted (lease expired) — sent to reconciliation, not retried');
      if (job.type === 'imagepost.publish_facebook') {
        const payload = parseJson(job.payload_json, {});
        db.run('UPDATE image_posts SET last_error = ?, updated_at = ? WHERE id = ?', 'Facebook publishing was interrupted; inspect the remote post before resuming. Jobs will not replay it automatically.', now.toISOString(), payload.postId ?? null);
      }
      needsReconciliation.push(decode(job));
    } else {
      db.run("UPDATE jobs SET status = 'queued', run_after = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?", now.toISOString(), now.toISOString(), job.id);
      addEvent(db, job.id, 'warn', 'interrupted (lease expired) — re-queued');
    }
  }
  return { requeued: stale.length - needsReconciliation.length - stopped - handedOff, stopped, needsReconciliation };
}

/** A marker, linked follow-up and finished retry attempt are written by the publisher in one transaction. */
function savedPublishRetry(db, job) {
  if (job.type !== 'publish.post') return null;
  const payload = parseJson(job.payload_json, {});
  const marker = parseJson(job.result_json, {})?.publishRetryHandoff;
  if (marker?.version !== 1 || !payload.postId || marker.postId !== payload.postId || !Number.isSafeInteger(marker.attemptNo) || marker.attemptNo < 1 || !marker.nextJobId) return null;
  const next = db.get("SELECT * FROM jobs WHERE id = ? AND type = 'publish.post' AND idempotency_key = ?", marker.nextJobId, `publish:${payload.postId}:retry:${marker.attemptNo}`);
  if (!next || next.id === job.id) return null;
  const follow = parseJson(next.payload_json, {});
  if (follow.retryOfJobId !== job.id || follow.postId !== payload.postId) return null;
  const attempt = db.get('SELECT outcome, finished_at FROM publish_attempts WHERE post_id = ? AND attempt_no = ?', payload.postId, marker.attemptNo);
  return attempt?.outcome === 'retry' && attempt.finished_at ? next : null;
}

/**
 * Jobs that only start, follow or tidy up a run on Kaggle, by the start of their type, with where that run is really stopped. Cancelling the job
 * would leave the run going (its GPU minutes count), and the scheduler puts a new job in its place: the job list never answers "cancelled" for them.
 */
const FOLLOWS_A_RUN = Object.freeze({
  'aiclips.': 'This job only follows AI clips that Kaggle is making, so cancelling it would not stop them. Stop the run itself: Studio, More tools, AI clips, Cancel.',
  'cloud.': 'This job belongs to a cloud render on Kaggle, and a cloud render cannot be stopped from the app. It ends by itself. As long as its files are not sent, turning cloud renders off in Setup brings it back to this laptop.',
  'riso.voice.': 'This job only follows a Riso voice run on Kaggle, so cancelling it would not stop the run. Stop the run itself on its Riso page.',
});

export function cancelJob(db, jobId) {
  const job = db.get('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) throw notFound('Job');
  const follows = Object.keys(FOLLOWS_A_RUN).find((start) => job.type.startsWith(start));
  if (follows) throw conflict(FOLLOWS_A_RUN[follows]);
  if(job.type.startsWith('veo.'))throw conflict('Stop Veo work from the video’s Veo controls so the remote operation and cost reservation stay accounted for');
  if (job.type.startsWith('voice.')) {   // cancelling the job alone would leave the run's Kaggle files uncleaned
    throw conflict('A voice run is stopped from Studio → Poori AI video → Stop, so its Kaggle files get cleaned up');
  }
  if (!['queued', 'paused', 'failed'].includes(job.status)) throw conflict(`A ${job.status} job cannot be cancelled`);
  db.run("UPDATE jobs SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ?", nowIso(), nowIso(), jobId);
  addEvent(db, jobId, 'info', 'cancelled by user');
  return getJob(db, jobId);
}

export function retryJob(db, jobId) {
  const job = db.get('SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) throw notFound('Job');
  if (!['failed', 'paused', 'cancelled'].includes(job.status)) throw conflict(`A ${job.status} job cannot be retried`);
  // A job's own "ask again" message comes first: the publishing message is wrong for local riso jobs.
  const again = askAgainOf(decode(job));
  if (again) throw conflict(again);
  if (NON_IDEMPOTENT.has(job.type)) {
    throw conflict('Publishing jobs are retried from the post (Publishing → Retry) so remote state is checked first');
  }
  db.run(
    "UPDATE jobs SET status = 'queued', run_after = ?, max_attempts = MAX(max_attempts, attempts + 1), finished_at = NULL, updated_at = ? WHERE id = ?",
    nowIso(), nowIso(), jobId
  );
  addEvent(db, jobId, 'info', 'manual retry');
  return getJob(db, jobId);
}

/** Resume jobs paused by a budget/pause gate (e.g. after the user raises a limit). */
export function resumePaused(db, types = null) {
  const rows = db.all("SELECT id, type FROM jobs WHERE status = 'paused'");
  let n = 0;
  for (const r of rows) {
    if (types && !types.includes(r.type)) continue;
    db.run("UPDATE jobs SET status = 'queued', run_after = ?, updated_at = ? WHERE id = ?", nowIso(), nowIso(), r.id);
    addEvent(db, r.id, 'info', 'resumed');
    n += 1;
  }
  return n;
}

/**
 * What a pause or the emergency stop parked goes on once it is lifted. The pages call this on the press: the scheduler
 * alone sees only a change that lasts from one tick to the next. `what` limits it to one kind of pause.
 */
export function resumeAllowed(db, ops, what = ['publishing', 'paidGeneration']) {
  if (what.includes('publishing') && !ops.emergencyStop && !ops.paused.publishing) resumePaused(db, ['publish.post', 'community.send_reply']);
  if (what.includes('paidGeneration') && !ops.paused.paidGeneration) resumePaused(db, ['content.script', 'content.render', 'content.qc', 'imagepost.make']);
}

export function addEvent(db, jobId, level, message, data = null) {
  db.run('INSERT INTO job_events (job_id, at, level, message, data_json) VALUES (?, ?, ?, ?, ?)', jobId, nowIso(), level, String(message).slice(0, 2000), data ? JSON.stringify(data) : null);
}

function decode(row) {
  return row ? { ...row, payload: parseJson(row.payload_json, {}), result: parseJson(row.result_json, null) } : null;
}

export function getJob(db, id) {
  return decode(db.get('SELECT * FROM jobs WHERE id = ?', id));
}

export function listJobs(db, { status = null, limit = 100 } = {}) {
  const rows = status
    ? db.all('SELECT * FROM jobs WHERE status = ? ORDER BY created_at DESC LIMIT ?', status, limit)
    : db.all('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?', limit);
  return rows.map(decode);
}

export function jobEvents(db, jobId) {
  return db.all('SELECT at, level, message, data_json FROM job_events WHERE job_id = ? ORDER BY id', jobId).map((e) => ({ ...e, data: parseJson(e.data_json) }));
}
