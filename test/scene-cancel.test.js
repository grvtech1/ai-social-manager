// Bug #19: A failed scene encode used to leave its sibling ffmpeg processes running (up to
// their 20-minute timeout) because mapLimit used Promise.all which fast-rejects but lets
// in-flight workers keep running.  The fix adds a local AbortController that fires on the
// first encode failure, passes the combined signal (job + local) to every task so their
// ffmpeg calls see the abort, and then awaits Promise.allSettled so every worker must settle
// before the error is re-thrown and the render directory is handed back to cleanup.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLimit } from '../src/media/render.js';

test('mapLimit: a failed task aborts siblings via the combined signal and mapLimit settles only after they stop', async () => {
  let task1Aborted = false;
  let task2Aborted = false;
  // Long enough that tasks 1 and 2 would never finish on their own within the test timeout,
  // but short enough that a hanging test times out gracefully.
  const LONG_MS = 5000;

  // fn(item, sig): item 0 fails immediately; items 1 and 2 block until sig fires.
  const fn = async (item, sig) => {
    if (item === 0) throw new Error('encode failed');
    return new Promise((resolve, reject) => {
      // Check if already aborted before setting up the listener.
      if (sig?.aborted) {
        if (item === 1) task1Aborted = true;
        if (item === 2) task2Aborted = true;
        reject(sig.reason);
        return;
      }
      const onAbort = () => {
        if (item === 1) task1Aborted = true;
        if (item === 2) task2Aborted = true;
        clearTimeout(timer);
        reject(sig?.reason ?? new Error('aborted'));
      };
      sig?.addEventListener('abort', onAbort, { once: true });
      // unref so a test failure (no abort fired) does not keep the process alive for LONG_MS.
      const timer = setTimeout(() => {
        sig?.removeEventListener('abort', onAbort);
        resolve('not aborted');
      }, LONG_MS);
      timer?.unref?.();
    });
  };

  // Run all three at concurrency 3 so they all start before item 0 fails.
  await assert.rejects(
    () => mapLimit([0, 1, 2], 3, fn),
    /encode failed/,
    'the first encode error is re-thrown',
  );

  // mapLimit must not return until all workers have settled (Promise.allSettled).
  // If it returned early (old Promise.all behaviour) these would still be false.
  assert.ok(task1Aborted, 'task 1 received the abort signal before mapLimit returned');
  assert.ok(task2Aborted, 'task 2 received the abort signal before mapLimit returned');
});
