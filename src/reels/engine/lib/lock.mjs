// lock.mjs - the shared render lock (mutex C:\tmp\reel-render.lock) behind a FIFO ticket queue (lib/queue.mjs). Same exports as before (+ lockWaitedS).
// Never touched when this process did not create it. Also waits while the effects workflow's fx-test.lock exists (unless ignoreFx / --no-fx-lock).
import { acquire, release, isHeld, lastWaitS } from './queue.mjs';

export const takeLock = (owner, opts = {}) => acquire(owner, opts);
export const freeLock = release;
export const lockHeld = isHeld;
export const lockWaitedS = lastWaitS;           // seconds the last takeLock waited, for the RESULT line
