// Cancellation follows async work, including callbacks scheduled by a handler. Worker
// bookkeeping runs outside this scope so it can record a cancellation after writes are fenced.
import { AsyncLocalStorage } from 'node:async_hooks';
import { AppError } from './errors.js';

const execution = new AsyncLocalStorage();
export const withJobContext = (scope, fn) => execution.run(scope, fn);
export const jobSignal = () => execution.getStore()?.signal;
export function assertJobActive() {
  const scope = execution.getStore();
  if (!scope) return;
  if (scope.signal.aborted) throw scope.signal.reason;
  if (!scope.active || !scope.ownsLease()) throw new AppError('job_obsolete', 'This job execution is no longer active; its side effects were blocked');
}
