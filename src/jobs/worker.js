// Single background worker (one job at a time — sized for an 8 GB laptop).
import os from 'node:os';
import { claimNext, complete, fail, heartbeat, addEvent } from './queue.js';
import { getOps } from '../core/settings.js';
import { AppError, BudgetExceededError } from '../core/errors.js';
import { sleep } from '../core/util.js';

const LEASE_MS = 5 * 60_000;
const IDLE_POLL_MS = 2000;
const MIN = 60_000;
// The longest a job may run before it is stopped (its lease is renewed every minute, so without
// a limit a job that hangs would hold the worker for ever). A laptop render of a long studio
// video takes ~30 min; the limits leave room for a slow PC.
const MAX_RUN_MS = Object.freeze({ 'content.render': 150 * MIN, 'cloud.dispatch': 45 * MIN, 'cloud.poll': 20 * MIN, 'backup.create': 60 * MIN });
const DEFAULT_MAX_RUN_MS = 45 * MIN;
export const maxRunFor = (type) => MAX_RUN_MS[type] ?? DEFAULT_MAX_RUN_MS;
// The idle loop moves every few seconds: this long without a move means it has stopped.
const LOOP_STALL_MS = 3 * MIN;

/** { ok, problem? } for the dashboard: a worker loop that stopped moving, or a job far past its limit. */
export function workerHealth(status, now = Date.now(), limitFor = maxRunFor) {
  if (!status?.running) return { ok: true };
  if (status.current?.since && now - status.current.since > limitFor(status.current.type)) {
    return { ok: false, problem: `${status.current.type} has been running for ${Math.round((now - status.current.since) / MIN)} min, past its limit: restart the app (scripts\\stop.ps1, then start.ps1)` };
  }
  if (!status.current && status.lastLoopAt && now - status.lastLoopAt > LOOP_STALL_MS) {
    return { ok: false, problem: `The worker stopped moving ${Math.round((now - status.lastLoopAt) / MIN)} min ago: restart the app (scripts\\stop.ps1, then start.ps1)` };
  }
  return { ok: true };
}

export function createWorker({ db, handlers, log, maxRunMs = maxRunFor }) {
  const workerId = `${os.hostname()}:${process.pid}`;
  let running = false;
  let current = null;
  let currentSince = null;
  let lastLoopAt = null;
  let stopped = Promise.resolve();

  async function runJob(job) {
    const handler = handlers[job.type];
    if (!handler) {
      fail(db, job.id, new AppError('unknown_job', `No handler for job type ${job.type}`));
      return;
    }
    const beat = setInterval(() => heartbeat(db, job.id, LEASE_MS), 60_000);
    const ctx = {
      job,
      log: (message, data, level = 'info') => addEvent(db, job.id, level, message, data),
      heartbeat: () => heartbeat(db, job.id, LEASE_MS),
    };
    // A job past its limit is failed and the worker moves on (the job's own work is abandoned).
    let limit = null;
    const overdue = new Promise((_, reject) => {
      const ms = maxRunMs(job.type);
      limit = setTimeout(() => reject(new AppError('job_timeout', `${job.type} ran longer than ${Math.round(ms / 60_000) || '<1'} min and was stopped`, { retryable: false })), ms);
    });
    try {
      const result = await Promise.race([handler(job.payload, ctx), overdue]);
      complete(db, job.id, result ?? null);
      log.info(`job ${job.type} succeeded`, { id: job.id });
    } catch (err) {
      // Budget limits, emergency stop and pauses park the job (resumable) instead of failing it.
      const budget = err instanceof BudgetExceededError || Boolean(err?.paused);
      const retryable = Boolean(err?.retryable);
      fail(db, job.id, err, { retryable, paused: budget });
      log.warn(`job ${job.type} ${budget ? 'paused' : 'failed'}`, { id: job.id, error: err?.message, code: err?.code });
      if (!(err instanceof AppError)) log.error('unexpected job error', { id: job.id, stack: String(err?.stack ?? '').slice(0, 1500) });
    } finally {
      clearInterval(beat);
      clearTimeout(limit);
    }
  }

  async function loop() {
    while (running) {
      lastLoopAt = Date.now();
      const ops = getOps(db);
      if (ops.paused.worker) {
        await sleep(IDLE_POLL_MS * 2);
        continue;
      }
      let job = null;
      try {
        job = claimNext(db, workerId, LEASE_MS);
      } catch (err) {
        log.error('claim failed', { error: err.message });
      }
      if (!job) {
        await sleep(IDLE_POLL_MS);
        continue;
      }
      current = job;
      currentSince = Date.now();
      await runJob(job);
      current = null;
      currentSince = null;
    }
  }

  return {
    workerId,
    start() {
      if (running) return;
      running = true;
      stopped = loop();
      log.info('worker started', { workerId });
    },
    async stop(timeoutMs = 30_000) {
      running = false;
      const t = sleep(timeoutMs).then(() => 'timeout');
      const r = await Promise.race([stopped.then(() => 'stopped'), t]);
      if (r === 'timeout' && current) log.warn('worker stopped while a job was still running; its lease will expire and it will be recovered', { id: current.id });
    },
    status: () => ({ running, current: current ? { id: current.id, type: current.type, since: currentSince } : null, workerId, lastLoopAt }),
  };
}
