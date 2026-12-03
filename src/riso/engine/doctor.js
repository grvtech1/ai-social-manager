// Phase 3A: report which local tools and paths the riso engine needs.
// No side effects (no spawns, no writes).  Returns a plain frozen object.
// Each field: { ok: boolean, path: string, reason: string }
import fs from 'node:fs';
import path from 'node:path';
import { stripAbsPaths } from '../../core/strip-paths.js';

/**
 * Check a path exists and matches the given type.
 * Returns { ok, path: p, reason } — reason is '' when ok.
 */
function checkPath(p, type) {
  if (!p) return { ok: false, path: '', reason: 'not configured' };
  try {
    const stat = fs.statSync(p);
    if (type === 'file' && !stat.isFile()) return { ok: false, path: p, reason: 'not a file' };
    if (type === 'dir' && !stat.isDirectory()) return { ok: false, path: p, reason: 'not a directory' };
    return { ok: true, path: p, reason: '' };
  } catch (err) {
    // L4: strip abs paths from error messages
    const reason = err.code === 'ENOENT' ? 'not found' : stripAbsPaths(String(err.message));
    return { ok: false, path: p, reason };
  }
}

/**
 * Check whether a command is available on PATH by looking in common locations.
 * Uses process.env.PATH, so injectable by tests via environment.
 */
function findOnPath(name) {
  // L4: on Windows only accept .exe results (not .cmd/.bat which can be trivially planted);
  //     skip relative PATH entries (must be absolute to trust).
  const exts = process.platform === 'win32' ? ['.exe'] : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    // L4: skip relative PATH entries
    if (!path.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch { /* continue */ }
    }
  }
  return null;
}

/**
 * Report the state of all local tools and paths the riso engine needs.
 *
 * @param {{ risoWorkDir?: string, risoLibDir?: string, risoPythonExe?: string }} localToolPaths
 * @returns {Readonly<{ node: {ok,path,reason}, ffmpeg: {ok,path,reason}, python: {ok,path,reason},
 *                      libDir: {ok,path,reason}, risoSrc: {ok,path,reason} }>}
 */
export function risoDoctor({ risoWorkDir = '', risoLibDir = '', risoPythonExe = '' } = {}) {
  // node: this process proves node is running — execPath always points at the binary
  const nodePath = process.execPath || '';
  const node = nodePath
    ? { ok: true, path: nodePath, reason: '' }
    : { ok: false, path: '', reason: 'process.execPath is empty' };

  // ffmpeg: look on PATH
  const ffmpegPath = findOnPath('ffmpeg');
  const ffmpeg = ffmpegPath
    ? { ok: true, path: ffmpegPath, reason: '' }
    : { ok: false, path: '', reason: 'ffmpeg not found on PATH' };

  // python for score.py: risoPythonExe from local-tools
  const python = checkPath(risoPythonExe || null, 'file');

  // lemo lib dir: risoLibDir from local-tools
  const libDir = checkPath(risoLibDir || null, 'dir');

  // _riso source: risoWorkDir/_riso must exist and contain render.mjs
  let risoSrc;
  if (!risoWorkDir) {
    risoSrc = { ok: false, path: '', reason: 'risoWorkDir not configured' };
  } else {
    const srcDir = path.join(risoWorkDir, '_riso');
    const srcCheck = checkPath(srcDir, 'dir');
    if (!srcCheck.ok) {
      risoSrc = srcCheck;
    } else {
      const renderMjs = path.join(srcDir, 'render.mjs');
      const renderCheck = checkPath(renderMjs, 'file');
      risoSrc = renderCheck.ok
        ? { ok: true, path: srcDir, reason: '' }
        : { ok: false, path: srcDir, reason: 'render.mjs not found inside _riso' };
    }
  }

  return Object.freeze({
    node: Object.freeze(node),
    ffmpeg: Object.freeze(ffmpeg),
    python: Object.freeze(python),
    libDir: Object.freeze(libDir),
    risoSrc: Object.freeze(risoSrc),
  });
}
