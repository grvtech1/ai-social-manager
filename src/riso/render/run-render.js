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
import { behind } from '../../core/priority.js';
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
 * Operating-system variables every riso child may see: system folders and the user's profile folders.
 * They hold locations, not secrets, and the tools need them: python finds its user site (scipy) through
 * APPDATA, headless Chrome finds its browser cache through USERPROFILE / LOCALAPPDATA. Anything else in
 * the app's environment (tokens, keys) never reaches a child.
 */
const SYSTEM_ENV_KEYS = Object.freeze([
  'PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'TEMP', 'TMP',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'USERNAME',
  'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
]);

/** The base env for every riso child: SYSTEM_ENV_KEYS that are set + python flags. */
export function baseChildEnv() {
  const env = {};
  for (const key of SYSTEM_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  // Python safety flags (env-based equivalents of -B -X utf8)
  return { ...env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' };
}

/**
 * Returns the env object for the child process.
 * M2: minimal env — never spread process.env to avoid leaking host credentials/tokens (see baseChildEnv).
 * L9: expose RISO_SCRATCH and RISO_JOB_ID so the render child can claim its lock.
 * @param {{ packDir: string, reelDir: string, stageDir: string, lemoLibDir?: string, risoScratch?: string, jobId?: string, extraEnv?: object }} opts
 * @returns {Record<string, string>}
 */
export function buildRenderEnv({ packDir, reelDir, stageDir, lemoLibDir = '', risoScratch = '', jobId = '', extraEnv = {} } = {}) {
  return {
    ...baseChildEnv(),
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

const CHILD_OUTPUT_CAP = 256 * 1024;

/**
 * Run one riso child step (sync, timeline, score, mux, ...) and wait for it.
 * On cancel (signal) or timeout the WHOLE process tree is killed (mux.mjs starts ffmpeg; a plain
 * execFile signal would leave it running). shell: false, windowsHide: true.
 * Resolves { stdout, stderr } (each capped, abs paths stripped) on exit 0.
 * Rejects with code riso_child_cancelled | riso_child_timeout | riso_child_failed.
 *
 * @param {string} exe
 * @param {string[]} args
 * @param {{ cwd: string, env: object, timeoutMs: number, signal?: AbortSignal, onLine?: (line: string) => void }} opts
 */
export function runChild(exe, args, { cwd, env, timeoutMs, signal, onLine = () => {} }) {
  return new Promise((resolve, reject) => {
    const fail = (code, msg) => reject(Object.assign(new Error(stripAbsPaths(msg).slice(0, 500)), { code }));
    if (signal?.aborted) { fail('riso_child_cancelled', 'Cancelled before start.'); return; }
    let child;
    try {
      child = behind(spawn(exe, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch (err) { fail('riso_child_failed', `Could not start: ${err.message}`); return; }

    const out = { stdout: '', stderr: '' };
    let pending = '';
    let stopped = null; // 'cancelled' | 'timeout' once we kill it
    const keep = (key, chunk) => {
      const s = chunk.toString('utf8');
      if (out[key].length < CHILD_OUTPUT_CAP) out[key] += s.slice(0, CHILD_OUTPUT_CAP - out[key].length);
      if (key === 'stdout') {
        pending += s;
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        for (const line of lines) onLine(line);
      }
    };
    child.stdout.on('data', (c) => keep('stdout', c));
    child.stderr.on('data', (c) => keep('stderr', c));
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});

    const stop = (why) => { if (stopped) return; stopped = why; killTree(child); };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    const onAbort = () => stop('cancelled');
    signal?.addEventListener('abort', onAbort, { once: true });

    child.once('error', (err) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fail('riso_child_failed', `Could not start: ${err.message}`); });
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (pending) onLine(pending);
      if (stopped === 'cancelled') { fail('riso_child_cancelled', 'Cancelled.'); return; }
      if (stopped === 'timeout') { fail('riso_child_timeout', `Stopped after ${Math.round(timeoutMs / 1000)} s (time limit).`); return; }
      if (code !== 0) { fail('riso_child_failed', `Exit ${code}: ${out.stderr.slice(-400) || out.stdout.slice(-400)}`); return; }
      resolve({ stdout: stripAbsPaths(out.stdout), stderr: stripAbsPaths(out.stderr) });
    });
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
      child = behind(spawn(process.execPath, args, {
        cwd: stageDir,           // render.mjs uses __dirname-relative imports; cwd = stageDir
        env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }));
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
