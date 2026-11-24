// preview.mjs (lib) - the pieces of an exact range preview (Slice 1A, B1; preview.mjs is the tool): where it writes, which audio it takes, and the mux.
// A preview writes ONLY into its run folder (default <scratch>/<reel id>/runs/range/), never into make/ (the last final output) or win/ (the window cache),
// the same rule as the Stage engine's run folders (Slice 0). The picture is stream-copied; the audio is cut to the same snapped interval as the picture
// (lib/range.mjs audioFilter) and padded, and -shortest ends the file on the last video frame.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from './paths.mjs';
import { probeVideo, toolMissing } from './ff.mjs';
import { renameRetry, fsyncFile, sha256File } from './fsx.mjs';
import { EngineError } from './result.mjs';
import { audioMode, audioFilter, frameCountProblem } from './range.mjs';

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
// a child named "..x" is inside; only ".." itself or "../..." leaves the root
const inside = (dir, root) => { const rel = path.relative(fold(root), fold(dir)); return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)); };
/** p with links resolved: the realpath of its nearest existing ancestor (without a \\?\ prefix) + the part that does not exist yet */
function real(p) {
  let cur = path.resolve(p); const rest = [];
  while (!fs.existsSync(cur) && path.dirname(cur) !== cur) { rest.unshift(path.basename(cur)); cur = path.dirname(cur); }
  let r; try { r = fs.realpathSync.native(cur); } catch { r = cur; }
  return path.join(r.replace(/^\\\\\?\\/, ''), ...rest);
}

/** scratch: the reel's window folder root (renderSettings().scratch) -> { dir, mp4, video } */
export function previewPaths({ scratch, runDir = null }) {
  const root = path.resolve(scratch), dir = runDir ? path.resolve(runDir) : path.join(root, 'runs', 'range');
  const rd = real(dir), rr = real(root);
  if (fold(rd) === fold(rr) || fold(rd) === fold(path.join(rr, 'make')) || inside(rd, path.join(rr, 'win'))) {
    throw new EngineError('usage', `--run-dir ${dir} is the reel's scratch, its make output or its window cache (the last final output and the cached windows live there); `
      + `leave --run-dir out (default ${path.join(root, 'runs', 'range')}) or point it elsewhere`);
  }
  return { dir, mp4: path.join(dir, 'preview.mp4'), video: path.join(dir, 'preview-video.mp4') };
}

/** the audio of the preview -> { file, mode } or null (silent): --audio (+ --audio-mode) wins, else spec audio.mix, else spec audio.voice (both cut: mode full) */
export function previewAudio(S, { audio = null, mode = null } = {}) {
  let m;
  try { m = audioMode(mode, audio); } catch (e) { throw new EngineError('usage', e.message); }
  const named = audio ? path.resolve(audio) : S.raw.audio?.mix ? S.rel(S.raw.audio.mix) : S.raw.audio?.voice ? S.rel(S.raw.audio.voice) : null;
  if (!named) return null;
  if (!fs.existsSync(named)) throw new EngineError('usage', `audio not found: ${named}${audio ? ' (--audio)' : ' (spec audio)'}`);
  return { file: named, mode: m ?? 'full' };
}

/** the ffmpeg arguments of the mux: picture copied, audio cut + padded (or none) */
export function muxArgs({ video, audio, range, part }) {
  const a = audio ? ['-i', audio.file, '-map', '0:v', '-map', '1:a', '-af', audioFilter(range, audio.mode), '-c:a', 'aac', '-b:a', '192k', '-shortest'] : ['-map', '0:v', '-an'];
  return ['-y', '-hide_banner', '-loglevel', 'error', '-i', video, ...a, '-c:v', 'copy', '-movflags', '+faststart', '-f', 'mp4', part];
}

/** writes <out>.part.mp4, checks the frame count, renames it to out -> { out, frames, dur, bytes, sha256 }. An older <out> is removed first. */
export function muxPreview({ video, audio, range, out }) {
  const part = out.replace(/\.mp4$/i, '') + '.part.mp4';
  fs.rmSync(out, { force: true });
  try {
    const r = spawnSync(FFMPEG, muxArgs({ video, audio, range, part }), { encoding: 'utf8' });
    if (r.error?.code === 'ENOENT') throw toolMissing(FFMPEG);
    if (r.status !== 0) throw new EngineError('mux_failed', `preview mux failed: ${r.stderr || r.error?.message}`);
    let info;
    try { info = probeVideo(part); } catch (e) { throw e instanceof EngineError ? e : new EngineError('mux_failed', `preview mux: cannot read ${part}: ${e.message}`); }
    const bad = frameCountProblem(info.frames, range.frames);
    if (bad) throw new EngineError('mux_failed', `preview mux: ${bad}`);
    fsyncFile(part);
    const bytes = fs.statSync(part).size, sha256 = sha256File(part);
    renameRetry(part, out);
    return { out, frames: info.frames, dur: info.dur, bytes, sha256 };
  } finally { fs.rmSync(part, { force: true }); }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** one writer per run folder (the Stage engine's takeLock): creates dir, writes <dir>/.lock with our pid (wx); the lock of a process that is gone is taken
 *  over. -> release(). A live writer = engine_busy; a folder that cannot be made or written = usage (checked before any render). */
export function lockRunDir(dir) {
  const f = path.join(dir, '.lock');
  for (let i = 0; i < 2; i++) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(f, String(process.pid), { flag: 'wx' });
      return () => fs.rmSync(f, { force: true });
    } catch (e) {
      if (e.code !== 'EEXIST') throw new EngineError('usage', `cannot write the run folder ${dir} (${e.code || e.message}): use another --run-dir`);
      const pid = Number(fs.readFileSync(f, 'utf8').trim());          // empty / 0 / not a number = stale
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) throw new EngineError('engine_busy', `another preview (pid ${pid}) is writing ${dir}; wait for it, or delete ${f} if that process is not a preview`);
      fs.rmSync(f, { force: true });
    }
  }
  throw new EngineError('engine_busy', `cannot lock ${dir}`);
}
