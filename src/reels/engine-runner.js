// R3-PORT: runs the vendored reel engine as a CHILD PROCESS and decides what its output means (plan sections 2 and 4).
//
// The child is a Chrome-driving program that renders scene code written by agents, so it is treated as untrusted:
//  - Started with node itself (process.execPath), the engine script by full path, an argument ARRAY (never a shell), the engine
//    folder as cwd (not the reel folder), and an allow-listed environment (buildEngineEnv: no API key, token or NODE_OPTIONS).
//  - Every number and path put in the argument list is checked first; options the code does not know are refused, so
//    "--allow-outside-paths", "--no-lint" or a gate switched off can never be passed.
//  - Time is bounded: a timeout is REQUIRED. When it runs out, the job is cancelled, or the child prints more than the output
//    limit, the whole process tree is killed (taskkill /T /F by its full path). We answer only after BOTH the kill command has
//    exited and the child has closed, each bounded by killGraceMs (10 s); a kill command that fails or hangs makes us kill the
//    child directly. So when the promise settles the tree is gone, and the caller can remove the folders the child was using;
//    only a child that cannot be killed at all is given up on after the bound (and then the caller still goes on).
//  - The ONLY output trusted is the last non-empty line `RESULT {json}`, and only when it passes the zod schema
//    (engine-progress.js) AND agrees with how the process ended: its `exit` equals the exit code, ok <=> code ok <=> exit 0, the
//    tool and the reel id are the ones we asked for. Anything else is engine_no_result or engine_bad_result.
//  - A failure code is mapped by THIS FILE's table: our own plain-English words, our own retry decision (only a busy lock and a
//    locked file retry, each after a wait of at least 2 minutes so the queue never loops; low disk does NOT retry). The child's
//    `retryable` flag and its words are not used, except a short, path-free, control-free detail on a few codes.
//  - We never delete a render lock. The engine clears the lock of a dead owner itself (lib/queue.mjs), so a killed child does not
//    block the next run.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { AppError, invalid } from '../core/errors.js';
import { buildEngineEnv } from './engine-config.js';
import { isReelId } from './engine-disk.js';
import { cleanText, createLineSplitter, createProgressTracker, parseResultLine } from './engine-progress.js';

export const ENGINE_DIR = path.resolve(fileURLToPath(new URL('./engine/', import.meta.url)));
export const ENGINE_TOOLS = Object.freeze({ render: 'render.mjs', preview: 'preview.mjs' }); // make.mjs is not allowed until something uses it; preview.mjs = the exact range preview (Slice 1A)
export const RUNNER_LIMITS = Object.freeze({
  maxOutputBytes: 16 * 1024 * 1024, // stdout + stderr together (a real render prints well under 1 MB); more means a runaway or hostile child
  killGraceMs: 10_000, // after the kill, how long we wait for the process to be reaped
  exitGraceMs: 3_000, // after the process exited, how long we wait for its output pipes to close (a stray child can hold them)
  maxTimeoutMs: 6 * 3_600_000,
  stderrKeep: 2_000,
});

// ---- the argument list ----

const OPTION_KEYS = new Set(['out', 'dryRun', 'preview', 'prune', 'gate', 'lockWaitMin', 'range', 'runDir', 'from', 'to']);
const seconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100_000;
const RANGE_TEXT = /^\d+(\.\d+)?:\d+(\.\d+)?$/; // the shape lib/range.mjs reads (seconds a:b); the job resolved and checked it already
const GATES = new Set(['on', 'warn']); // "off" is not allowed: the gate is the quality check
const MAX_ARG_PATH = 500;
const FULL_PATH = process.platform === 'win32' ? /^[A-Za-z]:[\\/]/ : /^\//;

function fullPath(value, label, suffix) {
  const ok = typeof value === 'string' && value.length > 0 && value.length <= MAX_ARG_PATH && !/[\u0000-\u001f\u007f]/.test(value) && FULL_PATH.test(value) && value.toLowerCase().endsWith(suffix);
  if (!ok) throw invalid(`${label} must be a full path that ends in ${suffix}`);
  return value;
}

/**
 * The arguments after the script name, in a fixed order: spec, --reel-id, --gate, [--lock-wait], --out <file> | --dry-run,
 * [--preview], [--prune]. options: { out, dryRun, preview, prune, gate: 'on' | 'warn', lockWaitMin: 0..40 }.
 */
export function buildEngineArgs({ tool, specFile, reelId, options } = {}) {
  if (!Object.hasOwn(ENGINE_TOOLS, tool ?? '')) throw invalid('That reel engine tool is not allowed');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw invalid('The engine options must be an object');
  for (const key of Object.keys(options)) if (!OPTION_KEYS.has(key)) throw invalid(`The engine option "${key.slice(0, 30)}" is not known`);
  for (const key of ['dryRun', 'preview', 'prune']) if (options[key] !== undefined && typeof options[key] !== 'boolean') throw invalid(`The engine option "${key}" must be yes or no`);
  const { out, dryRun = false, preview = false, prune = false, gate = 'on', lockWaitMin } = options;
  if (!GATES.has(gate)) throw invalid('The gate must be "on" or "warn"');
  if (lockWaitMin !== undefined && !(Number.isInteger(lockWaitMin) && lockWaitMin >= 0 && lockWaitMin <= 40)) throw invalid('The lock wait must be a whole number of minutes, 0 to 40');
  if (!isReelId(reelId)) throw invalid('That is not a valid reel id');
  if (tool === 'preview') return previewArgs({ specFile, reelId, gate, lockWaitMin, preview, options });
  if (options.range !== undefined || options.runDir !== undefined) throw invalid('Only the preview tool takes a range and a run folder');
  if ((out !== undefined) === dryRun) throw invalid('Give an output file or ask for a dry run (not both, not neither)');
  if (out !== undefined && tool !== 'render') throw invalid('Only the render tool takes an output file');
  // Slice 1A review fix: a dry run may plan only the windows one part touches (render.mjs --from/--to), so a range preview's disk plan is that part's
  const part = options.from !== undefined || options.to !== undefined;
  if (part && !(dryRun && seconds(options.from) && seconds(options.to) && options.to > options.from)) throw invalid('Only a dry run takes a part, as from < to in seconds');
  return [
    fullPath(specFile, 'The reel spec', '.spec.json'), '--reel-id', reelId, '--gate', gate,
    ...(lockWaitMin === undefined ? [] : ['--lock-wait', String(lockWaitMin)]),
    ...(dryRun ? ['--dry-run', ...(part ? ['--from', String(options.from), '--to', String(options.to)] : [])] : ['--out', fullPath(out, 'The output file', '.mp4')]),
    ...(preview ? ['--preview'] : []), ...(prune ? ['--prune'] : []),
  ];
}

/** The exact range preview (preview.mjs): spec, --reel-id, --gate, [--lock-wait], --range a:b, --run-dir <full path>, [--preview]. No output file, no dry run, no prune. */
function previewArgs({ specFile, reelId, gate, lockWaitMin, preview, options }) {
  const { range, runDir } = options;
  if (['out', 'dryRun', 'prune', 'from', 'to'].some((k) => options[k] !== undefined)) throw invalid('The preview tool takes no output file, dry run, prune or from/to');
  if (typeof range !== 'string' || !RANGE_TEXT.test(range)) throw invalid('The preview range must be start:end in seconds');
  const dirOk = typeof runDir === 'string' && runDir.length > 0 && runDir.length <= MAX_ARG_PATH && !/[\u0000-\u001f\u007f]/.test(runDir) && FULL_PATH.test(runDir);
  if (!dirOk) throw invalid('The preview run folder must be a full path');
  return [
    fullPath(specFile, 'The reel spec', '.spec.json'), '--reel-id', reelId, '--gate', gate,
    ...(lockWaitMin === undefined ? [] : ['--lock-wait', String(lockWaitMin)]),
    '--range', range, '--run-dir', runDir, ...(preview ? ['--preview'] : []),
  ];
}

// ---- the meaning of a failure ----

const num = (v) => Math.round(Number(v));
const word = (v, re) => (typeof v === 'string' && re.test(v) ? v : null);
const withDetail = (text, message) => {
  const d = cleanText(message, 160);
  return d ? `${text} Detail: ${d}` : text;
};
const mins = (ms) => (ms < 120_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : `${Math.round(ms / 60_000)} minutes`);

/** { code, status, message, hint?, wait? } for an engine failure code. `wait` (seconds) is set ONLY for the codes that retry. */
function describe(r) {
  switch (r.code) {
    case 'engine_busy':
      return { code: 'engine_busy', status: 503, wait: 300, message: 'Another reel render is using this PC right now. The app will try again in about 5 minutes.', hint: 'Nothing to do. If it keeps happening, look for a render that is stuck.' };
    case 'disk_low': {
      const drive = word(r.drive, /^[A-Za-z]:[\\/]?$/) ?? 'the drive';
      const have = Number.isFinite(r.freeMB) && Number.isFinite(r.minMB) ? ` (${num(r.freeMB)} MB free, needs ${num(r.minMB)} MB)` : '';
      return { code: 'engine_low_disk', status: 507, message: `Not enough free space on ${drive}${have}. Free some space, then render again.`, hint: 'Free some disk space.' }; // not retried (plan section 2): it would fail again until a person frees space
    }
    case 'file_locked':
      return { code: 'engine_file_locked', status: 503, wait: 120, message: 'A file was in use by another program (often a virus scanner). The app will try again in about 2 minutes.' };
    case 'usage':
    case 'spec_invalid':
      return { code: 'engine_spec_invalid', message: withDetail('The reel engine refused the reel spec or its settings.', r.message), hint: 'Fix the reel spec and try again.' };
    case 'spec_path_outside':
      return { code: 'engine_spec_path_outside', message: 'The reel engine refused a file path in the reel spec because it points outside the reel folder.', hint: 'Keep every file inside the reel folder.' };
    case 'lint_failed': {
      const n = r.lint?.errors;
      return { code: 'engine_lint_failed', message: `The reel does not pass the quality checks${Number.isInteger(n) ? ` (${n} ${n === 1 ? 'error' : 'errors'})` : ''}. Fix the reel spec and render again.` };
    }
    case 'gate_failed': {
      const f = r.failures?.[0];
      const check = word(f?.check, /^[A-Za-z0-9_ -]{1,40}$/);
      const at = typeof f?.t === 'number' ? ` at ${Math.round(f.t * 10) / 10} s` : '';
      return { code: 'engine_gate_failed', message: `A video check failed${at}${check ? ` (${check})` : ''}. The finished windows are kept; fix the scene and render again.` };
    }
    case 'gate_carried':
      return { code: 'engine_gate_failed', message: 'A window that was accepted earlier with only a warning must be fixed before a full render.' };
    case 'render_failed':
      return { code: 'engine_render_failed', message: withDetail('The reel engine could not render a window.', r.message) };
    case 'browser_launch_failed':
      return { code: 'engine_render_failed', message: withDetail('The reel engine could not start Chrome.', r.message), hint: 'Check the Chrome setting of the reel engine.' };
    case 'page_error':
      return { code: 'engine_render_failed', message: withDetail('A scene failed while it was drawn.', r.message) };
    case 'page_network_blocked':
      return { code: 'engine_render_failed', message: 'A scene tried to reach the internet, which is not allowed. Remove web addresses from the scene files.' };
    case 'tool_missing': {
      const name = word(r.tool, /^[A-Za-z0-9 ._-]{1,40}$/);
      const known = name !== null && !Object.hasOwn(ENGINE_TOOLS, name);
      return { code: 'engine_render_failed', message: `A program the reel engine needs was not found${known ? ` (${name})` : ''}. Check the reel engine setup.`, hint: 'Chrome, puppeteer, ffmpeg, python and Rhubarb must be installed.' };
    }
    case 'assemble_missing':
    case 'assemble_failed':
      return { code: 'engine_assemble_failed', message: 'The reel engine could not put the windows together into one video.' };
    case 'mux_failed':
      return { code: 'engine_assemble_failed', message: 'The reel engine could not add the sound to the video.' };
    case 'interrupted':
      return { code: 'engine_interrupted', message: 'The reel engine was stopped before it finished.' };
    case 'internal':
      return { code: 'engine_internal', status: 500, message: withDetail('The reel engine hit an internal error.', r.message) };
    default:
      return { code: 'engine_unknown_result', message: `The reel engine ended with a result this app does not know (${r.code}).` };
  }
}

/** The AppError for a failure RESULT (already checked by the schema). Only a busy lock and a locked file are retryable. */
export function mapEngineFailure(r) {
  const d = describe(r);
  return new AppError(d.code, d.message, {
    status: d.status ?? 422,
    retryable: d.wait !== undefined,
    hint: d.hint ?? null,
    details: { engineCode: r.code, exit: r.exit, ...(d.wait === undefined ? {} : { retryAfterSec: d.wait }) },
  });
}

// ---- the video the engine says it made ----

const bad = (message, details = null) => new AppError('engine_bad_result', message, { status: 502, retryable: false, hint: 'Run the render again. If it keeps happening, check the reel engine copy.', details });
const sameId = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b); // two Windows folder names that differ only by case are the same folder
const samePath = (a, b) => (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/** The video listed in a RESULT must be the file we asked for, a plain file, of the size reported. Returns { file, bytes, sha256 }. */
export function verifyVideoOutput(result, expectedFile, { lstat = fs.lstatSync, kind = 'video' } = {}) {
  const o = result?.outputs?.find((x) => x.kind === kind);
  if (!o) throw bad('The reel engine did not report a video file.');
  if (!samePath(o.path, expectedFile)) throw bad('The reel engine reported a video in an unexpected place.');
  let st;
  try {
    st = lstat(expectedFile);
  } catch {
    throw bad('The video file the reel engine reported is not there.');
  }
  if (!st.isFile() || st.isSymbolicLink() || st.size !== o.bytes) throw bad('The video file does not match what the reel engine reported.');
  return Object.freeze({ file: path.resolve(expectedFile), bytes: o.bytes, sha256: o.sha256 ?? null });
}

// ---- the process ----

const stillRunning = (child) => child.exitCode === null && child.signalCode === null;

/**
 * Kill the child and everything it started. Resolves when the kill is DONE, and never later than `graceMs` (a kill command that
 * hangs must not hold the job). On Windows that is taskkill /T /F by its full path, done when taskkill has exited. When taskkill
 * cannot start, exits with an error (a non-zero code) or runs out of time, the child is killed directly, if it is still running.
 * Other systems have no process tree to ask for: only the child is killed there.
 */
export function killTree(child, _spawn, graceMs) {
  return new Promise((resolve) => {
    const direct = () => {
      if (!stillRunning(child)) return;
      try {
        child.kill('SIGKILL');
      } catch { /* already gone */ }
    };
    if (!child.pid) return resolve();
    if (process.platform !== 'win32') {
      direct();
      return resolve();
    }
    let killer = null; // the kill command
    let timer = null;
    let done = false;
    const end = (kill) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (kill) direct();
      resolve();
    };
    timer = setTimeout(() => {
      try {
        killer?.kill();
      } catch { /* already gone */ }
      end(true);
    }, graceMs);
    try {
      const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      killer = _spawn(exe, ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => end(true));
      killer.once('exit', (code) => end(code !== 0));
    } catch {
      end(true);
    }
  });
}

const spawnFailed = (err) => new AppError('engine_spawn_failed', 'The reel engine could not be started.', { status: 500, retryable: false, hint: 'Check that Node.js and the engine folder are complete.', details: { errno: String(err?.code ?? 'error').slice(0, 20) } });

function noResult({ exitInfo, progress, stderr }) {
  const how = exitInfo?.code === null || exitInfo?.code === undefined ? 'it was stopped by the system' : `exit code ${exitInfo.code}`;
  return new AppError('engine_no_result', `The reel engine stopped without an answer (${how}). It was probably closed or ran out of memory.`, {
    status: 502, retryable: false, hint: 'Close other programs and run the render again.', details: { exit: exitInfo?.code ?? null, tail: progress.tail().slice(-8), stderr: cleanText(stderr, 300) },
  });
}

const WHY = { too_long: 'was too long', not_ascii: 'had characters it should not have', not_json: 'was not valid', schema: 'did not have the expected shape' };

/** What the ended process means: the success value, or a thrown AppError. */
function interpret({ last, exitInfo, tool, reelId, progress, stderr }) {
  const parsed = last === null ? { ok: false, reason: 'missing' } : last.truncated ? { ok: false, reason: last.text.startsWith('RESULT ') ? 'too_long' : 'missing' } : parseResultLine(last.text);
  if (exitInfo?.code === null || exitInfo?.code === undefined || (!parsed.ok && parsed.reason === 'missing')) throw noResult({ exitInfo, progress, stderr });
  if (!parsed.ok) throw bad(`The reel engine's final answer ${WHY[parsed.reason]}, so it cannot be trusted.`, { reason: parsed.reason, fields: parsed.fields ?? null, exit: exitInfo.code });
  const r = parsed.result;
  if (r.exit !== exitInfo.code) throw bad(`The reel engine's answer does not match how it ended (exit code ${exitInfo.code}), so it cannot be trusted.`);
  if (r.ok !== (r.code === 'ok') || r.ok !== (r.exit === 0)) throw bad("The reel engine's answer contradicts itself, so it cannot be trusted.");
  if (!r.ok) throw mapEngineFailure(r);
  if (r.tool !== tool || (r.reelId !== undefined && !sameId(r.reelId, reelId))) throw bad('The reel engine answered for another tool or reel, so the answer cannot be trusted.');
  return Object.freeze({ result: r, exitCode: exitInfo.code, progress: progress.snapshot(), tail: progress.tail() });
}

/**
 * Run one engine tool to its end. Resolves { result, exitCode, progress, tail } for an ok RESULT; rejects with an AppError for
 * everything else, or with signal.reason when the signal aborts. `timeoutMs` is required (1 ms to 6 h). `log(message, data, level)`
 * receives the progress events. After a stop (timeout, abort, too much output) the promise settles once the kill command has exited
 * and the child has closed, at most 2 x killGraceMs later; until then the child tree may still be dying.
 */
export function runEngine({ tool = 'render', specFile, reelId, options, config, timeoutMs, signal, log = () => {}, engineDir = ENGINE_DIR, baseEnv = process.env, limits = {}, _spawn = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const L = { ...RUNNER_LIMITS, ...limits };
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > L.maxTimeoutMs) throw invalid('The engine time limit must be a whole number of milliseconds, at most 6 hours');
    const args = buildEngineArgs({ tool, specFile, reelId, options });
    signal?.throwIfAborted();
    const script = path.join(engineDir, ENGINE_TOOLS[tool]);
    if (!fs.existsSync(script)) throw new AppError('engine_missing', 'The reel engine files are missing from this copy of the app.', { status: 500, retryable: false, hint: 'Copy the engine into src/reels/engine again (see VENDOR.md).' });
    // A new, plain object for every start: buildEngineEnv returns a frozen one, and node adds NODE_V8_COVERAGE to the env object
    // it is given when the parent has that variable (coverage runs), which throws on a frozen object.
    const env = { ...buildEngineEnv(config, baseEnv) };

    let child;
    try {
      child = behind(_spawn(process.execPath, [script, ...args], { cwd: engineDir, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch (err) {
      throw spawnFailed(err);
    }

    const progress = createProgressTracker({ log });
    const outDecoder = new StringDecoder('utf8');
    const errDecoder = new StringDecoder('utf8');
    const state = { stop: null, spawnErr: null, exitInfo: null, settled: false, bytes: 0, last: null, stderr: '' };
    let timeoutTimer = null;
    let killTimer = null;
    let exitTimer = null;
    const splitter = createLineSplitter({
      onLine: (text, meta) => {
        if (text.trim() !== '') state.last = { text: text.trimEnd(), truncated: meta.truncated };
        progress.line(text, meta);
      },
    });

    const answer = () => {
      if (state.spawnErr) throw spawnFailed(state.spawnErr);
      if (state.stop === 'abort') throw signal?.reason ?? state.sinkError ?? new Error('aborted');
      if (state.stop === 'timeout') throw new AppError('engine_timeout', `The reel engine did not finish within ${mins(timeoutMs)}, so it was stopped.`, { status: 504, retryable: false, hint: 'A very large or broken scene can cause this. Check the scene files.' });
      if (state.stop === 'flood') throw new AppError('engine_output_flood', 'The reel engine printed far too much text, so it was stopped.', { status: 502, retryable: false, hint: 'Check the scene files for a loop that prints.' });
      return interpret({ last: state.last, exitInfo: state.exitInfo, tool, reelId, progress, stderr: state.stderr });
    };

    const onAbort = () => stop('abort');
    // After a stop the run ends only when BOTH the kill command has finished (killTree, bounded) and the child has closed (or its
    // pipes were given up on, or the hard limit in stop() ran out). `closed` is set once the end of the child is known.
    let killPending = false;
    let closed = false;
    function settle() {
      closed = true;
      if (!killPending) finish();
    }
    function finish() {
      if (state.settled) return;
      state.settled = true;
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
      clearTimeout(exitTimer);
      signal?.removeEventListener('abort', onAbort);
      for (const s of [child.stdout, child.stderr]) {
        try {
          s.destroy();
        } catch { /* already closed */ }
      }
      try {
        splitter.end(); // the last line goes to the log too: it must not throw out of this close listener either
      } catch { /* the answer below decides */ }
      try {
        resolve(answer());
      } catch (e) {
        reject(e);
      }
    }
    function stop(reason) {
      if (state.stop || state.settled) return;
      state.stop = reason;
      killPending = true;
      killTree(child, _spawn, L.killGraceMs).then(() => {
        killPending = false;
        if (closed) finish();
      });
      killTimer = setTimeout(finish, L.killGraceMs * 2); // the kill command (one grace time at most), then the child's close (one more): nothing holds the job for ever
    }

    // The sink writes to the job log (a database write that the job's fence can refuse). An error thrown here would be an uncaught
    // exception inside the child's data listener, which ends the whole app. So it never escapes: the run is stopped instead and the
    // error is what the run rejects with (unless the signal has its own reason, e.g. a cancel).
    const onData = (decoder, sink) => (chunk) => {
      if (state.settled || state.stop) return;
      state.bytes += chunk.length;
      if (state.bytes > L.maxOutputBytes) return stop('flood');
      try {
        sink(decoder.write(chunk));
      } catch (err) {
        state.sinkError = err;
        stop('abort');
      }
    };
    child.stdout.on('data', onData(outDecoder, (text) => splitter.push(text)));
    child.stderr.on('data', onData(errDecoder, (text) => { state.stderr = (state.stderr + text).slice(-L.stderrKeep); }));
    for (const s of [child.stdout, child.stderr]) s.on('error', () => {});
    child.on('error', (e) => {
      if (child.pid !== undefined) return; // a failed kill, not a failed start
      state.spawnErr = e;
      finish();
    });
    child.once('exit', (code, sig) => {
      state.exitInfo = { code, signal: sig };
      if (!state.settled) exitTimer = setTimeout(settle, L.exitGraceMs);
    });
    child.once('close', (code, sig) => {
      state.exitInfo = { code, signal: sig };
      settle();
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    timeoutTimer = setTimeout(() => stop('timeout'), timeoutMs);
  });
}
