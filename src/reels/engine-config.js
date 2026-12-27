// R3-PORT: the app side of the reel engine's configuration (plan sections 3, 4.1 and 4.8).
//
// Three things live here:
//  1. engineReelsSchema: the `engineReels` block of the app settings (OFF by default, every number bounded).
//     Numbers only. A program or folder on this PC is never a setting: it is named in data/local-tools.json
//     (reelChromeExe, reelPuppeteerDir, reelEngineScratchDir) and PUT /api/settings refuses it (LOCAL_ONLY_SETTINGS).
//  2. resolveEngineConfig: ONE precedence rule, the same order the engine itself uses for its own settings:
//        override (the job, e.g. a smaller lock wait for one run)
//      > environment (ASM_ENGINE_* for the numbers; REEL_SCRATCH, REEL_OUT_DIR, REEL_CHROME, REEL_PUPPETEER for the paths;
//        NOT for the tools the app fixes itself: REEL_VENDOR, REEL_FONTS, REEL_RHUBARB, REEL_PY, REEL_MUSE_DIR, REEL_MUSE_RIG)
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
import { OBJECT_IDS } from './engine/lib/object-pick.mjs';

export const ENGINE_REELS_DEFAULTS = Object.freeze({
  enabled: false,
  minFreeDiskMB: 600, // the engine's own floor (it refuses below 600 MB on the system drive); it cannot be set lower
  minFreeMemoryMB: 3000,
  cacheMaxMB: 400,
  lockWaitMinutes: 5, // the engine's own default is 40: the app's single worker must not sit behind an outside render
  shotPromotion: false, // P06 C1: the switch that lets a finished full-size 3D shot be made and saved to a line; its own key, `enabled` still only starts the engine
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
export const engineReelsSchema = z.object({ enabled: z.boolean(), shotPromotion: z.boolean().default(false), ...numberSchemas })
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
  // The CC0 models of the 3D object shot (32 MB, not in the app): the kit's folder, named on this PC. With none named, no object is offered.
  modelsDir: { label: 'The 3D model folder of the reel engine', env: 'REEL_MODELS', tool: 'reelModelsDir' },
  // The tools the engine must find. Its own defaults count three folders up from ITSELF, which here (src/reels/engine) is the app
  // folder, so every one of them would point to a folder that does not exist. They are fixed by the app: the user's environment
  // never sets them (`fixed`: not read from the environment, and the name is dropped from the child's environment).
  vendorDir: { label: 'The three.js folder of the reel engine', env: 'REEL_VENDOR', tool: null, fixed: true },
  fonts: { label: 'The fonts folder of the reel engine', env: 'REEL_FONTS', tool: null, fixed: true },
  rhubarb: { label: 'The Rhubarb lip-sync program', env: 'REEL_RHUBARB', tool: 'animatedRhubarbPath', fixed: true },
  py: { label: 'The Python program of the reel engine', env: 'REEL_PY', tool: 'pythonExe', fixed: true },
  museDir: { label: 'The presenter rig folder', env: 'REEL_MUSE_DIR', tool: 'animatedRigDir', fixed: true },
  museRig: { label: 'The presenter rig script (muse-rig.js)', env: 'REEL_MUSE_RIG', tool: null, fixed: true },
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

/** what the app itself decides when nothing is named: the scratch and output folders, the vendored three.js, the app's fonts, the rig script beside the rig folder; '' = not set up */
const DERIVED = {
  scratchDir: () => path.join(paths.tmp, 'reel-engine'),
  outDir: (soFar) => path.join(soFar.scratchDir, '_out'),
  vendorDir: () => path.join(paths.root, 'src', 'reels', 'engine', 'vendor', 'three-r186'),
  fonts: () => paths.fonts,
  museRig: (soFar) => (soFar.museDir ? path.join(path.dirname(soFar.museDir), 'muse-rig.js') : ''),
};
const derivedPath = (name, soFar) => DERIVED[name]?.(soFar) ?? '';

function pickPath(name, { env, tools, overrides, isDir, soFar }) {
  const f = PATH_FIELDS[name];
  if (overrides?.[name] !== undefined) return { value: checkedPath(name, overrides[name], 'override'), source: 'override' };
  if (!f.fixed && nonEmpty(env?.[f.env])) return { value: checkedPath(name, env[f.env], 'environment'), source: 'environment' };
  if (f.tool && nonEmpty(tools?.[f.tool])) {
    const value = checkedPath(name, tools[f.tool], 'local-tools');
    // A scratch folder that is not there (a drive that is not plugged in) is not used: the derived folder is, and the result says so.
    if (name !== 'scratchDir' || isDir(value)) return { value, source: 'local-tools' };
    const instead = derivedPath(name, soFar);
    const drive = path.parse(instead).root.replace(/[\\/]+$/, '');
    return { value: instead, source: 'default', reason: `${f.label} ${value} (${whereText('local-tools')}) was not found, so ${instead} on ${drive} is used instead. Check that the drive is plugged in.` };
  }
  return { value: derivedPath(name, soFar), source: 'default' };
}

/**
 * The reel engine configuration for one job, as a new frozen object (the inputs are never changed).
 * `settings` is the engineReels block of the app settings; `tools` is localTools(); `env` is process.env.
 * `sources` says where each value came from: override, environment, settings, local-tools or default. `reasons` has a plain
 * sentence for every value that fell back to its default although something else was named (today: a scratch folder that is not there).
 */
export function resolveEngineConfig({ settings, tools = localTools(), env = process.env, overrides = {}, isDir = isDirectory } = {}) {
  const enabled = settings?.enabled ?? ENGINE_REELS_DEFAULTS.enabled;
  if (typeof enabled !== 'boolean') throw configError('Reel engine on/off (in Settings, Reel engine) must be yes or no.');
  const config = { enabled };
  const sources = { enabled: settings?.enabled === undefined ? 'default' : 'settings' };
  const reasons = {}; // a value that fell back to its default, and why (shown in the job's events); nothing is changed silently
  for (const name of Object.keys(NUMBER_FIELDS)) {
    const { value, source } = pickNumber(name, { settings, env, overrides });
    config[name] = value;
    sources[name] = source;
  }
  for (const name of Object.keys(PATH_FIELDS)) {
    const { value, source, reason } = pickPath(name, { env, tools, overrides, isDir, soFar: config });
    config[name] = value;
    sources[name] = source;
    if (reason) reasons[name] = reason;
  }
  return Object.freeze({ ...config, sources: Object.freeze(sources), reasons: Object.freeze(reasons) });
}

/** The engine's object ids whose model file is on this PC, so that only an object that can be drawn is offered; none when no folder is named. */
export function modelObjects(settings, { tools = localTools(), env = process.env, exists = fs.existsSync } = {}) {
  let dir = '';
  try {
    dir = resolveEngineConfig({ settings, tools, env }).modelsDir;
  } catch (err) {
    if (err?.code !== 'engine_config_invalid') throw err; // a bad value: nothing is offered here, and the engine job says what is wrong with it
  }
  return Object.freeze(dir ? OBJECT_IDS.filter((id) => exists(path.join(dir, id, `${id}_1k.gltf`))) : []);
}

// ---- the child process environment ----

// Names the engine and its tools (node, ffmpeg, Chrome, PowerShell) need to find themselves on this PC.
// None of them holds a secret. Matching is case-insensitive (Windows spells PATH as Path).
const OS_VARIABLES = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
  'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'COMPUTERNAME', 'USERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'NPM_CONFIG_CACHE',
]);
// The engine variables the app sets from the resolved config (variable -> config field). One that is empty is not set at all:
// the engine then reports the tool as missing, instead of trusting a value from the user's environment.
const FROM_CONFIG = Object.freeze(Object.fromEntries(Object.entries(PATH_FIELDS).map(([field, f]) => [f.env, field])));
// Set from the resolved config only: the app and the engine must agree on them. A same-named variable of the user is dropped.
const OWNED_BY_CONFIG = new Set([...Object.keys(FROM_CONFIG), 'REEL_LOCK_WAIT_MIN']);
// The only REEL_* names of the user's own environment that reach the engine. Everything else is dropped, including the ones
// that weaken it (REEL_CHROME_NO_SANDBOX, REEL_IGNORE_FX_LOCK, REEL_SETTINGS, which points the engine at any settings file) and
// the test hooks REEL_TEST*, which must never be set for a real render (they are not on this list, so they are always denied).
const REEL_PASS_THROUGH = new Set(['REEL_FFMPEG', 'REEL_FFPROBE', 'REEL_SYSFONT', 'REEL_LOCK_POLL_MS', 'REEL_SHARED_DIR', 'REEL_LOCK', 'REEL_QUEUE', 'REEL_FX_LOCK']);

const cleanValue = (v) => typeof v === 'string' && !v.includes('\u0000');

/**
 * The environment for the engine's child process: the allow-listed system names, the few REEL_* names of the user that are
 * on REEL_PASS_THROUGH, and the values of the resolved config (REEL_SCRATCH, REEL_OUT_DIR, REEL_VENDOR, REEL_FONTS,
 * REEL_LOCK_WAIT_MIN always; REEL_CHROME, REEL_PUPPETEER, REEL_RHUBARB, REEL_PY, REEL_MUSE_DIR, REEL_MUSE_RIG when named).
 * A new frozen object; `baseEnv` is not changed.
 */
export function buildEngineEnv(config, baseEnv = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(baseEnv ?? {})) {
    if (!cleanValue(value)) continue;
    const upper = name.toUpperCase();
    if (OS_VARIABLES.has(upper) || (REEL_PASS_THROUGH.has(upper) && !OWNED_BY_CONFIG.has(upper))) out[name] = value;
  }
  for (const [variable, field] of Object.entries(FROM_CONFIG)) if (config[field]) out[variable] = config[field];
  out.REEL_LOCK_WAIT_MIN = String(config.lockWaitMinutes);
  return Object.freeze(out);
}
