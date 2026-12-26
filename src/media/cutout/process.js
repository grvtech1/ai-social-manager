// Starts the cut-out's own process (worker.mjs) for one job, once there is memory for it, and waits until it is gone, also
// after a cancel: whatever it was writing can then be removed. An error with a `refusal` is one to tell him in a sentence.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOutOfMemory } from '../ffmpeg.js';
import { LOW_MEMORY } from '../footage-render.js';
import { memoryFree } from '../memory.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.mjs');
const NO_MEMORY = new Set([3221225773, 3221225495]); // Windows: nothing left to give out, not enough quota
const lowMemory = (message) => Object.assign(new Error(message), { refusal: { failed: LOW_MEMORY, lowMemory: true } });

/**
 * -> what the worker's `done` says. Throws the cancel's reason, or an error. The process is ended when it says nothing for
 * `timeoutMs`, or for `stepMs` once it has told of a step. freeMb, waitMs, pollMs: for tests (memory.js).
 */
export async function runWorker(job, { needMb, signal, timeoutMs, stepMs = timeoutMs, onProgress = () => {}, ...memory }) {
  if (!(await memoryFree(needMb, { ...memory, signal }))) throw lowMemory('memory stayed low');
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', WORKER], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let rest = '';
    let said = '';
    let done = null;
    let problem = null;
    const stop = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', stop, { once: true });
    let timer;
    const waitFor = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => { problem = 'it took too long'; stop(); }, ms);
    };
    waitFor(timeoutMs);
    child.stdout.on('data', (data) => {
      const lines = (rest + data).split('\n');
      rest = lines.pop();
      for (const line of lines.filter((l) => l.startsWith('{'))) {
        const event = JSON.parse(line);
        if (event.event === 'progress') { waitFor(stepMs); onProgress(event); }
        if (event.event === 'done') done = event;
        if (event.event === 'error') problem = event.message;
      }
    });
    child.stderr.on('data', (data) => { said = (said + data).slice(-2000); });
    child.stdin.on('error', () => {}); // a process that ended says why on its exit
    child.once('error', (error) => { problem = error.message; });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) return reject(signal.reason);
      if (done && code === 0) return resolve(done);
      const why = problem ?? `${said.trim().split('\n').at(-1) ?? ''} (code ${code})`;
      if (NO_MEMORY.has(code) || isOutOfMemory(`${why} ${said}`) || /bad alloc|allocat/i.test(why)) return reject(lowMemory(why));
      return reject(new Error(why));
    });
    child.stdin.end(JSON.stringify(job));
  });
}
