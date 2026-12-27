// Frames drawn in this process (page clips, motion cards) into a clip FFmpeg encodes: raw RGBA on
// its input with backpressure, the same encoder settings as every other clip of the render (so the
// clip track joins without re-encoding), cancelled with the job.
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import { locateFfmpeg } from './ffmpeg.js';
import { capX264Threads } from './memory.js';
import { BT709, TO_BT709 } from './encoder.js';
import { SEG } from './split.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';
import { AppError } from '../core/errors.js';

export const FPS = 30;

/** Frames into FFmpeg (raw RGBA on its input), with backpressure; cancelled with the job. */
export function encodeFrames({ out, w, h, count, frameAt, timeoutMs = 20 * 60_000 }) {
  assertJobActive();
  const signal = jobSignal();
  signal?.throwIfAborted();
  // The same settings as every other clip of the render (split.js SEG, colours converted like the
  // slides'): the clip track and full-screen segments are joined without re-encoding, which needs
  // identical streams.
  const args = capX264Threads(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(FPS), '-i', '-',
    '-vf', `${TO_BT709},${BT709}`, ...SEG, out]);
  return new Promise((resolve, reject) => {
    const child = behind(spawn(locateFfmpeg().ffmpeg, args, { windowsHide: true }));
    let err = '';
    let failed = null;
    const abort = () => { failed = signal.reason; child.kill('SIGKILL'); };
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => { failed = new AppError('media_timeout', 'The clip took too long to encode', { retryable: true }); child.kill('SIGKILL'); }, timeoutMs);
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.on('error', (e) => { failed = new AppError('media_spawn_failed', `Could not start ffmpeg: ${e.message}`); });
    child.stdin.on('error', () => {}); // a closed pipe is reported by the exit code below
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (failed) return reject(failed);
      if (code !== 0) return reject(new AppError('media_failed', `ffmpeg could not encode the clip (${code}): ${err.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 400)}`, { retryable: /malloc|memory/i.test(err) }));
      resolve();
    });
    (async () => {
      for (let i = 0; i < count; i += 1) {
        if (failed) return;
        const ok = child.stdin.write(frameAt(i / FPS));
        if (!ok) await new Promise((r) => child.stdin.once('drain', r));
      }
      child.stdin.end();
    })().catch((e) => {
      failed = e;
      child.kill('SIGKILL');
    });
  });
}
