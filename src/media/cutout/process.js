// Starts the cut-out's own process (worker.mjs) for one job, once there is memory for it, and waits until it is gone, also
// after a cancel: whatever it was writing can then be removed. An error with a `refusal` is one to tell him in a sentence.
import { spawn } from 'node:child_process';
import { behind } from '../../core/priority.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOutOfMemory } from '../ffmpeg.js';
import { LOW_MEMORY } from '../footage-render.js';
import { memoryFree } from '../memory.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.mjs');
const NO_MEMORY = new Set([3221225773, 3221225495]); // Windows: nothing left to give out, not enough quota
/** What he reads when a job did not end in time. */
export const TOO_SLOW = 'Cutting you out took too long, so this effect is left out. Close other programs and make the video again.';
const lowMemory = (message) => Object.assign(new Error(message), { refusal: { failed: LOW_MEMORY, lowMemory: true } });
const tooSlow = () => Object.assign(new Error('it took too long'), { refusal: { failed: TOO_SLOW } });

/**
 * Rings when nothing is heard for `timeoutMs`, or for `stepMs` after a step, and in any case after `totalMs`: one that is only
 * slow is not taken for one that hangs, but it does not keep the video waiting for ever either.
 */
export function startClock({ timeoutMs, stepMs, totalMs }, ring) {
  const until = Date.now() + totalMs;
  let timer = null;
  const wait = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(ring, Math.max(0, Math.min(ms, until - Date.now())));
  };
  wait(timeoutMs);
  return { step: () => wait(stepMs), stop: () => clearTimeout(timer) };
}

/**
 * -> what the worker's `done` says. Throws the cancel's reason, or an error. The limits of time are those of startClock.
 * freeMb, waitMs, pollMs: for tests (memory.js).
 */
export async function runWorker(job, { needMb, signal, timeoutMs, stepMs = timeoutMs, totalMs = Infinity, onProgress = () => {}, ...memory }) {
  if (totalMs <= 0) throw tooSlow();
  if (!(await memoryFree(needMb, { ...memory, signal }))) throw lowMemory('memory stayed low');
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = behind(spawn(process.execPath, ['--disable-warning=ExperimentalWarning', WORKER], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
    let rest = '';
    let said = '';
    let done = null;
    let problem = null;
    let slow = false;
    const stop = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', stop, { once: true });
    const clock = startClock({ timeoutMs, stepMs, totalMs }, () => { slow = true; stop(); });
    child.stdout.on('data', (data) => {
      const lines = (rest + data).split('\n');
      rest = lines.pop();
      for (const line of lines.filter((l) => l.startsWith('{'))) {
        const event = JSON.parse(line);
        if (event.event === 'progress') { clock.step(); onProgress(event); }
        if (event.event === 'done') done = event;
        if (event.event === 'error') problem = event.message;
      }
    });
    child.stderr.on('data', (data) => { said = (said + data).slice(-2000); });
    child.stdin.on('error', () => {}); // a process that ended says why on its exit
    child.once('error', (error) => { problem = error.message; });
    child.once('close', (code) => {
      clock.stop();
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) return reject(signal.reason);
      if (done && code === 0) return resolve(done);
      if (slow) return reject(tooSlow());
      const why = problem ?? `${said.trim().split('\n').at(-1) ?? ''} (code ${code})`;
      if (NO_MEMORY.has(code) || isOutOfMemory(`${why} ${said}`) || /bad alloc|allocat/i.test(why)) return reject(lowMemory(why));
      return reject(new Error(why));
    });
    child.stdin.end(JSON.stringify(job));
  });
}
