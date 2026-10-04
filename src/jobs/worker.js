// Single background worker (one job at a time — sized for an 8 GB laptop).
import os from 'node:os';
import { claimNext, complete, fail, heartbeat, addEvent } from './queue.js';
import { getOps } from '../core/settings.js';
import { AppError, BudgetExceededError } from '../core/errors.js';
import { sleep } from '../core/util.js';

const LEASE_MS = 5 * 60_000;
const IDLE_POLL_MS = 2000;

export function createWorker({ db, handlers, log }) {
  const workerId = `${os.hostname()}:${process.pid}`;
  let running = false;
  let current = null;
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
    try {
      const result = await handler(job.payload, ctx);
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
    }
  }

  async function loop() {
    while (running) {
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
      await runJob(job);
      current = null;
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
    status: () => ({ running, current: current ? { id: current.id, type: current.type } : null, workerId }),
  };
}
