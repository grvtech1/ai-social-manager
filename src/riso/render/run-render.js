// Spawn riso render.mjs from a stageDir — the STAGE copy, never the pack directly.
//
// Real contract (render.mjs lines 2 and 38):
//   node render.mjs <out dir> [workers] [--segments-only] [--progress]
//   Workers default 3; drop to 1 when free disk < 5 GB (blank-frame risk).
//
// Security:
//   - script = path.join(stageDir, 'render.mjs') — absolute, shell: false, windowsHide: true.
//   - cwd = stageDir so relative imports in render.mjs resolve correctly.
//   - Python flags: PYTHONDONTWRITEBYTECODE + PYTHONUTF8 (env-equivalent of -B -X utf8).
//   - On abort/timeout: kill entire process tree via taskkill /T /F on Windows.
//   - stdout/stderr lines are stripped of absolute paths before logging.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { stripAbsPaths } from '../../core/strip-paths.js';
import { freeMBOf } from '../../reels/engine-disk.js';

const RENDER_SCRIPT = 'render.mjs';
const DEFAULT_WORKERS = 3;
const LOW_DISK_WORKERS = 1;      // drop to 1 worker when free disk < LOW_DISK_THRESHOLD_MB
const LOW_DISK_THRESHOLD_MB = 5 * 1024; // 5 GB

/**
 * Choose the number of render workers based on free disk space on scratchDir's drive.
 * Returns DEFAULT_WORKERS (3) normally, LOW_DISK_WORKERS (1) when disk < 5 GB.
 * @param {string} scratchDir
 * @param {{ _freeMBOf?: function }} opts
 * @returns {number}
 */
export function chooseWorkers(scratchDir, { _freeMBOf = freeMBOf } = {}) {
  try {
    const free = _freeMBOf(scratchDir);
    return free < LOW_DISK_THRESHOLD_MB ? LOW_DISK_WORKERS : DEFAULT_WORKERS;
  } catch {
    return LOW_DISK_WORKERS; // safe fallback on unreadable drive
  }
}

/**
 * Returns the argv for the child process (not including process.execPath).
 * @param {string} stageDir   resolved absolute path to the stage copy of the engine
 * @param {string} outDir     resolved absolute output directory (gets seg*.mp4 + segments.txt)
 * @param {number} workers    number of Playwright workers (1 or 3)
 * @returns {string[]}
 */
export function buildRenderArgs(stageDir, outDir, workers = DEFAULT_WORKERS) {
  return [
    path.join(stageDir, RENDER_SCRIPT),
    outDir,
    String(workers),
    '--segments-only',
    '--progress',
  ];
}

/**
 * Returns the env object for the child process.
 * M2: minimal env — never spread process.env to avoid leaking host credentials/tokens.
 * L9: expose RISO_SCRATCH and RISO_JOB_ID so the render child can claim its lock.
 * @param {{ packDir: string, reelDir: string, stageDir: string, lemoLibDir?: string, risoScratch?: string, jobId?: string, extraEnv?: object }} opts
 * @returns {Record<string, string>}
 */
export function buildRenderEnv({ packDir, reelDir, stageDir, lemoLibDir = '', risoScratch = '', jobId = '', extraEnv = {} } = {}) {
  return {
    // Minimal OS env required for Node and native executables on Windows
    PATH: process.env.PATH ?? '',
    SYSTEMROOT: process.env.SYSTEMROOT ?? process.env.SystemRoot ?? '',
    SystemRoot: process.env.SystemRoot ?? process.env.SYSTEMROOT ?? '',
    TEMP: process.env.TEMP ?? process.env.TMP ?? '',
    TMP: process.env.TMP ?? process.env.TEMP ?? '',
    // Python safety flags (env-based equivalents of -B -X utf8)
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
    // Riso-specific paths
    RISO_PACK_DIR: packDir,
    RISO_REEL_DIR: reelDir,
    RISO_STAGE_DIR: stageDir,
    // L9: job identity for the render child (lock owner)
    ...(risoScratch ? { RISO_SCRATCH: risoScratch } : {}),
    ...(jobId ? { RISO_JOB_ID: jobId } : {}),
    // LIB for the render engine (render.mjs uses process.env.LIB)
    ...(lemoLibDir ? { LIB: lemoLibDir } : {}),
    ...extraEnv,
  };
}

/**
 * Kill the child and all its children.
 * On Windows: taskkill /T /F. On other platforms: child.kill('SIGKILL').
 * Resolves when the kill is done (up to graceMs).
 */
function killTree(child, graceMs = 10_000) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) { resolve(); return; }
    if (process.platform === 'win32') {
      const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const killer = spawn(exe, ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
      const timeout = setTimeout(() => { killer.kill(); child.kill('SIGKILL'); resolve(); }, graceMs);
      killer.once('exit', () => { clearTimeout(timeout); resolve(); });
      killer.once('error', () => { child.kill('SIGKILL'); resolve(); });
    } else {
      child.kill('SIGKILL');
      resolve();
    }
  });
}

/**
 * Run riso render.mjs from stageDir.
 * Resolves { exitCode, lines } on exit; rejects if spawn itself fails.
 *
 * @param {{ stageDir, outDir, packDir, reelDir, lemoLibDir, workers, signal, onLine }} opts
 * @returns {Promise<{ exitCode: number|null, lines: string[] }>}
 */
export function runRender({ stageDir, outDir, packDir, reelDir, lemoLibDir, workers, signal, risoScratch = '', jobId = '', onLine = () => {} }) {
  return new Promise((resolve, reject) => {
    const args = buildRenderArgs(stageDir, outDir, workers ?? DEFAULT_WORKERS);
    const env = buildRenderEnv({ packDir, reelDir, stageDir, lemoLibDir, risoScratch, jobId });
    let child;
    try {
      child = spawn(process.execPath, args, {
        cwd: stageDir,           // render.mjs uses __dirname-relative imports; cwd = stageDir
        env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(err);
      return;
    }
    const lines = [];
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const raw = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        const safe = stripAbsPaths(raw).slice(0, 2000);
        lines.push(safe);
        onLine(safe);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    const onAbort = () => { killTree(child).then(() => {}); };
    if (signal) {
      if (signal.aborted) { onAbort(); }
      else { signal.addEventListener('abort', onAbort, { once: true }); }
    }

    child.once('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.once('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (buf) { const safe = stripAbsPaths(buf).slice(0, 2000); lines.push(safe); onLine(safe); buf = ''; }
      resolve({ exitCode: code, lines });
    });
  });
}
