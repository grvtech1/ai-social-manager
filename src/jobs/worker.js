// Single background worker (one job at a time — sized for an 8 GB laptop).
import os from 'node:os';
import { claimNext, complete, fail, heartbeat, addEvent, enqueue, RECONCILE_MAX_ATTEMPTS } from './queue.js';
import { getOps } from '../core/settings.js';
import { AppError, BudgetExceededError, isDiskFull } from '../core/errors.js';
import { sleep } from '../core/util.js';
import { withJobContext } from '../core/job-context.js';
import { nowIso } from '../core/util.js';
import { canTransition, transition } from '../content/states.js';

const LEASE_MS = 5 * 60_000;
const IDLE_POLL_MS = 2000;
const MIN = 60_000;
// The longest a job may run before cancellation is requested (its lease is renewed, so without
// a limit a job that hangs would hold the worker for ever). A laptop render of a long studio
// video takes ~30 min; the limits leave room for a slow PC.
// A backup's first copy into the backup folder's vault stores every recording once (vault.js).
// reels.render: a HyperFrames render of a 90 s–3 min reel typically takes 15–30 min on this laptop;
// 90 min leaves room for a long composition and includes the finalize + cover + file steps.
// takes.transcribe: hearing on the laptop takes up to five times the sound (asr-faster-whisper.js), and a video has several takes;
// each take has its own limit, so one that hangs never holds the job this long.
const MAX_RUN_MS = Object.freeze({ 'content.render': 150 * MIN, 'cloud.dispatch': 45 * MIN, 'cloud.poll': 20 * MIN, 'aiclips.dispatch': 10 * MIN, 'aiclips.poll': 20 * MIN, 'ops.backup': 60 * MIN, 'takes.transcribe': 240 * MIN, 'reels.render': 90 * MIN, 'engine.reels': 90 * MIN /* R3-PORT: the engine's own limits are 70 min (full) and 30 min (preview), see jobs/engine-reels.js */, 'riso.file': 10 * MIN, 'riso.timeline': 20 * MIN, 'riso.stills': 10 * MIN, 'riso.pick': 10 * MIN,
  // Phase 6: Kaggle voice for riso series (dispatch 45 min, poll 20 min, collect 20 min).
  'riso.voice.dispatch': 45 * MIN, 'riso.voice.poll': 20 * MIN, 'riso.voice.collect': 20 * MIN,
  // Phase 3B: riso render (90 min) and gate (10 min).
  'riso.render': 90 * MIN, 'riso.gate': 10 * MIN,
  // A video's script made into a Riso reel folder + stills (free AI, engine scripts, one Chrome).
  'riso.from_content': 20 * MIN,
  // P1D D3: one shot of the Make screen (a page capture today; 3D, Paper and AI clips come later).
  'shot.render': 40 * MIN,
  // A Reel may wait for its temporary link's name (10 min, src/publishing/quick-tunnel.js) before Instagram processes it.
  'publish.post': 60 * MIN,
  // Phase 7: riso cleanup (10 min).
  'riso.cleanup': 10 * MIN });
const DEFAULT_MAX_RUN_MS = 45 * MIN;
export const maxRunFor = (type) => MAX_RUN_MS[type] ?? DEFAULT_MAX_RUN_MS;
// The idle loop moves every few seconds: this long without a move means it has stopped.
const LOOP_STALL_MS = 3 * MIN;
// A laptop that sleeps: an idle wait of a few seconds that comes back more than a minute late spanned a sleep. Right after a wake,
// USB drives (the reel tools on D:) and the network need some seconds. On 15 Nov a job started 2 s into a 9-second wake, touched D:
// before it was back (disk errors, NTFS journal failures) and froze until the next wake 7 h later. So after a wake the next job waits.
const WAKE_GAP_MS = MIN;
export const WAKE_GRACE_MS = 45_000;
const WAKE_STEP_MS = 1000; // the hold is waited in short steps: stop() is not kept waiting, and a sleep during the hold is seen
// After something unexpected (usually a write that failed) the loop waits and goes on; the health check tells it for a while.
const ERROR_WAIT_MS = 5000;
const PROBLEM_FRESH_MS = 10 * MIN;
const problemText = (err) => (isDiskFull(err)
  ? 'The app could not save its work. Free some disk space.'
  : 'The app could not save its work. Restart the app if this does not stop.');

/** { ok, problem? } for the dashboard: a worker loop that stopped moving, or a job far past its limit. */
export function workerHealth(status, now = Date.now(), limitFor = maxRunFor) {
  if (status?.lane) {
    const lane = workerHealth(status.lane, now, limitFor);
    if (!lane.ok) return { ok: false, problem: `Publishing lane: ${lane.problem}` };
  }
  if (status?.side) {
    const side = workerHealth(status.side, now, limitFor);
    if (!side.ok) return { ok: false, problem: `Replies and picture posts: ${side.problem}` };
  }
  if (status?.current?.cancelling) return { ok: false, problem: `${status.current.type} exceeded its time limit. Cancellation is pending; the next job is held until cleanup finishes. If this persists, restart the app.` };
  if (!status?.running) return { ok: true };
  if (status.lastProblem && now - status.lastProblem.at < PROBLEM_FRESH_MS) return { ok: false, problem: status.lastProblem.text };
  if (status.current?.since && now - status.current.since > limitFor(status.current.type)) {
    return { ok: false, problem: `${status.current.type} has been running for ${Math.round((now - status.current.since) / MIN)} min, past its limit: restart the app (scripts\\stop.ps1, then start.ps1)` };
  }
  if (!status.current && status.lastLoopAt && now - status.lastLoopAt > LOOP_STALL_MS) {
    return { ok: false, problem: `The worker stopped moving ${Math.round((now - status.lastLoopAt) / MIN)} min ago: restart the app (scripts\\stop.ps1, then start.ps1)` };
  }
  return { ok: true };
}

/** `types` / `excludeTypes`: which job types this worker claims (the publish lane takes only publish jobs; see publish-lane.js). */
export function createWorker({ db, handlers, log, maxRunMs = maxRunFor, clock = Date.now, wait = sleep, types = null, excludeTypes = null, keepAwake = null }) {
  const workerId = `${os.hostname()}:${process.pid}`;
  let running = false;
  let loopActive = false;
  let current = null;
  let currentSince = null;
  let lastLoopAt = null;
  let cancellation = null;
  let stopped = Promise.resolve();
  let lastProblem = null; // { at, text }: the last time something could not be saved
  const stopRequests = new Map(); // id of the job running now -> { controller, byUser } (a person pressed Stop: requestCancel)

  function noteProblem(err, message, data = {}) {
    lastProblem = { at: clock(), text: problemText(err) };
    log.error(message, { ...data, error: String(err?.message ?? err) });
  }

  async function runJob(job) {
    const handler = handlers[job.type];
    if (!handler) {
      fail(db, job.id, new AppError('unknown_job', `No handler for job type ${job.type}`));
      return;
    }
    const controller = new AbortController();
    const ownsLease = () => {
      const row = db.get('SELECT status, lease_owner, attempts FROM jobs WHERE id = ?', job.id);
      return row?.status === 'running' && row.lease_owner === workerId && row.attempts === job.attempts;
    };
    const request = { controller, byUser: false };
    stopRequests.set(job.id, request);
    const scope = { signal: controller.signal, active: true, ownsLease };
    let beatFailed = false;
    const beat = setInterval(() => {
      // A throw in a timer would end the app. A write that failed is not a lost lease: the job goes on, the next beat tries again.
      try {
        if (ownsLease()) heartbeat(db, job.id, LEASE_MS);
        else controller.abort(new AppError('job_obsolete', 'The job lease changed; this execution was cancelled'));
      } catch (err) {
        if (!beatFailed) noteProblem(err, 'the job\'s lease could not be renewed; it goes on', { id: job.id });
        beatFailed = true;
      }
    }, 60_000);
    const ctx = {
      job,
      signal: controller.signal,
      log: (message, data, level = 'info') => addEvent(db, job.id, level, message, data),
      heartbeat: () => heartbeat(db, job.id, LEASE_MS),
    };
    // Never race away from live work. Abort shared I/O and fence database writes immediately,
    // then retain the lease and worker slot until even an uncooperative handler settles.
    const ms = maxRunMs(job.type);
    const limit = setTimeout(() => {
      cancellation = new AppError('job_timeout', `${job.type} ran longer than ${Math.round(ms / 60_000) || '<1'} min; cancellation requested`, { retryable: false });
      try {
        if (ownsLease()) {
          db.run('UPDATE jobs SET last_error = ? WHERE id = ?', 'Time limit exceeded; cancellation requested, waiting for cleanup', job.id);
          addEvent(db, job.id, 'warn', 'Time limit exceeded; next job is held until cleanup finishes');
        }
      } catch (err) {
        noteProblem(err, 'the time limit could not be noted on the job', { id: job.id });
      }
      controller.abort(cancellation);
      letSleep?.(); // a handler that never ends must not keep the laptop up for good
    }, ms);
    const letSleep = keepAwake?.(job.type); // a post being sent or a video being made: the laptop stays up until it ends (core/keep-awake.js)
    try {
      const result = await withJobContext(scope, () => handler(job.payload, ctx));
      if (controller.signal.aborted) throw controller.signal.reason;
      if (!ownsLease()) throw new AppError('job_obsolete', 'The job lease changed; result ignored');
      complete(db, job.id, result ?? null);
      log.info(`job ${job.type} succeeded`, { id: job.id });
    } catch (err) {
      if (!ownsLease()) {
        log.warn('obsolete job result ignored', { id: job.id });
        return;
      }
      if (request.byUser) {
        // Stopped by a person (requestCancel): the handler has ended now (its processes are gone), so the row can be closed.
        const now = nowIso();
        db.run("UPDATE jobs SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, last_error = 'Stopped by you', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'running'", now, now, job.id);
        addEvent(db, job.id, 'info', 'cancelled by user');
        log.info(`job ${job.type} cancelled by user`, { id: job.id });
        return;
      }
      if (controller.signal.aborted) err = controller.signal.reason;
      if (err.code === 'job_timeout' && job.type === 'content.render' && job.payload?.contentId) {
        // The cancelled handler's catch block is fenced too. Finalize only this attempt's
        // still-running renders here, after all of its work has settled.
        const changed = db.run("UPDATE renders SET status = 'failed', error = ?, finished_at = ? WHERE content_id = ? AND status = 'running' AND created_at >= ?", err.message, nowIso(), job.payload.contentId, job.started_at);
        const item = db.get('SELECT state FROM content_items WHERE id = ?', job.payload.contentId);
        if (changed.changes && canTransition(item?.state, 'failed')) transition(db, job.payload.contentId, 'failed', { reason: 'Render exceeded its time limit; cleanup completed. Retry from the job after checking the recording.' });
      }
      if (err.code === 'job_timeout' && job.type === 'publish.post' && job.payload?.postId) {
        db.run("UPDATE posts SET state = 'needs_reconciliation', last_error = ?, updated_at = ? WHERE id = ? AND state IN ('scheduled', 'uploading', 'processing_remote')", 'Publishing timed out; checking remote state before retry', nowIso(), job.payload.postId);
        db.run("UPDATE publish_attempts SET finished_at = ?, outcome = 'uncertain', error = ? WHERE post_id = ? AND finished_at IS NULL", nowIso(), 'Job time limit exceeded; remote state must be checked', job.payload.postId);
        enqueue(db, { type: 'publish.reconcile', payload: { postId: job.payload.postId }, maxAttempts: RECONCILE_MAX_ATTEMPTS, idempotencyKey: `timeout-reconcile:${job.id}:${job.attempts}` });
      }
      // Budget limits, emergency stop and pauses park the job (resumable) instead of failing it.
      const budget = err instanceof BudgetExceededError || Boolean(err?.paused);
      const retryable = Boolean(err?.retryable);
      fail(db, job.id, err, { retryable, paused: budget });
      // metaRaw: Meta's own words when they were not English (the stored message is in English: publishing/meta-errors.js).
      log.warn(`job ${job.type} ${budget ? 'paused' : 'failed'}`, { id: job.id, error: err?.message, code: err?.code, ...(err?.metaRaw ? { metaRaw: err.metaRaw } : {}) });
      if (!(err instanceof AppError)) log.error('unexpected job error', { id: job.id, stack: String(err?.stack ?? '').slice(0, 1500) });
    } finally {
      letSleep?.();
      stopRequests.delete(job.id);
      scope.active = false;
      clearInterval(beat);
      clearTimeout(limit);
      cancellation = null;
    }
  }

  /** The jobs this worker is running right now (their leases are alive even when they look expired after a sleep). */
  const liveJobIds = () => (current ? [current.id] : []);

  /**
   * Wait `ms` while idle. When that wait spanned a sleep of the PC, hold the next job for WAKE_GRACE_MS of awake time, and start
   * the hold again when the PC sleeps during it. The loop time moves during the hold, so the health check does not call it stopped.
   */
  async function idle(ms) {
    const started = clock();
    await wait(ms);
    if (clock() - started <= ms + WAKE_GAP_MS) return;
    log.info('The PC woke up: the next job waits a little, so drives and the network are ready', { holdMs: WAKE_GRACE_MS });
    let holdUntil = clock() + WAKE_GRACE_MS;
    while (running && clock() < holdUntil) {
      lastLoopAt = clock();
      const step = clock();
      await wait(WAKE_STEP_MS);
      if (clock() - step > WAKE_STEP_MS + WAKE_GAP_MS) holdUntil = clock() + WAKE_GRACE_MS; // it slept again during the hold
    }
  }

  async function turn() {
    lastLoopAt = clock();
    if (getOps(db).paused.worker) return idle(IDLE_POLL_MS * 2);
    const job = claimNext(db, workerId, LEASE_MS, new Date(), { types, excludeTypes });
    if (!job) return idle(IDLE_POLL_MS);
    current = job;
    currentSince = clock();
    try {
      await runJob(job);
    } finally {
      current = null;
      currentSince = null;
    }
  }

  // Nothing thrown here ends the loop. A job whose outcome could not be written keeps its row and its lease: it is not
  // started again now; when the lease ends, recoverExpiredLeases decides (a post is asked about, never sent twice).
  async function loop() {
    while (running) {
      try {
        await turn();
      } catch (err) {
        noteProblem(err, 'the worker could not save its work; it goes on');
        await wait(ERROR_WAIT_MS);
      }
    }
  }

  return {
    liveJobIds,
    workerId,
    /**
     * Stop the job this worker is running NOW, because a person asked: its signal aborts at once (the handler stops what it started),
     * and the row stays the job's own until the handler has ended, then becomes "cancelled". Returns false when this worker is not
     * running that job (the caller then closes the row itself). Asking twice is harmless.
     */
    requestCancel(jobId) {
      const request = stopRequests.get(jobId);
      if (!request) return false;
      if (!request.byUser) {
        request.byUser = true;
        request.controller.abort(new AppError('job_cancelled', 'Stopped by you', { retryable: false }));
      }
      return true;
    },
    start() {
      if (running || loopActive) return;
      running = true;
      loopActive = true;
      stopped = loop().finally(() => { loopActive = false; });
      log.info('worker started', { workerId });
    },
    async stop(timeoutMs = 30_000) {
      running = false;
      let timer;
      const t = new Promise(resolve => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
      const r = await Promise.race([stopped.then(() => 'stopped'), t]);
      clearTimeout(timer);
      if (r === 'timeout' && current) log.warn('worker shutdown is waiting for a live handler; its lease is retained until it exits', { id: current.id });
    },
    status: () => ({ running, current: current ? { id: current.id, type: current.type, since: currentSince, cancelling: Boolean(cancellation) } : null, workerId, lastLoopAt, lastProblem }),
  };
}
