// Spawn riso render.mjs from a stageDir — the STAGE copy, not the pack.
//
// Security notes:
//   - script is `path.join(stageDir, 'render.mjs')` — absolute, shell: false.
//   - Python flags: -E -B -X utf8 (passed via PYTHONUTF8 env + PYTHONDONTWRITEBYTECODE + PYTHONNOUSERSITE).
//     NOT -I (isolate) since we need site packages; NOT -s (no user site) explicitly — -E covers it.
//   - On abort/timeout: kill entire process tree via taskkill /T /F on Windows.
//   - stdout/stderr lines are stripped of absolute paths before logging.
//   - Shell is NEVER used (shell: false always).
//
// Exported pure helpers (buildRenderArgs, buildRenderEnv) are separated for unit tests.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { stripAbsPaths } from '../../core/strip-paths.js';

const RENDER_SCRIPT = 'render.mjs';

/**
 * Returns the argv for the child process (not including process.execPath).
 * @param {string} stageDir   resolved absolute path to the stage copy of the engine
 * @returns {string[]}
 */
export function buildRenderArgs(stageDir) {
  return [
    path.join(stageDir, RENDER_SCRIPT),
    '--segments-only',
  ];
}

/**
 * Returns the env object for the child process.
 * @param {{ packDir: string, reelDir: string, stageDir: string, extraEnv?: object }} opts
 * @returns {Record<string, string>}
 */
export function buildRenderEnv({ packDir, reelDir, stageDir, extraEnv = {} } = {}) {
  return {
    ...process.env,
    // Riso-specific paths
    RISO_PACK_DIR: packDir,
    RISO_REEL_DIR: reelDir,
    RISO_STAGE_DIR: stageDir,
    // Python safety flags (env-based equivalents of -E -B -X utf8)
    PYTHONDONTWRITEBYTECODE: '1',   // -B: no .pyc files
    PYTHONUTF8: '1',                // -X utf8
    // No PYTHONNOUSERSITE override: -E implies it; don't break site packages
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
 * Run riso render.mjs from stageDir. Resolves { exitCode, lines } on exit.
 * Rejects if the spawn itself fails. Caller is responsible for the job timeout.
 *
 * @param {{ stageDir: string, packDir: string, reelDir: string, signal?: AbortSignal, onLine?: (line: string) => void }} opts
 * @returns {Promise<{ exitCode: number|null, lines: string[] }>}
 */
export function runRender({ stageDir, packDir, reelDir, signal, onLine = () => {} }) {
  return new Promise((resolve, reject) => {
    const args = buildRenderArgs(stageDir);
    const env = buildRenderEnv({ packDir, reelDir, stageDir });
    let child;
    try {
      child = spawn(process.execPath, args, {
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
