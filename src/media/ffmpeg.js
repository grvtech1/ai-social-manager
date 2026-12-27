// FFmpeg/ffprobe discovery and execution with structured arguments (never a shell string).
import { spawn, spawnSync } from 'node:child_process';
import { behind } from '../core/priority.js';
import fs from 'node:fs';
import path from 'node:path';
import { AppError, MissingRequirementError } from '../core/errors.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';
import { capX264Threads } from './memory.js';

let located = null;

function wingetCandidates(exe) {
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base)
    .filter((d) => /^Gyan\.FFmpeg/i.test(d))
    .flatMap((d) => {
      const root = path.join(base, d);
      return fs.readdirSync(root).map((sub) => path.join(root, sub, 'bin', exe));
    });
}

function onPath(exe) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [exe], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.split(/\r?\n/).find(Boolean) : null;
}

export function locateFfmpeg() {
  if (located) return located;
  const ext = process.platform === 'win32' ? '.exe' : '';
  const find = (name, envVar) => {
    const fromEnv = process.env[envVar];
    if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
    return onPath(`${name}${ext}`) ?? wingetCandidates(`${name}${ext}`).find((p) => fs.existsSync(p)) ?? null;
  };
  const ffmpeg = find('ffmpeg', 'ASM_FFMPEG');
  const ffprobe = find('ffprobe', 'ASM_FFPROBE');
  if (!ffmpeg || !ffprobe) {
    throw new MissingRequirementError('FFmpeg was not found', 'Run scripts\\setup.ps1 (installs Gyan.FFmpeg.Essentials with winget) or set ASM_FFMPEG / ASM_FFPROBE.');
  }
  located = { ffmpeg, ffprobe };
  return located;
}

// The version line, read once per server run like `located` (5 Dec: /api/overview ran `ffmpeg -version` with spawnSync on
// every call, ~70 ms of a blocked event loop per Today load). A real answer is kept for the run; a missing FFmpeg is
// remembered for MISSING_RETRY_MS only (the preflight panel asked again on every load), so one installed later is still found.
// `run`, `locate` and `now` are for tests.
const MISSING_RETRY_MS = 60_000;
let versionLine = null;
let missingAt = null;

export function ffmpegVersion({ run = spawnSync, locate = locateFfmpeg, now = Date.now } = {}) {
  if (versionLine) return versionLine;
  if (missingAt !== null && now() - missingAt < MISSING_RETRY_MS) return null;
  try {
    const { ffmpeg } = locate();
    const r = run(ffmpeg, ['-hide_banner', '-version'], { encoding: 'utf8', windowsHide: true });
    const line = r.stdout.split('\n')[0]?.trim();
    if (!line) { missingAt = now(); return null; } // an empty answer is held like a missing FFmpeg
    versionLine = line;
    return line;
  } catch {
    missingAt = now();
    return null;
  }
}

/** Tests only: forget the remembered version line and the missing mark. */
export function resetFfmpegVersionCache() {
  versionLine = null;
  missingAt = null;
}

/**
 * Diagnostics (13 Oct, renders failing with "Generic error in an external library"): when ASM_FFMPEG_DEBUG_DIR is
 * set, a failed run writes its full command, folder and stderr there (the error message keeps only 4 lines).
 */
const DUMPS_KEPT = 20;
/**
 * Whether FFmpeg failed for want of memory: a failed malloc, or (19 Oct, a join of his 1080x1920 takes with 2 GB free)
 * a decoder or thread that could not start — on Windows a thread that cannot get its stack fails with EAGAIN,
 * "Resource temporarily unavailable". A bare EAGAIN elsewhere (a busy device) is not counted.
 */
export function isOutOfMemory(stderr) {
  return /malloc of size \d+ failed|Cannot allocate memory|out of memory|Error while opening (?:de|en)coder[^\n]*Resource temporarily unavailable|pthread_create[^\n]*(?:failed|Resource temporarily unavailable)/i.test(String(stderr ?? ''));
}

// Where a phone recording was made (GPS tags in FFmpeg's "Metadata:" block) never goes into a dump.
const LOCATION_LINE = /^\s*(location(-eng)?|com\.apple\.quicktime\.location[\w.]*|com\.android\.[\w.]+)\s*:/i;

function dumpFailure(bin, args, cwd, code, stderr) {
  const dir = process.env.ASM_FFMPEG_DEBUG_DIR;
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const name = `fail-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`;
    const log = stderr.split('\n').filter((line) => !LOCATION_LINE.test(line)).join('\n');
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ bin, args, cwd, code, stderr: log }, null, 1));
    const dumps = fs.readdirSync(dir).filter((f) => /^fail-.*\.json$/.test(f)).sort();
    for (const old of dumps.slice(0, Math.max(0, dumps.length - DUMPS_KEPT))) fs.rmSync(path.join(dir, old), { force: true });
  } catch {
    // diagnostics only: never turn a failed render into a different error
  }
}

export function runBinary(bin, args, { cwd, timeoutMs = 10 * 60_000, input = null, signal = jobSignal() } = {}) {
  assertJobActive();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = behind(spawn(bin, args, { cwd, windowsHide: true }));
    // A child that exits before it reads its input closes the pipe (EPIPE): the exit code says what happened, and an
    // unheard pipe error would otherwise end the whole app.
    child.stdin.on('error', () => {});
    // setEncoding('utf8') tells Node's StringDecoder to buffer incomplete multi-byte sequences across
    // chunk boundaries, so a Devanagari or other non-ASCII character that is split across two 64 KB
    // data events is re-assembled correctly instead of becoming U+FFFD replacement characters.
    // All callers that rely on stdout (ffprobe JSON, Python ASR worker JSON) expect UTF-8 text.
    // Callers that write binary output to a file already avoid stdout (see waveform-peaks.js).
    child.stdout.setEncoding('utf8');
    let stdout = '';
    let stderr = '';
    // On a timeout the promise settles once the process has exited, so its files can be removed
    // (Windows refuses while it still holds them). Never release the worker while it is alive.
    let timedOut = false;
    let aborted = false;
    const abort = () => { aborted = true; child.kill('SIGKILL'); };
    signal?.addEventListener('abort', abort, { once: true });
    const timeoutError = () => new AppError('media_timeout', `${path.basename(bin)} timed out after ${Math.round(timeoutMs / 1000)}s`, { retryable: true });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      if (stdout.length < 5_000_000) stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-20000);
    });
    child.on('error', (e) => {
      // A kill error is not proof of exit. Keep the slot until close if a child was started.
      if (child.pid) { stderr = `${stderr}\n${e.message}`.slice(-20000); return; }
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new AppError('media_spawn_failed', `Could not start ${path.basename(bin)}: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (aborted) reject(signal.reason);
      else if (timedOut) reject(timeoutError());
      else if (code === 0) resolve({ stdout, stderr });
      else {
        dumpFailure(bin, args, cwd, code, stderr);
        // "malloc ... failed" sits above the last lines the message keeps, so it is looked for here: an encode that ran
        // out of memory is retried (alone, later), and the job may be tried again when the PC has memory free.
        const outOfMemory = isOutOfMemory(stderr);
        const err = new AppError('media_failed', `${path.basename(bin)} exited with code ${code}${outOfMemory ? ' (out of memory: close other apps or render on Kaggle)' : ''}: ${stderr.split('\n').filter(Boolean).slice(-4).join(' | ').slice(0, 600)}`, { retryable: outOfMemory });
        err.outOfMemory = outOfMemory;
        reject(err);
      }
    });
    if (input !== null) child.stdin.end(input);
  });
}

export function ffmpeg(args, opts) {
  return runBinary(locateFfmpeg().ffmpeg, ['-hide_banner', '-nostdin', '-y', ...capX264Threads(args)], opts);
}

export async function probe(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 60_000 });
  return JSON.parse(stdout);
}

/**
 * probe for a video that came from outside (a Kaggle result): read as MP4 only, never by guessing the format (a DASH
 * manifest named .mp4 would make FFmpeg fetch the addresses in it), and never through anything but a local file.
 */
export async function probeMp4(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mp4', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 60_000 });
  return JSON.parse(stdout);
}

/** probe for a picture that came from outside (PNG or JPEG, told apart by its first bytes already): read as one picture only, and only from a local file; the decoder is told the most pixels it may allocate (3840 x 2160, the cap of a pick). */
export async function probeImage(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-max_pixels', '8294400', '-protocol_whitelist', 'file', '-f', 'image2', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 60_000 });
  return JSON.parse(stdout);
}

export async function durationOf(file) {
  const p = await probe(file);
  return Number(p.format?.duration ?? 0);
}

/** Loudness and peak analysis of a media file's audio; `inputOptions` go before the file, as a mix would read it. */
export async function audioStats(file, { inputOptions = [] } = {}) {
  const { stderr } = await ffmpeg([...inputOptions, '-i', file, '-af', 'volumedetect,ebur128=peak=true', '-f', 'null', '-'], { timeoutMs: 5 * 60_000 });
  const num = (re) => {
    const m = stderr.match(re);
    return m ? Number(m[1]) : null;
  };
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  return {
    meanVolumeDb: num(/mean_volume:\s*(-?[\d.]+) dB/),
    maxVolumeDb: num(/max_volume:\s*(-?[\d.]+) dB/),
    integratedLufs: Number(summary.match(/I:\s*(-?[\d.]+) LUFS/)?.[1] ?? NaN),
    truePeakDbfs: Number(summary.match(/Peak:\s*(-?[\d.]+) dBFS/)?.[1] ?? NaN),
  };
}

export async function silences(file, { noiseDb = -45, minSeconds = 1.2 } = {}) {
  const { stderr } = await ffmpeg(['-i', file, '-af', `silencedetect=n=${noiseDb}dB:d=${minSeconds}`, '-f', 'null', '-'], { timeoutMs: 5 * 60_000 });
  return [...stderr.matchAll(/silence_duration:\s*([\d.]+)/g)].map((m) => Number(m[1]));
}

/** True when the MP4 'moov' atom precedes 'mdat' (fast start / web-optimised). */
export function isFastStart(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const header = Buffer.alloc(8);
    let offset = 0;
    const size = fs.fstatSync(fd).size;
    while (offset < size) {
      if (fs.readSync(fd, header, 0, 8, offset) < 8) break;
      let boxSize = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      if (boxSize === 1) {
        const big = Buffer.alloc(8);
        fs.readSync(fd, big, 0, 8, offset + 8);
        boxSize = Number(big.readBigUInt64BE(0));
      }
      if (boxSize < 8) break;
      offset += boxSize;
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}
