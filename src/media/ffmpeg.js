// FFmpeg/ffprobe discovery and execution with structured arguments (never a shell string).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AppError, MissingRequirementError } from '../core/errors.js';
import { assertJobActive, jobSignal } from '../core/job-context.js';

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

export function ffmpegVersion() {
  try {
    const { ffmpeg } = locateFfmpeg();
    const r = spawnSync(ffmpeg, ['-hide_banner', '-version'], { encoding: 'utf8', windowsHide: true });
    return r.stdout.split('\n')[0]?.trim() ?? null;
  } catch {
    return null;
  }
}

export function runBinary(bin, args, { cwd, timeoutMs = 10 * 60_000, input = null, signal = jobSignal() } = {}) {
  assertJobActive();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, windowsHide: true });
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
      else reject(new AppError('media_failed', `${path.basename(bin)} exited with code ${code}: ${stderr.split('\n').filter(Boolean).slice(-4).join(' | ').slice(0, 600)}`));
    });
    if (input !== null) child.stdin.end(input);
  });
}

export function ffmpeg(args, opts) {
  return runBinary(locateFfmpeg().ffmpeg, ['-hide_banner', '-nostdin', '-y', ...args], opts);
}

export async function probe(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 60_000 });
  return JSON.parse(stdout);
}

export async function durationOf(file) {
  const p = await probe(file);
  return Number(p.format?.duration ?? 0);
}

/** Loudness and peak analysis of a media file's audio. */
export async function audioStats(file) {
  const { stderr } = await ffmpeg(['-i', file, '-af', 'volumedetect,ebur128=peak=true', '-f', 'null', '-'], { timeoutMs: 5 * 60_000 });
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
