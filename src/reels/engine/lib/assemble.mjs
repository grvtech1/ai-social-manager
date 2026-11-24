// assemble.mjs (lib) - stitch cached windows into one mp4 with stream copy (keyframes sit at every window start), and prove the result:
// every window has exactly its frames, all windows share codec parameters, the output has the expected frame count. Never re-encodes unless
// `exact` asks for a range that does not start/end on a window boundary (then only the trim is re-encoded).
// Crash safety (R3 phase 0, F7): a window counts only when readWindow vouches for it (size + sha256); the output is written to <out>.part.mp4, checked, fsynced and
// only then renamed to <out>, so a kill never leaves a half mp4 under the final name. The result carries `bytes` and `sha256` of the output (RESULT outputs).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG, FFPROBE } from './paths.mjs';
import { probeVideo } from './ff.mjs';
import { readWindow, reusable, newestWindow } from './windows.mjs';
import { renameRetry, fsyncFile, sha256File, crashPoint } from './fsx.mjs';
import { EngineError } from './result.mjs';

function params(file) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,color_space', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new EngineError('assemble_failed', `ffprobe failed for ${file}`);
  return JSON.stringify(JSON.parse(r.stdout).streams[0]);
}

/** pick the file for each window: the one rendered for the current key (and gate-accepted), else with allowStale the newest of that slot */
export function pickWindows(scratch, wins, { allowStale = false } = {}) {
  const picked = [], missing = [], stale = [];
  for (const w of wins) {
    const fresh = readWindow(scratch, w);
    if (fresh && reusable(fresh.man)) { picked.push({ w, file: fresh.file, man: fresh.man, stale: false }); continue; }
    const old = allowStale ? newestWindow(scratch, w.k) : null;
    if (old) { picked.push({ w, file: old.file, man: old.man, stale: true }); stale.push(w.k); } else missing.push(w);
  }
  return { picked, missing, stale };
}

export function assembleWindows({ scratch, wins, f0, f1, fps, out, exact = false, allowStale = false }) {
  const { picked, missing, stale } = pickWindows(scratch, wins, { allowStale });
  if (missing.length) {
    throw new EngineError('assemble_missing', `cannot assemble: ${missing.length} window(s) missing or stale: ${missing.map((w) => `w${w.k} [${w.a}-${w.b} s]`).join(', ')}. Render them first (render.mjs / make.mjs), or pass --allow-stale to use the newest older render.`,
      { badWindows: missing.map((w) => w.k) });                                          // not `windows`: RESULT.windows is always the { total, cached, rendered } object (fix round 1, Sonnet M5)
  }
  const ref = params(picked[0].file);
  for (const p of picked) {
    const got = probeVideo(p.file).frames, want = p.w.f1 - p.w.f0;
    if (got !== want) throw new EngineError('assemble_failed', `window w${p.w.k} has ${got} frames, expected ${want}: ${p.file}`, { badWindows: [p.w.k] });
    if (params(p.file) !== ref) throw new EngineError('assemble_failed', `window w${p.w.k} has different codec parameters from w${picked[0].w.k}: mixing them would not stream-copy cleanly`, { badWindows: [p.w.k] });
  }
  const gpus = [...new Set(picked.map((p) => p.man.gpu).filter(Boolean))];
  const start = wins[0].f0, end = wins[wins.length - 1].f1;
  const lo = exact ? f0 : start, hi = exact ? f1 : end;
  const needTrim = exact && (lo !== start || hi !== end);
  const outAbs = path.resolve(out);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const list = path.join(scratch, `concat-${process.pid}.txt`);
  // concat list syntax: a single quote inside a quoted path is written '\'' ; backslashes become slashes
  const quote = (f) => `file '${f.split(path.sep).join('/').split("'").join("'\\''")}'`;
  fs.writeFileSync(list, picked.map((p) => quote(p.file)).join('\n'));
  // the finished output is built as <out>.part.mp4 and renamed last; the untrimmed temp can never be the output itself (an --out without .mp4 used to be deleted by the cleanup below)
  const part = outAbs.replace(/\.mp4$/i, '') + '.part.mp4';
  const untrimmed = path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.untrimmed.mp4`);
  const target = needTrim ? untrimmed : part;
  try {
    const c = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-f', 'mp4', '-movflags', '+faststart', target], { encoding: 'utf8' });
    if (c.status !== 0) throw new EngineError('assemble_failed', 'concat failed: ' + c.stderr);
    if (needTrim) {
      // frame-exact cut with the clock reset (Slice 1A): the old output seek (-ss half a frame early) left the first frame at pts 0 or 1/fps depending on rounding
      const t = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', target, '-vf', `trim=start_frame=${lo - start}:end_frame=${hi - start},setpts=PTS-STARTPTS`, '-frames:v', String(hi - lo), '-c:v', 'libx264', '-preset', 'fast', '-crf', '17', '-pix_fmt', 'yuv420p', '-an', '-f', 'mp4', '-movflags', '+faststart', part], { encoding: 'utf8' });
      if (t.status !== 0) throw new EngineError('assemble_failed', 'trim failed: ' + t.stderr);
    }
    const info = probeVideo(part);
    if (info.frames !== hi - lo) throw new EngineError('assemble_failed', `assembled video has ${info.frames} frames, expected ${hi - lo}`);
    fsyncFile(part);
    const bytes = fs.statSync(part).size, sha256 = sha256File(part);
    crashPoint('assemble-before-rename');
    renameRetry(part, outAbs);
    return { out: outAbs, frames: info.frames, dur: info.dur, windows: picked.map((p) => p.w.k), stale, gpus, mixedGpu: gpus.length > 1, trimmed: needTrim, w: info.w, h: info.h, bytes, sha256 };
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  } finally {
    fs.rmSync(list, { force: true });
    fs.rmSync(untrimmed, { force: true });
  }
}
