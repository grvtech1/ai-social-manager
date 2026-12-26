// How much a render may run side by side right now (13 Oct). Renders on the 8 GB laptop failed on and off with
// "Generic error in an external library": the full FFmpeg log showed `x264 [error]: malloc of size 6904640 failed`.
// Three scene encodes ran at once, each x264 taking 12 threads (1.5 x the 8 logical CPUs) with their frame buffers,
// and with the usual apps open the PC ran out of commit memory (RAM + page file). So: as many encodes at once as the
// free commit memory allows (1-3), x264 threads shared between them, and an encode that still runs out of memory is
// tried once more on its own.
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { runPowerShell } from '../core/powershell.js';

const PER_ENCODE_MB = 600;   // a 1080x1920 x264 superfast encode with a few threads, with headroom
const RESERVE_MB = 1500;     // left for Windows and the apps he keeps open (browser, chat app, editor)
const CACHE_MS = 10_000;
let cached = null;

/** Free commit memory in MB (what a new allocation can still get: RAM + page file minus what is already promised). */
export async function freeCommitMb({ now = Date.now(), run = runPowerShell, platform = process.platform } = {}) {
  if (cached && now - cached.at < CACHE_MS) return cached.mb;
  let mb = Math.round(os.freemem() / 1048576);
  if (platform === 'win32') {
    try {
      const kb = Number(await run('(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory', { timeoutMs: 15_000 }));
      if (Number.isFinite(kb) && kb > 0) mb = Math.round(kb / 1024);
    } catch {
      // PowerShell busy or missing: free RAM is the fallback
    }
  }
  cached = { at: now, mb };
  return mb;
}

/** Waits until `needMb` of memory can be given out: true then, false when `waitMs` were not enough. Throws on a cancel. */
export async function memoryFree(needMb, { freeMb = freeCommitMb, waitMs = 3 * 60_000, pollMs = CACHE_MS + 1000, signal } = {}) {
  const until = Date.now() + waitMs;
  for (;;) {
    if ((await freeMb()) >= needMb) return true;
    if (Date.now() >= until) return false;
    await sleep(pollMs, undefined, { signal }).catch(() => {});
    signal?.throwIfAborted();
  }
}

/** How many encodes may run side by side now: between 1 and `max`. */
export async function encodeSlots({ max = 3, perEncodeMb = PER_ENCODE_MB, reserveMb = RESERVE_MB, freeMb = null } = {}) {
  const free = freeMb ?? await freeCommitMb();
  return Math.max(1, Math.min(max, Math.floor((free - reserveMb) / perEncodeMb)));
}

/** x264 threads per encode, so encodes side by side share the CPU instead of each taking all of it (min 2). */
export function x264Threads(slots, cpus = os.availableParallelism()) {
  return Math.max(2, Math.floor(cpus / Math.max(1, slots)));
}

// The thread cap travels with the async work that runs the encodes (no extra argument through every encoder).
const budget = new AsyncLocalStorage();

/** Run `fn` with every libx264 encode inside it capped to `threads` threads. */
export function withX264Threads(threads, fn) {
  return budget.run({ threads }, fn);
}

const VIDEO_CODEC_FLAGS = new Set(['-c:v', '-codec:v', '-vcodec']);

/**
 * The FFmpeg arguments with `-threads N` after each `-c:v libx264`, when a cap is active and the encoder has none set.
 * A `-threads` before the first x264 output is a decoder's (the join gives each input its own): not the encoder's.
 */
export function capX264Threads(args) {
  const threads = budget.getStore()?.threads;
  const first = args.findIndex((a, i) => a === 'libx264' && VIDEO_CODEC_FLAGS.has(args[i - 1]));
  if (!threads || first < 0 || args.slice(first).includes('-threads')) return args;
  return args.flatMap((a, i) => (a === 'libx264' && VIDEO_CODEC_FLAGS.has(args[i - 1]) ? [a, '-threads', String(threads)] : [a]));
}

/**
 * `fn` (one encode) tried once more after an out-of-memory failure, after a short wait and one at a time: the
 * encodes that failed together do not all come back at the same moment.
 */
export function retryOnOutOfMemory(fn, { waitMs = 4000, log = () => {} } = {}) {
  let gate = Promise.resolve();
  return (item) => fn(item).catch((err) => {
    if (!err?.outOfMemory) throw err;
    log(`an encode ran out of memory: trying it again on its own in ${Math.round(waitMs / 1000)} s`, null, 'warn');
    const again = gate.then(() => new Promise((r) => setTimeout(r, waitMs))).then(() => fn(item));
    gate = again.catch(() => {});
    return again;
  });
}

/** For tests: forget the cached memory reading. */
export function resetMemoryCache() {
  cached = null;
}
