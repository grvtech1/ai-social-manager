// What happens to a render's files after the quality check (fix 4 Dec 2026).
//   pruneRenderScratch(outDir): drop the snapshot, the engine pack copy and the in-between render files of
//     jobs/<id>/, keeping out/final.mp4 (the episode page plays it; riso.cleanup ages old ones out).
//   placeFinal(srcMp4, reelDir): put a passed render where the File step reads it, <reel>/app/final.mp4.
//     An older app/final.mp4 is moved to app/_superseded/ first, never written over: it can be a hard link to
//     a video that is already filed in the app.
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../../core/errors.js';

const FINAL = 'final.mp4';

function strictlyInside(parent, child) {
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const rel = path.relative(fold(path.resolve(parent)), fold(path.resolve(child)));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Remove everything of a render job except out/final.mp4. Only acts on a folder shaped jobs/<id>/out. */
export function pruneRenderScratch(outDir) {
  const jobDir = path.dirname(outDir);
  if (path.basename(outDir) !== 'out' || path.basename(path.dirname(jobDir)) !== 'jobs') return;
  for (const name of fs.readdirSync(jobDir)) {
    if (name === 'out') continue;
    fs.rmSync(path.join(jobDir, name), { recursive: true, force: true });
  }
  for (const name of fs.readdirSync(outDir)) {
    if (name === FINAL) continue;
    fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
  }
}

function stamp(now) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Copy a passed render to <reelDir>/app/final.mp4 (temp file + rename, so a half-written video is never there).
 * @returns {{ placedRel: string, supersededRel: string|null }}
 */
export function placeFinal(srcMp4, reelDir, { now = new Date(), reelsRoot = null } = {}) {
  const escape = (what) => new AppError('riso_path_escape', `${what} points outside where it belongs`, { status: 400 });
  const realReel = fs.realpathSync.native(reelDir);
  if (reelsRoot && !strictlyInside(fs.realpathSync.native(reelsRoot), realReel)) throw escape('The reel folder');
  const appDir = path.join(realReel, 'app');
  fs.mkdirSync(appDir, { recursive: true });
  if (!strictlyInside(realReel, fs.realpathSync.native(appDir))) throw escape('The reel app folder');
  const target = path.join(appDir, FINAL);
  const part = path.join(appDir, `${FINAL}.part`);
  // A leftover .part could be a hard link to another file: unlink it, then copy only into a NEW file.
  fs.rmSync(part, { force: true });
  fs.copyFileSync(srcMp4, part, fs.constants.COPYFILE_EXCL);
  let aside = null;
  try {
    if (fs.existsSync(target)) {
      const asideDir = path.join(appDir, '_superseded');
      fs.mkdirSync(asideDir, { recursive: true });
      if (!strictlyInside(appDir, fs.realpathSync.native(asideDir))) throw escape('The app/_superseded folder');
      let name = `final-${stamp(now)}.mp4`;
      for (let n = 2; fs.existsSync(path.join(asideDir, name)); n++) name = `final-${stamp(now)}-${n}.mp4`;
      fs.renameSync(target, path.join(asideDir, name));
      aside = name;
    }
    fs.renameSync(part, target);
  } catch (err) {
    // Never leave the reel without its video: put the older one back if it was moved.
    if (aside && !fs.existsSync(target)) {
      try { fs.renameSync(path.join(appDir, '_superseded', aside), target); } catch { /* reported by the caller's error */ }
    }
    fs.rmSync(part, { force: true });
    throw err;
  }
  return Object.freeze({ placedRel: `app/${FINAL}`, supersededRel: aside ? `app/_superseded/${aside}` : null });
}
