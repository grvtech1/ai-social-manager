// result.mjs - the machine-readable RESULT line (F5). Every tool (make, render, lint-spec, assemble, lock-status --json, gpu-test, doctor) ends its stdout with
//   RESULT {one line of JSON}        (ASCII only: non-ASCII is written as \uXXXX; at most 8 KB: long arrays are cut and "truncated":true is set)
// as the LAST non-empty line. It is written with process.stdout.write(line, callback) and the process exits only in that callback, so a Windows pipe cannot lose it.
// A tool that is killed (power loss, taskkill /F) leaves no RESULT line: that is the signal. Any other exit (a throw, process.exit(n) inside a library, Ctrl+C)
// is caught by the exit hook, which writes `internal` / `interrupted` / `disk_low` with writeSync.
// CODES[code].exit[tool] is the process exit code of that tool ('lint' = lint-spec.mjs); a missing tool means "this tool never reports this code".
import fs from 'node:fs';
import path from 'node:path';
import { sha256File } from './fsx.mjs';

const same = (n) => ({ lint: n, render: n, assemble: n, make: n });
export const CODES = Object.freeze({
  ok:                    { exit: same(0), retryable: false },
  usage:                 { exit: { lint: 2, render: 1, assemble: 1, make: 2 }, retryable: false },
  spec_invalid:          { exit: { lint: 2, render: 1, assemble: 1, make: 2 }, retryable: false },
  spec_path_outside:     { exit: { lint: 2, render: 1, assemble: 1, make: 2 }, retryable: false },
  lint_failed:           { exit: { lint: 1, render: 4, make: 10 }, retryable: false },
  render_failed:         { exit: { render: 1, make: 20 }, retryable: false },
  browser_launch_failed: { exit: { render: 1, make: 20 }, retryable: false },
  page_error:            { exit: { render: 1, make: 20 }, retryable: false },
  page_network_blocked:  { exit: { render: 1, make: 20 }, retryable: false },
  tool_missing:          { exit: { render: 1, make: 20 }, retryable: false },
  gate_failed:           { exit: { render: 5, make: 21 }, retryable: false },
  gate_carried:          { exit: { render: 5, make: 21 }, retryable: false },
  assemble_missing:      { exit: { assemble: 1, make: 30 }, retryable: false },
  assemble_failed:       { exit: { assemble: 1, make: 30 }, retryable: false },
  mux_failed:            { exit: { make: 40 }, retryable: false },
  review_flags:          { exit: { make: 50 }, retryable: false },
  qc2_flags:             { exit: { make: 60, 'pace-check': 1 }, retryable: false },     // v1.3: a v2 gate failed or a measuring tool crashed (make reports it only with --strict-qc)
  disk_low:              { exit: { render: 3, assemble: 3, make: 3 }, retryable: true },
  engine_busy:           { exit: same(75), retryable: true },          // lock or fx-lock wait timed out ("75 everywhere" in F5; the table shows - for lint / assemble)
  file_locked:           { exit: { render: 1, assemble: 1, make: 20 }, retryable: true },
  gpu_unverified:        { exit: { 'gpu-test': 1 }, retryable: false },   // gpu-test --check: this machine has no matching verdict (the only tool that reports it)
  interrupted:           { exit: same(130), retryable: false },
  internal:              { exit: same(1), retryable: false },
});

export class EngineError extends Error {
  /** @param {string} code a key of CODES  @param {string} message  @param {object} [details] extra RESULT fields (holder, waitedMin, windows, ...) */
  constructor(code, message, details = {}) { super(message); this.name = 'EngineError'; this.code = code; this.details = details; }
}

const COLUMN = { 'lint-spec': 'lint' };                                  // the tool name in RESULT -> its column in CODES
/** the exit code of `tool` for `code`; a tool without its own column (gpu-test, doctor, lock-status) uses the render column; unknown = 1 */
export function exitFor(tool, code) {
  const row = CODES[code] ?? CODES.internal, ex = row.exit;
  return ex[COLUMN[tool] ?? tool] ?? ex.render ?? ex['gpu-test'] ?? 1;
}
/** a bug of ours (not an expected failure): becomes `internal`, everything else falls back to `fallback` */
export const isBug = (e) => e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError;
/** keep an EngineError as it is; a programming error stays internal; any other Error becomes an EngineError(fallback, its message) */
export function asEngineError(e, fallback) {
  if (e instanceof EngineError) return e;
  return new EngineError(isBug(e) ? 'internal' : fallback, e?.message ?? String(e));
}

/** one entry of RESULT.outputs: { kind, path, bytes, sha256 } of a finished file. `known` = { bytes, sha256 } when the tool that wrote the file already measured it (assemble, mux): no second hash */
export function fileOutput(kind, file, known = null) {
  const p = path.resolve(file);
  return known?.sha256 && known?.bytes >= 0 ? { kind, path: p, bytes: known.bytes, sha256: known.sha256 } : { kind, path: p, bytes: fs.statSync(p).size, sha256: sha256File(p) };
}
/** the line mux.mjs prints when its output is final: "mux output: bytes=N sha256=H" -> { bytes, sha256 } or null */
export function parseMuxOutput(text) {
  const m = /^mux output: bytes=(\d+) sha256=([0-9a-f]{64})\s*$/m.exec(String(text ?? ''));
  return m ? { bytes: Number(m[1]), sha256: m[2] } : null;
}
/** RESULT warnings for a spec loaded with --allow-outside-paths: package A's loadSpec lists the path errors it let through in S.pathIssues [{ field, path, reason }] */
export const specWarnings = (S) => (S?.pathIssues || []).map((i) => ({ code: 'spec_path_outside', msg: typeof i === 'string' ? i : `${i.field ?? 'path'}: ${i.path ?? ''} (${i.reason ?? 'outside the spec folder'})` }));

/** what a failed assembleWindows means: a missing / stale / corrupt window is assemble_missing, anything else assemble_failed (an EngineError from the lib is kept) */
export const assembleError = (e) => asEngineError(e, /missing or stale/.test(e?.message ?? '') ? 'assemble_missing' : 'assemble_failed');

// ---- the line
const MAX_BYTES = 8192;
const ascii = (s) => s.replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
function cut(v, maxArr, maxStr, hit) {
  if (typeof v === 'string') return v.length > maxStr ? (hit.v = true, v.slice(0, maxStr) + '...') : v;
  if (Array.isArray(v)) { if (v.length > maxArr) hit.v = true; return v.slice(0, maxArr).map((x) => cut(x, maxArr, maxStr, hit)); }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x, maxArr, maxStr, hit)]));
  return v;
}
/** `RESULT {json}\n` for obj: ASCII only, at most 8 KB (long arrays and strings are cut step by step; the first fields stay) */
export function formatResult(obj) {
  let json = ascii(JSON.stringify(obj));
  if (json.length > MAX_BYTES) {
    for (const [arr, str] of [[50, 500], [10, 200], [3, 100], [0, 60]]) {
      const hit = { v: false };
      json = ascii(JSON.stringify({ ...cut(obj, arr, str, hit), truncated: true }));
      if (json.length <= MAX_BYTES) break;
    }
    if (json.length > MAX_BYTES) json = ascii(JSON.stringify({ v: obj.v, tool: obj.tool, ok: obj.ok, code: obj.code, exit: obj.exit, retryable: obj.retryable, message: String(obj.message ?? '').slice(0, 200), truncated: true }));
  }
  return `RESULT ${json}\n`;
}

let emitted = false;
/** emitResult(obj): async, writes the last stdout line `RESULT {json}` and resolves when it is flushed */
export function emitResult(obj) {
  emitted = true;
  const line = formatResult(obj);
  return new Promise((resolve) => { try { process.stdout.write(line, () => resolve()); } catch { resolve(); } });
}

/** parseResult(text): the object of the last `RESULT ` line of a stdout text, or null (none, or not valid JSON) */
export function parseResult(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('RESULT ')) continue;
    try { return JSON.parse(lines[i].slice(7)); } catch { return null; }
  }
  return null;
}

// ---- runMain
let hooked = false;
function hookExit(tool, t0) {
  if (hooked) return; hooked = true;
  process.stdout.on('error', () => {});                                        // a closed pipe must not turn into a crash that hides the exit code
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(sig, () => process.exit(130));   // signals skip 'exit' handlers unless we exit ourselves
  process.on('exit', (exit) => {
    if (emitted || exit === 0) return;
    const code = exit === 130 ? 'interrupted' : exit === 3 ? 'disk_low' : 'internal';       // lib/paths.mjs requireFreeSpace() exits 3 by itself
    const line = formatResult({ v: 1, tool, ok: false, code, exit, retryable: CODES[code].retryable, message: `the process exited with code ${exit} before the tool wrote its RESULT`, secs: +((Date.now() - t0) / 1000).toFixed(1) });
    try { fs.writeSync(1, line); } catch { /* the pipe is gone */ }
  });
}
const flushStderr = () => new Promise((resolve) => { try { process.stderr.write('', () => resolve()); } catch { resolve(); } });

// ---- a failure while the tool is still LOADING (before runMain starts): fix round 1, Sonnet M1.
// Every tool imports lib/paths.mjs (and through it the settings file and the REEL_* variables) before it can call runMain, so a bad settings file used to end with a stack trace
// and no RESULT line - which breaks "a missing RESULT means the process was killed". This module is imported before paths.mjs runs, so for the tools that own a RESULT line it
// registers a handler that turns an import-time throw into `RESULT {code}` (an EngineError keeps its code, e.g. usage; anything else is internal). runMain removes it again.
const BOOT_TOOLS = { 'render.mjs': 'render', 'make.mjs': 'make', 'lint-spec.mjs': 'lint-spec', 'assemble.mjs': 'assemble', 'lock-status.mjs': 'lock-status', 'gpu-test.mjs': 'gpu-test', 'preview.mjs': 'preview' };
const bootTool = BOOT_TOOLS[path.basename(process.argv[1] ?? '')];
function onBootFailure(e) {
  const ee = e instanceof EngineError ? e : new EngineError('internal', e?.message ?? String(e));
  const code = CODES[ee.code] ? ee.code : 'internal', exit = exitFor(bootTool, code);
  console.error('FAIL', ee.message);
  if (!(e instanceof EngineError) && e?.stack) console.error(e.stack);
  const { message: _m, ...rest } = ee.details || {};
  try { fs.writeSync(1, formatResult({ v: 1, tool: bootTool, ok: false, code, exit, retryable: CODES[code].retryable, message: ee.message, ...rest, secs: 0, warnings: [] })); } catch { /* the pipe is gone */ }
  process.exit(exit);
}
if (bootTool) process.on('uncaughtException', onBootFailure);

/**
 * runMain(tool, fn, { exit }): the one entry point of a tool. fn(ctx) returns the RESULT fields of a success (spec, reelId, outputs, windows, gpu, lock, ...) and
 * throws an EngineError(code, message, details) for an expected failure; details are merged into the RESULT. ctx.set({...}) adds fields that must also appear
 * when fn later throws; ctx.warn(code, msg) adds a warning. `exit` = { code: n } overrides the exit code of single codes (lock-status keeps 0/1).
 * Writes the RESULT, waits until it is flushed, then exits with the code. A plain Error is `internal` (tools wrap what they expect with asEngineError).
 */
export async function runMain(tool, fn, { exit: overrides = {} } = {}) {
  const t0 = Date.now();
  process.removeListener('uncaughtException', onBootFailure);                 // loading worked: from here on runMain and its exit hook report
  hookExit(tool, t0);
  const fields = {}, warnings = [];
  const ctx = { set: (o) => Object.assign(fields, o), warn: (code, msg) => warnings.push({ code, msg }) };
  let code = 'ok', message = '', extra = {};
  try { extra = (await fn(ctx)) || {}; if (extra.message) message = extra.message; }
  catch (e) {
    const ee = e instanceof EngineError ? e : new EngineError('internal', e?.message ?? String(e));
    code = CODES[ee.code] ? ee.code : 'internal'; message = ee.message; extra = ee.details || {};
    console.error('FAIL', message);
    if (!(e instanceof EngineError) && e?.stack) console.error(e.stack);
  }
  const exit = overrides[code] ?? exitFor(tool, code);
  const { message: _m, warnings: w2, ...rest } = extra;
  const secs = +((Date.now() - t0) / 1000).toFixed(1);
  const out = { v: 1, tool, ok: code === 'ok', code, exit, retryable: CODES[code].retryable, message, ...fields, ...rest, secs, warnings: [...warnings, ...(w2 || [])] };
  await emitResult(out);
  await flushStderr();
  process.exit(exit);
}
