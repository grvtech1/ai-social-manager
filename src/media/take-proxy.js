// Editor phase 2b (12 Dec night): a light copy of each take, only for the Edit screen's player. His phone keys a frame
// only every ~8.3 s, so a seek in the original decodes up to 8 s of 4K-ish video (phase 0 on his 8 takes: p95 252-332 ms);
// a copy with its short side at 540 and a key frame every 15 frames seeks in ~17 ms and costs 4-10 MB a minute.
//
// A cache, never a source: the final video is always made from the original. The copy keeps the take's own frame times
// (-fps_mode passthrough), so a time on one is the same time on the other. Made one at a time (an in-process queue, like
// the take stills), written whole and then renamed into place, kept under data/media/take-proxies/<take id>.mp4 (served
// by /files/ like every media file), at most BUDGET_BYTES in all (least recently used go first), and never made when the
// disk would keep less than FLOOR_BYTES free after it. A failed copy is not tried again for RETRY_MS.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ffmpeg } from './ffmpeg.js';
import { insideDir } from '../core/safe-paths.js';

export const PROXY = Object.freeze({ short: 540, gop: 15, crf: 28, audioKbps: 96 });
const BUDGET_BYTES = 1e9; // ~100-250 minutes of takes
const FLOOR_BYTES = 1e9; // free space a copy never takes away
const BYTES_PER_SECOND = 200_000; // measured 70-170 kB/s; the estimate errs high
const RETRY_MS = 10 * 60_000;
const MAX_RUN_MS = 20 * 60_000;
// An asset id as the app makes them (the same rule as the take stills).
const ID = /^[a-z]{2,4}_[a-z0-9]{6,40}$/;

export const proxyRoot = () => path.join(paths.media, 'take-proxies');

/** The copy's file for a take id, or null for an id the app would not make (a restored backup could hold a path). */
export function proxyFile(takeId) {
  if (typeof takeId !== 'string' || !ID.test(takeId)) return null;
  const file = path.join(proxyRoot(), `${takeId}.mp4`);
  return insideDir(proxyRoot(), file) ? file : null;
}

/** FFmpeg's arguments for one copy (pure). Short side 540, never scaled up; every frame time kept; sound if any. */
export function proxyArgs(src, out) {
  const s = PROXY.short;
  const scale = `scale='if(gte(iw,ih),-2,min(${s},iw))':'if(gte(iw,ih),min(${s},ih),-2)'`;
  return ['-v', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', scale, '-fps_mode', 'passthrough',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(PROXY.crf), '-g', String(PROXY.gop), '-keyint_min', String(PROXY.gop),
    '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', `${PROXY.audioKbps}k`, '-movflags', '+faststart', out];
}

export const proxyReady = (takeId) => {
  const file = proxyFile(takeId);
  return Boolean(file) && fs.existsSync(file);
};

function freeBytes() {
  try {
    const s = fs.statfsSync(paths.data);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Number.NaN; // this system cannot say: treated as short
  }
}

const estimate = (take) => (take.seconds > 0 ? take.seconds * BYTES_PER_SECOND : fs.statSync(take.path).size / 10);

let queue = Promise.resolve();
const making = new Set();
const failedAt = new Map();

/** For tests: forget what is being made and what failed (the files stay). */
export function resetProxyQueue() {
  making.clear();
  failedAt.clear();
  queue = Promise.resolve();
}

/**
 * Ask for a take's copy ({ id, path, seconds }). Never waits for FFmpeg: { state: 'ready', file } | { state: 'making' }
 * | { state: 'failed' } (tried in the last ten minutes) | { state: 'skipped', reason: 'disk' | 'missing' }.
 * `make(args)` runs FFmpeg (tests pass their own), `free()` says the bytes free, `now()` the time.
 */
export function requestProxy(take, { make = (args) => ffmpeg(args, { timeoutMs: MAX_RUN_MS }), free = freeBytes, now = Date.now } = {}) {
  const file = proxyFile(take?.id);
  if (!file || typeof take.path !== 'string' || !fs.existsSync(take.path)) return { state: 'skipped', reason: 'missing' };
  if (fs.existsSync(file)) {
    const at = new Date(now());
    try { fs.utimesSync(file, at, at); } catch { /* still served; only its place in the budget is older */ }
    return { state: 'ready', file };
  }
  if (making.has(take.id)) return { state: 'making' };
  if (now() - (failedAt.get(take.id) ?? -Infinity) < RETRY_MS) return { state: 'failed' };
  if (!(free() - estimate(take) >= FLOOR_BYTES)) return { state: 'skipped', reason: 'disk' };
  making.add(take.id);
  const part = `${file.slice(0, -4)}.part.mp4`;
  const job = queue.then(async () => {
    fs.mkdirSync(proxyRoot(), { recursive: true });
    fs.rmSync(part, { force: true });
    try {
      await make(proxyArgs(take.path, part));
      if (!fs.existsSync(part)) throw new Error('FFmpeg wrote no copy');
      fs.renameSync(part, file);
      failedAt.delete(take.id);
      pruneProxies({ keep: take.id });
    } catch {
      failedAt.set(take.id, now());
    } finally {
      fs.rmSync(part, { force: true });
      making.delete(take.id);
    }
  });
  queue = job;
  return { state: 'making' };
}

/** Resolves when every copy asked for so far is made or has failed (tests; a deploy does not wait). */
requestProxy.idle = () => queue;

/** Remove a take's copy (with the take). An id the app would not make is ignored. */
export function removeProxy(takeId) {
  const file = proxyFile(takeId);
  if (file) fs.rmSync(file, { force: true });
}

/** Keep the copies under `maxBytes`: `keep` always stays, then the most recently used fill the budget. */
export function pruneProxies({ maxBytes = BUDGET_BYTES, keep = null } = {}) {
  let names;
  try { names = fs.readdirSync(proxyRoot()).filter((n) => n.endsWith('.mp4') && !n.endsWith('.part.mp4')); } catch { return; }
  const rows = names.map((n) => {
    const st = fs.statSync(path.join(proxyRoot(), n));
    return { n, id: n.slice(0, -4), size: st.size, at: st.mtimeMs };
  }).sort((a, b) => (a.id === keep ? -1 : b.id === keep ? 1 : b.at - a.at));
  let total = 0;
  for (const r of rows) {
    if (r.id === keep || total + r.size <= maxBytes) total += r.size;
    else fs.rmSync(path.join(proxyRoot(), r.n), { force: true });
  }
}
