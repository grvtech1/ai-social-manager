// Is the preview file of a finished 3D shot still there? The engine writes it to <scratch folder>/<reel id>/<preview file> and the preview
// route serves it from there (src/web/api-engine-reels.js), so the check is the route's own: the file really is inside the reel's folder,
// it is a file, it is a movie, and it has the size the job made. (The sha256 is not worked out here: the route does that when it serves.)
// A finished job whose file is gone (the drive is unplugged, the scratch folder was cleaned) must not look ready on the Make screen.
//   scratchDirOf(settings) -> the scratch folder of the engine settings, or null when the settings cannot be read
//   previewThere(row, scratchDir) -> true | false; true when there is no folder to look in (nothing can be said about the file)
//   masterThere(row, scratchDir)   -> the same for the full-size shot (a master job's make/master.mp4)
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from '../core/util.js';
import { resolveEngineConfig } from '../reels/engine-config.js';
import { MASTER_PARTS } from '../jobs/engine-reels.js';
import { masterResultOk, previewResultOk } from '../web/engine-reels-support.js';
import { sniffMedia } from '../web/http.js';

export function scratchDirOf(settings) {
  try {
    return resolveEngineConfig({ settings: settings?.engineReels }).scratchDir || null;
  } catch {
    return null;
  }
}

export function previewThere(row, scratchDir) {
  if (!scratchDir) return true;
  const result = parseJson(row.result_json, null);
  if (!previewResultOk(result)) return false;
  try {
    const reelRoot = path.join(scratchDir, result.reelId);
    const real = fs.realpathSync.native(path.join(reelRoot, ...result.previewFile.split('/')));
    const inside = path.relative(fs.realpathSync.native(reelRoot), real);
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) return false;
    const st = fs.statSync(real);
    return st.isFile() && st.size === result.bytes && sniffMedia(real) === 'mp4';
  } catch {
    return false;
  }
}

/** Is the master file of a finished master job still there (inside the reel's folder, a file, a movie, the size the job made)? */
export function masterThere(row, scratchDir) {
  if (!scratchDir) return true;
  const result = parseJson(row.result_json, null);
  if (!masterResultOk(result)) return false;
  try {
    const reelRoot = path.join(scratchDir, result.reelId);
    const real = fs.realpathSync.native(path.join(reelRoot, ...MASTER_PARTS));
    const inside = path.relative(fs.realpathSync.native(reelRoot), real);
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) return false;
    const st = fs.statSync(real);
    return st.isFile() && st.size === result.bytes && sniffMedia(real) === 'mp4';
  } catch {
    return false;
  }
}
