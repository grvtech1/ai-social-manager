// Phase 4: Build a contact sheet from still images using ffmpeg's tile filter.
// Replaces the PIL-based sheet.py (plan §4.5: "sheet = ffmpeg tile filter (drops PIL)").
// Also exports stageTreeSha for stage-changed detection.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { baseChildEnv } from '../render/run-render.js';

const execFileAsync = promisify(execFile);

/** Glob-sort still images in a directory (JPG/JPEG/PNG, sorted by name). */
function listStills(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /\.(jpg|jpeg|png)$/i.test(f))
    .sort()
    .map((f) => path.join(dir, f));
}

/**
 * Build a contact sheet from all stills in `stillsDir` using ffmpeg's tile filter.
 * Layout: 6 columns, as many rows as needed, stills 360 px wide. Output: sheet.jpg, near-lossless (-q:v 2).
 *
 * @param {string} stillsDir  - directory containing the still images
 * @param {string} sheetPath  - output file path (must end in .jpg)
 * @param {object} [opts]
 * @param {string} [opts.ffmpegExe='ffmpeg'] - path to ffmpeg
 * @param {number} [opts.cols=6]             - number of columns
 * @param {number} [opts.quality=2]          - ffmpeg -q:v (2–31, lower = better)
 * @returns {Promise<{ sheetPath: string, count: number }>}
 */
export async function buildSheet(stillsDir, sheetPath, opts = {}) {
  const { ffmpegExe = 'ffmpeg', cols = 6, quality = 2 } = opts;
  const stills = listStills(stillsDir);
  if (stills.length === 0) throw new Error(`No stills found in ${stillsDir}`);

  fs.mkdirSync(path.dirname(sheetPath), { recursive: true });

  // Build a glob pattern for ffmpeg (sorted filenames in one directory)
  // Use concat demuxer: write a list file for ffmpeg
  const listFile = `${sheetPath}.list.txt`;
  const lines = stills.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n');
  fs.writeFileSync(listFile, lines + '\n', 'utf8');

  try {
    await execFileAsync(ffmpegExe, [
      '-y',
      '-f', 'concat',
      '-safe', '0',
      '-i', listFile,
      // tile needs a real row count (ffmpeg refuses "x0"); stills are shrunk to 360 px wide so the sheet stays viewable.
      '-vf', `scale=360:-2,tile=${cols}x${Math.ceil(stills.length / cols)}:padding=6:color=white`,
      '-frames:v', '1',
      '-q:v', String(quality),
      sheetPath,
    ], {
      env: baseChildEnv(),
      timeout: 60_000,
      windowsHide: true,
      maxBuffer: 256 * 1024,
    });
  } finally {
    try { fs.unlinkSync(listFile); } catch { /* ok */ }
  }

  return Object.freeze({ sheetPath, count: stills.length });
}

/**
 * Compute a stable SHA-256 over all files in the stage directory.
 * Used to detect when scenes change after a still sheet was accepted.
 *
 * Returns a 64-char hex string. Returns a consistent "empty" sha for missing/empty dirs.
 */
export function stageTreeSha(stageDir) {
  const entries = [];
  _walk(stageDir, stageDir, entries);
  entries.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const payload = entries.map((e) => `${e.sha256}  ${e.rel}\n`).join('');
  return crypto.createHash('sha256').update(payload || 'empty', 'utf8').digest('hex');
}

function _walk(dir, base, entries) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (stat.isSymbolicLink()) continue; // skip links for safety
    if (stat.isDirectory()) {
      _walk(full, base, entries);
    } else if (stat.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      const buf = fs.readFileSync(full);
      entries.push({ rel, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
    }
  }
}
