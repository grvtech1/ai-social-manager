// Run a PowerShell script. Without `input`, the script itself goes in on stdin. With `input`,
// the script is a fixed text handed over encoded and `input` is its stdin DATA (read it with
// [Console]::In.ReadToEnd()). Sensitive values must always travel as `input`: Windows writes
// script text it finds suspicious to the PowerShell event log, whatever the logging policy,
// so a value pasted into a script would sit in that log in the clear.
// `heavy`: work of minutes (a voice, reading pictures), not a small question: it goes behind the app.
import { spawn } from 'node:child_process';
import { AppError } from './errors.js';
import { behind } from './priority.js';

const BASE_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

export function runPowerShell(script, { timeoutMs = 60000, input = null, heavy = false } = {}) {
  return new Promise((resolve, reject) => {
    const withData = input !== null;
    // An encoded command reports progress ("Preparing modules…") as XML on stderr, which would
    // read as a failure: progress is switched off and output kept as plain text.
    const encoded = () => Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64');
    const args = withData ? [...BASE_ARGS, '-OutputFormat', 'Text', '-EncodedCommand', encoded()] : [...BASE_ARGS, '-Command', '-'];
    const child = spawn('powershell.exe', args, { windowsHide: true });
    if (heavy) behind(child);
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new AppError('powershell_timeout', 'PowerShell did not finish in time', { retryable: true }));
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new AppError('powershell_unavailable', `PowerShell could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || err.trim()) reject(new AppError('powershell_failed', `PowerShell failed (exit ${code}): ${err.trim().slice(0, 300)}`));
      else resolve(out.trim());
    });
    child.stdin.on('error', () => {}); // the process may exit before reading; `close` reports the result
    child.stdin.end(withData ? String(input) : `${script}\nexit\n`);
  });
}

/** Single-quoted PowerShell string literal. */
export function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}
