// assets.mjs - build the small asset cache once (cleaned pose PNGs + pose bboxes + unioned Inter ExtraBold typeface), about 10 MB in CACHE_DIR.
// R3 phase 0 (F7): the cache is built into <cacheDir>.tmp-<pid> and swapped in by rename, with stamp.json written LAST. The stamp holds the sha1 of everything the
// build depends on - the pose pictures (MUSE_DIR content), clean-poses.py, make-typeface.py and the Inter ExtraBold font. It is rebuilt when the stamp differs or is
// missing (also: a cache from before this version has no stamp, so it is rebuilt once); file times never decide. A build that fails keeps the old cache untouched.
// Fix round 1 (Opus L3): every file of the new build is flushed to disk (fsync) before the stamp is written, and the `<cache>.tmp-<pid>` / `<cache>.old-<pid>` folders that a build killed
// by a power cut or taskkill leaves next to the cache are swept when their pid is dead.
// opts (all optional, for tests and tools): cacheDir, museDir, fontsSrc, run(script, argv) = how a python tool is run, sync(file) = how a finished file is flushed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CACHE_DIR, MUSE_DIR, PY, RUNNER, FONTS_SRC } from './paths.mjs';
import { assetInputs } from './segkey.mjs';
import { renameRetry, writeFileAtomic, fsyncFile } from './fsx.mjs';
import { pidAlive } from './queue.mjs';
import { toolMissing } from './ff.mjs';

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const fileSha = (f) => (fs.existsSync(f) ? sha1(fs.readFileSync(f)) : 'missing');          // always reads the file: a build must not trust a per-process memo
const pyRun = (script, argv) => {
  try { return execFileSync(PY, ['-I', script, ...argv], { stdio: 'inherit' }); } catch (e) { throw e.code === 'ENOENT' ? toolMissing(PY, 'python', 'REEL_PY') : e; }
};
/** delete `<cache>.tmp-<pid>` and `<cache>.old-<pid>` (exactly that pattern, next to the cache) when no process has that pid any more */
function sweepDeadBuilds(cacheDir) {
  const parent = path.dirname(cacheDir), prefix = path.basename(cacheDir) + '.';
  let names = []; try { names = fs.readdirSync(parent); } catch { return; }
  for (const n of names) {
    const m = n.startsWith(prefix) ? /^(?:tmp|old)-(\d+)$/.exec(n.slice(prefix.length)) : null, pid = m ? Number(m[1]) : 0;
    if (!pid || pid === process.pid || pidAlive(pid)) continue;
    try { fs.rmSync(path.join(parent, n), { recursive: true, force: true }); } catch { /* still in use: the next build tries again */ }
  }
}
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const layout = (dir) => ({ muse: path.join(dir, 'muse'), bbox: path.join(dir, 'pose-bbox.json'), typeface: path.join(dir, 'inter800.typeface.json'), stamp: path.join(dir, 'stamp.json') });

export function ensureAssets({ cacheDir = CACHE_DIR, museDir = MUSE_DIR, fontsSrc = FONTS_SRC, run = pyRun, sync = fsyncFile } = {}) {
  const tool = (n) => path.join(RUNNER, 'tools', n), font = path.join(fontsSrc, 'Inter_800ExtraBold.ttf');
  sweepDeadBuilds(cacheDir);
  const parts = assetInputs({ museDir, fontsSrc, digest: fileSha });                          // the same hashes the window keys use (lib/segkey.mjs)
  const want = sha1(JSON.stringify(parts)), have = layout(cacheDir);
  const stampOf = () => { try { return JSON.parse(fs.readFileSync(have.stamp, 'utf8')).sha1; } catch { return null; } };
  if (stampOf() !== want || ![have.muse, have.bbox, have.typeface].every((f) => fs.existsSync(f))) {
    const tmp = `${cacheDir}.tmp-${process.pid}`, old = `${cacheDir}.old-${process.pid}`, t = layout(tmp);
    fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(old, { recursive: true, force: true });
    try {
      fs.mkdirSync(tmp, { recursive: true });
      fs.cpSync(museDir, t.muse, { recursive: true });
      run(tool('clean-poses.py'), [t.muse, t.bbox]);
      run(tool('make-typeface.py'), [font, t.typeface]);
      for (const f of [t.bbox, t.typeface]) if (!fs.existsSync(f)) throw new Error(`asset build produced no ${path.basename(f)}`);
      for (const f of filesUnder(tmp)) sync(f);                                              // flushed before the stamp vouches for them
      writeFileAtomic(t.stamp, JSON.stringify({ sha1: want, parts }, null, 1));            // last: a folder without a (matching) stamp is never trusted
      if (fs.existsSync(cacheDir)) renameRetry(cacheDir, old);
      try { renameRetry(tmp, cacheDir); } catch (e) { if (fs.existsSync(old)) renameRetry(old, cacheDir); throw e; }
      fs.rmSync(old, { recursive: true, force: true });
    } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  }
  return { muse: have.muse, bbox: have.bbox, typeface: have.typeface, poseBBox: JSON.parse(fs.readFileSync(have.bbox, 'utf8')) };
}
