// R3-PORT: the app side of the reel engine's configuration (plan sections 3, 4.1 and 4.8).
//
// Three things live here:
//  1. engineReelsSchema: the `engineReels` block of the app settings (OFF by default, every number bounded).
//     Numbers only. A program or folder on this PC is never a setting: it is named in data/local-tools.json
//     (reelChromeExe, reelPuppeteerDir, reelEngineScratchDir) and PUT /api/settings refuses it (LOCAL_ONLY_SETTINGS).
//  2. resolveEngineConfig: ONE precedence rule, the same order the engine itself uses for its own settings:
//        override (the job, e.g. a smaller lock wait for one run)
//      > environment (ASM_ENGINE_* for the numbers; REEL_SCRATCH, REEL_OUT_DIR, REEL_CHROME, REEL_PUPPETEER for the paths)
//      > settings (engineReels block) or data/local-tools.json (the paths)
//      > derived default (the numbers above; scratch = data/tmp/reel-engine).
//     Every value that wins is checked (bounds for numbers, plain absolute paths for folders). A bad value is
//     refused with a plain message that says where it came from. Nothing is silently clamped or ignored.
//  3. buildEngineEnv: the environment of the engine's child process. An allow-list, never a copy of the app's
//     environment, so no API key, token, password or NODE_OPTIONS can reach scene code.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { localTools } from '../core/local-tools.js';

export const ENGINE_REELS_DEFAULTS = Object.freeze({
  enabled: false,
  minFreeDiskMB: 600, // the engine's own floor (it refuses below 600 MB on the system drive); it cannot be set lower
  minFreeMemoryMB: 3000,
  cacheMaxMB: 400,
  lockWaitMinutes: 5, // the engine's own default is 40: the app's single worker must not sit behind an outside render
});

const NUMBER_FIELDS = Object.freeze({
  minFreeDiskMB: { label: 'The free disk space to keep', unit: 'MB', min: 600, max: 100_000, env: 'ASM_ENGINE_MIN_FREE_DISK_MB' },
  minFreeMemoryMB: { label: 'The free memory needed to start a render', unit: 'MB', min: 1000, max: 64_000, env: 'ASM_ENGINE_MIN_FREE_MEMORY_MB' },
  cacheMaxMB: { label: 'The size limit of the reel cache', unit: 'MB', min: 50, max: 100_000, env: 'ASM_ENGINE_CACHE_MAX_MB' },
  lockWaitMinutes: { label: 'The time to wait for the render lock', unit: 'minutes', min: 0, max: 40, env: 'ASM_ENGINE_LOCK_WAIT_MIN' },
});

/** the environment variable that sets each number (for the docs, the tests and the error messages) */
export const ENGINE_ENV_NUMBERS = Object.freeze(Object.fromEntries(Object.entries(NUMBER_FIELDS).map(([name, f]) => [name, f.env])));

const whole = (f) => z.number().int().min(f.min).max(f.max);
const numberSchemas = Object.fromEntries(Object.entries(NUMBER_FIELDS).map(([name, f]) => [name, whole(f)]));

/** The `engineReels` block of the settings. A function default: every parse gets its own object. */
export const engineReelsSchema = z.object({ enabled: z.boolean(), ...numberSchemas })
  .default(() => ({ ...ENGINE_REELS_DEFAULTS }));

// ---- machine paths ----

const MAX_PATH_CHARS = 500;
const PATH_FIELDS = Object.freeze({
  scratchDir: { label: 'The reel engine scratch folder', env: 'REEL_SCRATCH', tool: 'reelEngineScratchDir' },
  chromeExe: { label: 'The Chrome program of the reel engine', env: 'REEL_CHROME', tool: 'reelChromeExe' },
  puppeteerDir: { label: 'The puppeteer folder of the reel engine', env: 'REEL_PUPPETEER', tool: 'reelPuppeteerDir' },
  // Where the engine keeps what is not a window: its Rhubarb cues and test reports (and, without a mouth section in a spec,
  // its shared mouth.json). Without this the engine writes them inside ITS OWN code folder, which is src/reels/engine here.
  outDir: { label: 'The output folder of the reel engine', env: 'REEL_OUT_DIR', tool: null },
});

/** what is wrong with a machine path (text only, no disk access), or null. The same words appear in the error message. */
function machinePathProblem(p) {
  if (typeof p !== 'string' || p.length === 0) return 'is empty';
  if (p.length > MAX_PATH_CHARS) return `is longer than ${MAX_PATH_CHARS} characters`;
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'has a control character in it';
  if (/^[\\/]{2}/.test(p)) return 'is a network or device path (\\\\server\\share, \\\\?\\ or \\\\.\\), which is not allowed';
  const win = process.platform === 'win32';
  if (!(win ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith('/'))) return `must be a full path${win ? ' that starts with a drive letter, for example D:\\reel' : ''}`;
  if (p.split(/[\\/]/).includes('..')) return 'must not contain ".." parts';
  if (win && /[<>"|?*]/.test(p.slice(2))) return 'has a character in it that Windows does not allow in a name';
  if (win && p.slice(2).includes(':')) return 'has a ":" after the drive letter';
  return null;
}

const where = {
  override: 'given for this job',
  environment: (env) => `set by the environment variable ${env}`,
  settings: 'in Settings, Reel engine',
  'local-tools': 'in data\\local-tools.json',
};
const whereText = (source, env) => (typeof where[source] === 'function' ? where[source](env) : where[source]);

function configError(message, hint) {
  return new AppError('engine_config_invalid', message, { status: 422, hint: hint ?? 'Fix the value and try again.' });
}

function checkedPath(name, value, source) {
  const f = PATH_FIELDS[name];
  const problem = machinePathProblem(value);
  if (problem) throw configError(`${f.label} (${whereText(source, f.env)}) ${problem}.`);
  return path.resolve(value);
}

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

const isDirectory = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

function pickNumber(name, { settings, env, overrides }) {
  const f = NUMBER_FIELDS[name];
  let value = ENGINE_REELS_DEFAULTS[name];
  let source = 'default';
  if (overrides?.[name] !== undefined) {
    value = overrides[name];
    source = 'override';
  } else if (nonEmpty(env?.[f.env])) {
    value = /^\d{1,9}$/.test(env[f.env]) ? Number(env[f.env]) : Number.NaN; // digits only: no sign, no fraction, no unit
    source = 'environment';
  } else if (settings?.[name] !== undefined) {
    value = settings[name];
    source = 'settings';
  }
  if (!numberSchemas[name].safeParse(value).success) {
    throw configError(`${f.label} (${whereText(source, f.env)}) must be a whole number from ${f.min} to ${f.max} ${f.unit}.`);
  }
  return { value, source };
}

function pickPath(name, { env, tools, overrides, isDir, scratchDir }) {
  const f = PATH_FIELDS[name];
  if (overrides?.[name] !== undefined) return { value: checkedPath(name, overrides[name], 'override'), source: 'override' };
  if (nonEmpty(env?.[f.env])) return { value: checkedPath(name, env[f.env], 'environment'), source: 'environment' };
  if (f.tool && nonEmpty(tools?.[f.tool])) {
    const value = checkedPath(name, tools[f.tool], 'local-tools');
    // A scratch folder that is not there (a drive that is not plugged in) is not used: the derived folder is.
    if (name !== 'scratchDir' || isDir(value)) return { value, source: 'local-tools' };
  }
  const derived = { scratchDir: path.join(paths.tmp, 'reel-engine'), outDir: scratchDir && path.join(scratchDir, '_out') }[name] ?? '';
  return { value: derived, source: 'default' };
}

/**
 * The reel engine configuration for one job, as a new frozen object (the inputs are never changed).
 * `settings` is the engineReels block of the app settings; `tools` is localTools(); `env` is process.env.
 * `sources` says where each value came from: override, environment, settings, local-tools or default.
 */
export function resolveEngineConfig({ settings, tools = localTools(), env = process.env, overrides = {}, isDir = isDirectory } = {}) {
  const enabled = settings?.enabled ?? ENGINE_REELS_DEFAULTS.enabled;
  if (typeof enabled !== 'boolean') throw configError('Reel engine on/off (in Settings, Reel engine) must be yes or no.');
  const config = { enabled };
  const sources = { enabled: settings?.enabled === undefined ? 'default' : 'settings' };
  for (const name of Object.keys(NUMBER_FIELDS)) {
    const { value, source } = pickNumber(name, { settings, env, overrides });
    config[name] = value;
    sources[name] = source;
  }
  for (const name of Object.keys(PATH_FIELDS)) {
    const { value, source } = pickPath(name, { env, tools, overrides, isDir, scratchDir: config.scratchDir });
    config[name] = value;
    sources[name] = source;
  }
  return Object.freeze({ ...config, sources: Object.freeze(sources) });
}

// ---- the child process environment ----

// Names the engine and its tools (node, ffmpeg, Chrome, PowerShell) need to find themselves on this PC.
// None of them holds a secret. Matching is case-insensitive (Windows spells PATH as Path).
const OS_VARIABLES = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
  'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'COMPUTERNAME', 'USERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'NPM_CONFIG_CACHE',
]);
// Set from the resolved config only: the app and the engine must agree on them.
const OWNED_BY_CONFIG = new Set(['REEL_SCRATCH', 'REEL_OUT_DIR', 'REEL_CHROME', 'REEL_PUPPETEER', 'REEL_LOCK_WAIT_MIN']);

const cleanValue = (v) => typeof v === 'string' && !v.includes('\u0000');

/**
 * The environment for the engine's child process: the allow-listed system names, the operator's own REEL_*
 * variables (except the engine's test-only hooks, which must never be set for a real render), and the values of the
 * resolved config (REEL_SCRATCH, REEL_OUT_DIR, REEL_LOCK_WAIT_MIN, and REEL_CHROME / REEL_PUPPETEER when named).
 * A new frozen object; `baseEnv` is not changed.
 */
export function buildEngineEnv(config, baseEnv = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(baseEnv ?? {})) {
    if (!cleanValue(value)) continue;
    const upper = name.toUpperCase();
    const reel = upper.startsWith('REEL_') && !upper.startsWith('REEL_TEST') && !OWNED_BY_CONFIG.has(upper);
    if (OS_VARIABLES.has(upper) || reel) out[name] = value;
  }
  out.REEL_SCRATCH = config.scratchDir;
  out.REEL_OUT_DIR = config.outDir;
  out.REEL_LOCK_WAIT_MIN = String(config.lockWaitMinutes);
  if (config.chromeExe) out.REEL_CHROME = config.chromeExe;
  if (config.puppeteerDir) out.REEL_PUPPETEER = config.puppeteerDir;
  return Object.freeze(out);
}
