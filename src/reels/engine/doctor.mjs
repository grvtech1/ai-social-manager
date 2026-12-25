// doctor.mjs - the first command on a new machine: prints every path the runner resolved (and where each value came from), whether it exists, the versions of the
// tools it will use, and ends with a RESULT line. Exit 0 = everything the runner needs is there, 1 = something is MISSING. Changes nothing, starts no browser.
//   node doctor.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { emitResult } from './lib/result.mjs';

const t0 = Date.now();
let P;
try { P = await import('./lib/paths.mjs'); } catch (e) {          // a missing / broken settings file throws while paths.mjs loads: still end with a RESULT
  console.log(`doctor: the runner settings could not be loaded: ${e.message}`);
  await emitResult({ v: 1, tool: 'doctor', ok: false, code: 'usage', exit: 1, retryable: false, message: e.message, secs: +((Date.now() - t0) / 1000).toFixed(1), outputs: [], warnings: [] });
  process.exit(1);
}
const firstLine = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000, windowsHide: true });
  return r.error || r.status !== 0 ? null : `${r.stdout}${r.stderr}`.trim().split('\n')[0].trim();
};
const pad = (s, n) => String(s).padEnd(n);

// [name, value, kind]: file / dir must exist; make = created on first use; cmd = a command that must run; optional = nice to have
const ROWS = [
  ['OUT_DIR', P.OUT_DIR, 'dir'], ['CHROME', P.CHROME, 'file'], ['PUPPETEER_MODULES', P.PUPPETEER_MODULES, 'dir'], ['FFMPEG', P.FFMPEG, 'cmd'], ['FFPROBE', P.FFPROBE, 'cmd'], ['PY', P.PY, 'file'],
  ['RHUBARB', P.RHUBARB, 'file'], ['MUSE_DIR', P.MUSE_DIR, 'dir'], ['MUSE_RIG_JS', P.MUSE_RIG_JS, 'file'], ['MUSE_EVAL', P.MUSE_EVAL, 'file'], ['FONTS_SRC', P.FONTS_SRC, 'dir'],
  ['VENDOR_DIR', P.VENDOR_DIR, 'dir'], ['MODELS_DIR', P.MODELS_DIR, 'optional'], ['SYSFONT', P.SYSFONT, 'optional'],
  ['SHARED_DIR', P.SHARED_DIR, 'make'], ['STATE_DIR', P.STATE_DIR, 'make'], ['CACHE_DIR', P.CACHE_DIR, 'make'], ['SCRATCH', P.SCRATCH, 'make'], ['LOCK', P.LOCK, 'make'],
  ['QUEUE_DIR', P.QUEUE_DIR, 'make'], ['SPEED_FILE', P.SPEED_FILE, 'make'], ['FX_LOCK', P.FX_LOCK, 'make'],
];

const missing = [], warnings = [];
console.log(`reel runner ${path.basename(P.RUNNER)} (${P.RUNNER_ID}) on ${process.platform}, node ${process.version}`);
console.log(`${pad('settings file', 18)}${P.SETTINGS_FILE || '(none: <runner>/local.settings.json does not exist)'}`);
const envSet = Object.values(P.SETTINGS_KEYS).filter((e) => process.env[e]);
console.log(`${pad('env overrides', 18)}${envSet.length ? envSet.join(', ') : '(none)'}`);
console.log('');
for (const [name, value, kind] of ROWS) {
  let status;
  if (value === null || value === undefined) status = kind === 'optional' ? 'none on this system (contact-sheet time labels are skipped)' : 'MISSING (not found; set it in the settings file or with its REEL_ env name)';
  else if (kind === 'cmd') { const v = firstLine(value, ['-version']); status = v ? `ok  ${v.slice(0, 60)}` : 'MISSING (does not run)'; }
  else if (fs.existsSync(value)) status = 'ok';
  else status = kind === 'make' ? 'absent (created on first use)' : kind === 'optional' ? 'absent (contact-sheet time labels are skipped)' : 'MISSING';
  if (status.startsWith('MISSING')) missing.push(name);
  console.log(`${pad(name, 18)}${pad(value ?? '-', 0)}  ${status}`);
}

console.log('');
let pv = null;
try { pv = JSON.parse(fs.readFileSync(path.join(P.PUPPETEER_MODULES, 'puppeteer-core', 'package.json'), 'utf8')).version; } catch { /* reported below */ }
if (!pv) { console.log(`${pad('puppeteer-core', 18)}MISSING (pin ${P.PUPPETEER_PIN})`); if (!missing.includes('PUPPETEER_MODULES')) missing.push('puppeteer-core'); }
else if (!P.versionMatches(pv, P.PUPPETEER_PIN)) { console.log(`${pad('puppeteer-core', 18)}${pv}  does NOT match the pin ${P.PUPPETEER_PIN}`); warnings.push({ code: 'puppeteer_pin', msg: `puppeteer-core ${pv} does not match the pin ${P.PUPPETEER_PIN}` }); }
else console.log(`${pad('puppeteer-core', 18)}${pv}  (pin ${P.PUPPETEER_PIN})`);
const chromeVersion = P.CHROME && /(\d+(?:\.\d+)+)/.exec(path.relative(path.dirname(path.dirname(path.dirname(P.CHROME))), P.CHROME))?.[1];
console.log(`${pad('chrome', 18)}${chromeVersion || 'unknown'}  (pin ${P.CHROME_PIN || 'highest found'})`);
console.log(`${pad('python', 18)}${(fs.existsSync(P.PY) && firstLine(P.PY, ['--version'])) || 'unknown'}`);
console.log(`${pad('rhubarb', 18)}${(fs.existsSync(P.RHUBARB) && firstLine(P.RHUBARB, ['--version'])) || 'unknown'}`);

const ok = missing.length === 0;
console.log('');
console.log(ok ? 'doctor: everything the runner needs is there' : `doctor: ${missing.length} thing(s) MISSING: ${missing.join(', ')}`);
await emitResult({ v: 1, tool: 'doctor', ok, code: ok ? 'ok' : 'tool_missing', exit: ok ? 0 : 1, retryable: false, message: ok ? 'all paths and tools found' : `missing: ${missing.join(', ')}`,
  secs: +((Date.now() - t0) / 1000).toFixed(1), outputs: [], warnings, missing });
process.exitCode = ok ? 0 : 1;
