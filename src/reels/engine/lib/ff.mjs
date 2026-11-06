// ff.mjs - small ffmpeg / ffprobe helpers (all synchronous, small outputs; frames never touch the disk).
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { FFMPEG, FFPROBE } from './paths.mjs';
import { EngineError } from './result.mjs';

const KNOWN = new Map([[FFMPEG, ['ffmpeg', 'REEL_FFMPEG']], [FFPROBE, ['ffprobe', 'REEL_FFPROBE']]]);
/** EngineError tool_missing: `cmd` could not be started because it is not there (fix round 1, Sonnet M2: this used to be a plain error = render_failed) */
export function toolMissing(cmd, what = KNOWN.get(cmd)?.[0] ?? path.basename(String(cmd)), envName = KNOWN.get(cmd)?.[1]) {
  return new EngineError('tool_missing', `${what} was not found (${cmd}): install it${envName ? ` or set ${envName} to its full path` : ''}; node doctor.mjs shows what the runner resolved`, { tool: what });
}

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'buffer', maxBuffer: 1 << 30, ...opts });
  if (r.error) throw r.error.code === 'ENOENT' ? toolMissing(cmd) : new Error(`${cmd}: ${r.error.message}`);
  return { code: r.status, out: r.stdout, err: r.stderr.toString('utf8') };
}

export function probeVideo(file) {
  const r = run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,nb_frames:format=duration', '-of', 'json', file]);
  if (r.code !== 0) throw new Error(`ffprobe failed for ${file}: ${r.err.slice(0, 200)}`);
  const j = JSON.parse(r.out.toString('utf8')), s = j.streams[0];
  const [n, d] = s.r_frame_rate.split('/').map(Number);
  return { w: s.width, h: s.height, fps: n / (d || 1), dur: parseFloat(j.format.duration), frames: s.nb_frames ? +s.nb_frames : null };
}

export const probeDuration = (file) => {
  const r = run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return parseFloat(r.out.toString('utf8'));
};

/** mono 8 kHz f32 -> rms per 10 ms hop */
export function envelope(file, { start = 0, dur = null } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error', '-ss', String(start), ...(dur ? ['-t', String(dur)] : []), '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'];
  const r = run(FFMPEG, args);
  if (r.code !== 0) throw new Error(`ffmpeg envelope failed: ${r.err.slice(0, 200)}`);
  const f = new Float32Array(r.out.buffer, r.out.byteOffset, Math.floor(r.out.length / 4));
  const n = Math.floor(f.length / 80), env = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < 80; k++) s += f[i * 80 + k] * f[i * 80 + k]; env[i] = Math.sqrt(s / 80); }
  return env;
}

/** decode a video through a filter chain to raw bytes (gray / rgb24); returns the Buffer */
export function decodeRaw(file, vf, pixFmt, extra = []) {
  const r = run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...extra, '-i', file, '-vf', vf, '-an', '-f', 'rawvideo', '-pix_fmt', pixFmt, '-']);
  if (r.code !== 0) throw new Error(`ffmpeg decode failed: ${r.err.slice(0, 300)}`);
  return r.out;
}

/** integrated loudness + true peak of a media file (EBU R128), same numbers as muse-eval.py */
export function loudness(file) {
  const r = run(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const I = [...r.err.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop(), TP = [...r.err.matchAll(/Peak:\s+(-?[\d.]+) dBFS/g)].pop();
  return { lufs: I ? parseFloat(I[1]) : null, tp: TP ? parseFloat(TP[1]) : null };
}

/** an ffmpeg process that eats image2pipe frames on stdin and writes one h264 mp4 (no frames on disk) */
export function startEncoder(outFile, { fps = 30, crf = 17, preset = 'fast', codec = 'png' } = {}) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', codec === 'jpeg' ? 'mjpeg' : 'png', '-i', '-',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-r', String(fps), '-an', outFile];
  const p = spawn(FFMPEG, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d; if (err.length > 4000) err = err.slice(-4000); });
  const done = new Promise((res, rej) => { p.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg encoder exit ${c}: ${err.trim().slice(-400)}`)))); p.on('error', (e) => rej(e.code === 'ENOENT' ? toolMissing(FFMPEG) : e)); });
  let closed = false, frames = 0, failure = null;
  const drained = () => new Promise((res) => { const on = () => { p.stdin.off('drain', on); p.stdin.off('close', on); res(); }; p.stdin.once('drain', on); p.stdin.once('close', on); });
  done.then(() => { closed = true; }, (e) => { closed = true; failure = e; });
  p.stdin.on('error', () => {});                                 // a dead encoder is reported through `done`
  return {
    async write(buf) {
      if (closed || p.stdin.destroyed) throw failure instanceof EngineError ? failure : new Error(`ffmpeg encoder closed early after ${frames} frames${err.trim() ? ': ' + err.trim().slice(-300) : ''}`);
      frames++;
      if (!p.stdin.write(buf)) await Promise.race([drained(), done]);
    },
    get frames() { return frames; },
    async finish() { p.stdin.end(); await done; if (err.trim()) console.error('ffmpeg encoder stderr:', err.trim().slice(-600)); },
    abort() { try { p.stdin.destroy(); p.kill(); } catch { /* already gone */ } },
    done,
  };
}
