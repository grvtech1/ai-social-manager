// Editor phase 2b (12 Dec night): a light copy of each take, only for the Edit screen's player. His phone keys a frame
// only every ~8.3 s, so a seek in the original decodes up to 8 s of 4K-ish video (phase 0 on his 8 takes: p95 252-332 ms);
// a copy with its short side at 540 and a key frame every 15 frames seeks in ~17 ms and costs 4-10 MB a minute.
//
// A cache, never a source: the final video is always made from the original. Every copy has one shape (short side 540,
// 30 pictures a second, 48 kHz stereo, BT.709, a key frame every 15, sound as long as the picture), so the copies of a
// video's takes can be joined without a new encode (take-roll.js). A time on a copy is the same time on its take, within
// half a picture. Made one at a time (an in-process queue, like the take stills), written whole and then renamed into
// place, kept under data/media/take-proxies/<take id>.<version>.mp4 (served by /files/ like every media file), at most BUDGET_BYTES in all (least recently used go first), and never made when the
// disk would keep less than FLOOR_BYTES free after it. A failed copy is not tried again for RETRY_MS.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { ffmpeg, probe } from './ffmpeg.js';
import { HDR } from './assemble.js';
import { toneMap } from './encoder.js';
import { insideDir } from '../core/safe-paths.js';

export const PROXY = Object.freeze({ short: 540, fps: 30, gop: 15, crf: 28, audioKbps: 96, version: 'v2' });
// The colour tags the converter reads; a file that says nothing, or something not listed, is taken for BT.709.
const TAGS = Object.freeze({
  ispace: ['fcc', 'bt470bg', 'smpte170m', 'smpte240m', 'bt2020ncl'],
  iprimaries: ['bt470m', 'bt470bg', 'smpte170m', 'smpte240m', 'film', 'smpte431', 'smpte432', 'bt2020'],
  itrc: ['bt470m', 'bt470bg', 'gamma22', 'gamma28', 'smpte170m', 'smpte240m', 'linear', 'iec61966-2-1', 'bt2020-10', 'bt2020-12'],
});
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
  const file = path.join(proxyRoot(), `${takeId}.${PROXY.version}.mp4`);
  return insideDir(proxyRoot(), file) ? file : null;
}

const tag = (name, value) => `${name}=${TAGS[name].includes(value) ? value : 'bt709'}`;
/** The picture's colours converted (not only named) to BT.709; an HDR take is tone-mapped instead. */
const toBt709 = (v) => `colorspace=all=bt709:${tag('ispace', v.color_space === 'bt2020nc' ? 'bt2020ncl' : v.color_space)}:${tag('iprimaries', v.color_primaries)}:${tag('itrc', v.color_transfer)}:irange=tv:range=tv`;

/**
 * FFmpeg's arguments for one copy (pure). `video`: the take's picture stream as probed (its colour tags); `audio`: false
 * for a take without sound, which gets a silent track (copies must have the same streams to be joined).
 */
export function proxyArgs(src, out, { video = {}, audio = true } = {}) {
  const s = PROXY.short;
  const hdr = HDR.has(video.color_transfer);
  const scale = `scale='if(gte(iw,ih),-2,min(${s},iw))':'if(gte(iw,ih),min(${s},ih),-2)':out_range=tv`;
  // 30 pictures a second from time 0, each the take's picture nearest that moment.
  const picture = [`fps=${PROXY.fps}:start_time=0`, ...(hdr ? [toneMap(video)] : []), scale, 'format=yuv420p', ...(hdr ? [] : [toBt709(video)]), 'setsar=1'].join(',');
  const silence = audio ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  return ['-v', 'error', '-protocol_whitelist', 'file', '-i', src, ...silence, '-map', '0:v:0', '-map', audio ? '0:a:0?' : '1:a:0',
    '-vf', picture, '-af', 'aresample=48000:async=1:first_pts=0,apad', '-shortest', '-max_interleave_delta', '100M',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(PROXY.crf), '-g', String(PROXY.gop), '-keyint_min', String(PROXY.gop),
    '-sc_threshold', '0', '-bf', '0', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-video_track_timescale', '30000', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', `${PROXY.audioKbps}k`, '-movflags', '+faststart', out];
}

/** What the copy needs to know about a take: its picture's colour tags and whether it has sound. */
async function factsOf(file, look) {
  const info = await look(file).catch(() => null);
  if (!info?.streams) return {};
  return { video: info.streams.find((s) => s.codec_type === 'video') ?? {}, audio: info.streams.some((s) => s.codec_type === 'audio') };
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

export const estimate = (take) => (take.seconds > 0 ? take.seconds * BYTES_PER_SECOND : fs.statSync(take.path).size / 10);

/** Whether `bytes` more still leave the floor free. */
export const hasRoom = (bytes, free = freeBytes) => free() - bytes >= FLOOR_BYTES;

let queue = Promise.resolve();
/** Run after what was asked for before it, one thing at a time; a job that fails never stops the next one. */
export function inProxyQueue(job) {
  queue = queue.then(job).catch(() => {});
}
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
 * `make(args)` runs FFmpeg (tests pass their own), `look(file)` probes the take, `free()` says the bytes free, `now()` the time.
 */
export function requestProxy(take, { make = (args) => ffmpeg(args, { timeoutMs: MAX_RUN_MS }), look = probe, free = freeBytes, now = Date.now } = {}) {
  const file = proxyFile(take?.id);
  // Only a take inside the app's data folder (a restored backup could point one anywhere; such a take has no url either).
  if (!file || typeof take.path !== 'string' || !insideDir(paths.data, take.path) || !fs.existsSync(take.path)) return { state: 'skipped', reason: 'missing' };
  if (fs.existsSync(file)) {
    const at = new Date(now());
    try { fs.utimesSync(file, at, at); } catch { /* still served; only its place in the budget is older */ }
    return { state: 'ready', file };
  }
  if (making.has(take.id)) return { state: 'making' };
  if (now() - (failedAt.get(take.id) ?? -Infinity) < RETRY_MS) return { state: 'failed' };
  if (!hasRoom(estimate(take), free)) return { state: 'skipped', reason: 'disk' };
  making.add(take.id);
  inProxyQueue(() => makeOne({ take, file, make, look, free, now }));
  return { state: 'making' };
}

const quietly = (fn) => { try { fn(); } catch { /* Windows may hold a file a moment (a player, a virus scan) */ } };

/** One copy, in the queue. The take and the disk are checked again here: either may have changed while it waited. */
async function makeOne({ take, file, make, look, free, now }) {
  const part = `${file.slice(0, -4)}.part.mp4`;
  try {
    if (!fs.existsSync(take.path)) return; // the take was removed while it waited
    if (!hasRoom(estimate(take), free)) return; // the copies before it used the room: asked again later
    fs.mkdirSync(proxyRoot(), { recursive: true });
    fs.rmSync(part, { force: true });
    await make(proxyArgs(take.path, part, await factsOf(take.path, look)));
    if (!fs.existsSync(part)) throw new Error('FFmpeg wrote no copy');
    if (!fs.existsSync(take.path)) return; // removed while it was made: no copy of a take that is gone
    fs.renameSync(part, file);
    failedAt.delete(take.id);
    quietly(() => fs.rmSync(oldCopy(take.id), { force: true })); // the copy of an older shape
  } catch {
    failedAt.set(take.id, now());
  } finally {
    making.delete(take.id);
    quietly(() => fs.rmSync(part, { force: true }));
  }
  quietly(() => pruneProxies({ keep: take.id }));
}

/** Resolves when every copy asked for so far is made or has failed (tests; a deploy does not wait). */
requestProxy.idle = () => queue;

const oldCopy = (takeId) => path.join(proxyRoot(), `${takeId}.mp4`);
/** The notes beside a roll (take-roll.js): which takes it holds and where. */
export const rollNotes = (file) => `${file.slice(0, -4)}.json`;

/** The take ids a roll's notes list; none for notes that cannot be read. */
const takesInRoll = (notes) => {
  try { return JSON.parse(fs.readFileSync(notes, 'utf8')).map((t) => t.id); } catch { return []; }
};

/**
 * Remove a take's copies and every roll that holds it (with the take). Never throws: an id the app would not make, or a
 * file held open, is left.
 */
export function removeProxy(takeId) {
  const file = proxyFile(takeId);
  if (!file) return;
  for (const f of [file, oldCopy(takeId)]) quietly(() => fs.rmSync(f, { force: true }));
  quietly(() => {
    for (const n of fs.readdirSync(proxyRoot()).filter((x) => x.startsWith('roll-') && x.endsWith('.json'))) {
      const notes = path.join(proxyRoot(), n);
      if (takesInRoll(notes).includes(takeId)) for (const f of [`${notes.slice(0, -5)}.mp4`, notes]) quietly(() => fs.rmSync(f, { force: true }));
    }
  });
}

/**
 * Keep the copies under `maxBytes`: `keep` always stays, then the most recently used fill the budget. A half-made file
 * left by a stopped app goes too (prune runs in the queue, after the copy being made is finished).
 */
export function pruneProxies({ maxBytes = BUDGET_BYTES, keep = null } = {}) {
  let names;
  try { names = fs.readdirSync(proxyRoot()).filter((n) => n.endsWith('.mp4')); } catch { return; }
  for (const n of names.filter((x) => x.endsWith('.part.mp4'))) quietly(() => fs.rmSync(path.join(proxyRoot(), n), { force: true }));
  const rows = names.filter((n) => !n.endsWith('.part.mp4')).flatMap((n) => {
    try {
      const st = fs.statSync(path.join(proxyRoot(), n));
      return [{ n, id: n.split('.')[0], size: st.size, at: st.mtimeMs }];
    } catch { return []; } // removed meanwhile
  }).sort((a, b) => (a.id === keep ? -1 : b.id === keep ? 1 : b.at - a.at));
  let total = 0;
  for (const r of rows) {
    if (r.id === keep || total + r.size <= maxBytes) total += r.size;
    else {
      const file = path.join(proxyRoot(), r.n);
      quietly(() => fs.rmSync(file, { force: true }));
      quietly(() => fs.rmSync(rollNotes(file), { force: true }));
    }
  }
}
