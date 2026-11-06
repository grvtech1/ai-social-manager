// windows.mjs - the window cache on disk: <scratch>/win/w<kk>-<key>.mp4 + .json (manifest). A window file is valid for exactly the key it was
// rendered for; stale ones are kept (a later edit may bring the key back) until `--prune`. Also the measured-speed store behind the minutes estimate.
//
// Crash safety (R3 phase 0, F7). A window COUNTS only when its manifest parses, the key matches, the mp4 has exactly the manifest's `bytes` and its sha256 equals
// the manifest's `sha256`. The commit protocol (commitWindow) makes sure a kill at any moment leaves either no manifest or a manifest that matches a whole file:
//   encoder finishes .part.mp4 -> fsync -> size + sha256 -> old manifest removed -> renameRetry(part -> mp4) -> manifest written LAST (atomic, with bytes + sha256).
// A window of the v1.1 runner has a manifest without `bytes` ("legacy"): its mp4 is checked by frame count and, if complete, the manifest is backfilled (atomically)
// with bytes + sha256, so the old caches are kept. Whatever does not count is reported as "to render" and the next render repairs it by itself.
import fs from 'node:fs';
import path from 'node:path';
import { SPEED_FILE } from './paths.mjs';
import { probeVideo } from './ff.mjs';
import { renameRetry, writeFileAtomic, sha256File, fsyncFile, crashPoint } from './fsx.mjs';

export const ENGINE = 'v1.2-p0';
export const pad = (n) => String(n).padStart(2, '0');
export const winDir = (scratch) => path.join(scratch, 'win');
export const winFile = (scratch, w) => path.join(winDir(scratch), `w${pad(w.k)}-${w.key}.mp4`);
const manFile = (mp4) => mp4.replace(/\.mp4$/, '.json');
const readMan = (mp4) => { try { return JSON.parse(fs.readFileSync(manFile(mp4), 'utf8')); } catch { return null; } };

const hashed = new Set();      // "file|size|mtime|sha256" of mp4s whose content already matched their manifest in THIS process (a window is hashed once per process, not on every call)

/** the manifest of `file` when the file really is the one it describes, else null. wantFrames: the frame count a legacy window must have (null = any non-empty one) */
function verified(file, man, wantFrames) {
  let st; try { st = fs.statSync(file); } catch { return null; }
  if (typeof man.bytes !== 'number') {                         // legacy manifest (v1.1): no size, no hash
    let frames; try { frames = probeVideo(file).frames; } catch { return null; }          // cut off: ffprobe cannot read it
    if (!(frames > 0) || (wantFrames !== null && frames !== wantFrames)) return null;
    const full = { ...man, bytes: st.size, sha256: sha256File(file) };
    try { writeFileAtomic(manFile(file), JSON.stringify(full)); } catch { /* best effort: the window is valid either way, the next call tries again */ }
    return full;
  }
  if (st.size !== man.bytes) return null;
  const sig = `${file}|${st.size}|${st.mtimeMs}|${man.sha256}`;
  if (!hashed.has(sig)) { if (sha256File(file) !== man.sha256) return null; hashed.add(sig); }
  return man;
}

export function readWindow(scratch, w) {
  const f = winFile(scratch, w), man = readMan(f);
  if (!man || man.key !== w.key) return null;
  const ok = verified(f, man, man.frames ?? (w.f1 - w.f0));
  return ok ? { file: f, man: ok } : null;
}

/** writes the manifest (atomically). Keeps whatever `man` carries, so a re-check that passes `{ ...old.man, gate }` keeps bytes + sha256. */
export function writeWindow(scratch, w, man) {
  fs.mkdirSync(winDir(scratch), { recursive: true });
  writeFileAtomic(manFile(winFile(scratch, w)), JSON.stringify({ ...man, key: w.key, k: w.k, a: w.a, b: w.b, createdAt: new Date().toISOString() }), { crashAt: 'mid-manifest' });
}

/** the commit protocol (see the header): part file -> final mp4, then the manifest. `man` is the same object writeWindow takes (timing: { seek, shot, write } goes in it). */
export function commitWindow(scratch, w, partFile, man) {
  const file = winFile(scratch, w);
  fsyncFile(partFile);
  const bytes = fs.statSync(partFile).size, sha256 = sha256File(partFile);
  fs.rmSync(manFile(file), { force: true });                   // an older manifest must never vouch for the new file
  renameRetry(partFile, file);
  crashPoint('after-rename');
  writeWindow(scratch, w, { ...man, engine: ENGINE, bytes, sha256 });
}

/** a window that failed its gate: its manifest is removed first (it no longer counts), then the mp4 becomes .failed.mp4 */
export function failWindow(scratch, w) {
  const file = winFile(scratch, w);
  fs.rmSync(manFile(file), { force: true });
  renameRetry(file, file.replace(/\.mp4$/, '.failed.mp4'));
}

/**
 * a cached window can be reused when its gate passed (or its failure was accepted with --gate warn), it was gated with the CURRENT bar, and - when `gated` is
 * asked for - it was gated at all (a window rendered with --gate off is never silently passed by a later --gate on run).
 */
export const reusable = (man, { gated = false, bar = null } = {}) => {
  if (!man) return false;
  if (bar && man.bar && man.bar !== bar) return false;
  if (man.gate?.skipped) return !gated;
  return !!(man.gate?.ok || man.gate?.accepted);
};

/** delete window files whose key is no longer current; returns the removed file names */
export function prune(scratch, wins) {
  const keep = new Set(wins.map((w) => path.basename(winFile(scratch, w), '.mp4'))), gone = [];
  if (!fs.existsSync(winDir(scratch))) return gone;
  for (const f of fs.readdirSync(winDir(scratch))) {
    const base = f.replace(/\.(part|failed)\.mp4$/, '').replace(/\.(mp4|json)$/, '');
    if (!keep.has(base)) { fs.rmSync(path.join(winDir(scratch), f), { force: true }); gone.push(f); }
  }
  return gone;
}

/** newest window of slot k whatever its key (assemble --allow-stale); null when none. A cut-off or altered file never qualifies. */
export function newestWindow(scratch, k) {
  const dir = winDir(scratch);
  if (!fs.existsSync(dir)) return null;
  const hits = fs.readdirSync(dir).filter((f) => f.startsWith(`w${pad(k)}-`) && f.endsWith('.mp4') && !/\.(part|failed)\.mp4$/.test(f))
    .map((f) => path.join(dir, f)).map((file) => { const man = readMan(file); return { file, man: man && verified(file, man, man.frames ?? null) }; }).filter((h) => h.man);
  hits.sort((x, y) => fs.statSync(y.file).mtimeMs - fs.statSync(x.file).mtimeMs);
  return hits[0] ?? null;
}

// ---- measured speed (frames per second of wall clock) per gpu and size, so the next run can print minutes before it starts
const DEFAULT_FPS = { swiftshader: { full: 1.1, preview: 3.5 }, d3d11: { full: 3.3, preview: 8 } };
const readSpeed = () => { try { return JSON.parse(fs.readFileSync(SPEED_FILE, 'utf8')); } catch { return {}; } };

export function recordSpeed(gpu, preview, fps) {
  if (!(fps > 0.2)) return;
  const all = readSpeed(), kind = preview ? 'preview' : 'full', old = all[gpu]?.[kind];
  all[gpu] = { ...(all[gpu] || {}), [kind]: +(old ? 0.6 * old + 0.4 * fps : fps).toFixed(2) };
  try { fs.mkdirSync(path.dirname(SPEED_FILE), { recursive: true }); fs.writeFileSync(SPEED_FILE, JSON.stringify(all)); } catch { /* an estimate only */ }
}

export function estimateMinutes(frames, gpu, preview) {
  const kind = preview ? 'preview' : 'full', fps = readSpeed()[gpu]?.[kind] ?? DEFAULT_FPS[gpu]?.[kind] ?? 1.1;
  return { minutes: frames / fps / 60, fps };
}
