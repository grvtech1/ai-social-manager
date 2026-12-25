// paths.mjs - every machine path the runner uses, in one place. Precedence: CLI flag (where a tool has one, e.g. --scratch) > env REEL_* > settings file > derived default.
// The settings file is <runner>/local.settings.json, or the file named by REEL_SETTINGS; its keys are the fixed list SETTINGS_KEYS (+ the two version pins, puppeteerVersion and chromeVersion) and an unknown key is an error.
// Nothing here names a drive, a user or a tool version: defaults derive from the runner folder, the system drive and the home folder; puppeteer-core and Chrome are DISCOVERED
// (and puppeteer-core is pinned, default 25.16.x). Run `node doctor.mjs` to see every resolved path.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { EngineError } from './result.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const RUNNER = path.resolve(here, '..');
export const WORK = path.resolve(RUNNER, '..', '..', '..');            // AI-PopUp-work
export const PAGE_DIR = path.join(RUNNER, 'page');

// ---- settings file and env
export const SETTINGS_KEYS = {                                           // settings key -> env name
  outDir: 'REEL_OUT_DIR', rhubarb: 'REEL_RHUBARB', museDir: 'REEL_MUSE_DIR', museRig: 'REEL_MUSE_RIG', fonts: 'REEL_FONTS', vendor: 'REEL_VENDOR', models: 'REEL_MODELS', museEval: 'REEL_MUSE_EVAL',
  sysFont: 'REEL_SYSFONT', stateDir: 'REEL_STATE_DIR', sharedDir: 'REEL_SHARED_DIR', puppeteer: 'REEL_PUPPETEER', chrome: 'REEL_CHROME', ffmpeg: 'REEL_FFMPEG', ffprobe: 'REEL_FFPROBE',
  py: 'REEL_PY', cache: 'REEL_CACHE', scratch: 'REEL_SCRATCH', lock: 'REEL_LOCK', queue: 'REEL_QUEUE', speedFile: 'REEL_SPEED_FILE', fxLock: 'REEL_FX_LOCK',
};
const PIN_KEYS = ['puppeteerVersion', 'chromeVersion'];
const COMMANDS = new Set(['ffmpeg', 'ffprobe']);                          // command names (looked up on PATH), not paths

function readSettings() {
  const named = process.env.REEL_SETTINGS, file = named ? path.resolve(named) : path.join(RUNNER, 'local.settings.json');
  if (!fs.existsSync(file)) {
    if (named) throw new EngineError('usage', `REEL_SETTINGS names ${file}, which does not exist`);
    return { file: null, values: {} };
  }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new EngineError('usage', `settings file ${file}: not valid JSON (${e.message})`); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new EngineError('usage', `settings file ${file}: must be a JSON object`);
  const allowed = [...Object.keys(SETTINGS_KEYS), ...PIN_KEYS], values = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!allowed.includes(k)) throw new EngineError('usage', `settings file ${file}: unknown key "${k}" (allowed: ${allowed.join(', ')})`);
    if (typeof v !== 'string' || !v) throw new EngineError('usage', `settings file ${file}: "${k}" must be a non-empty string`);
    values[k] = PIN_KEYS.includes(k) || COMMANDS.has(k) ? v : path.resolve(path.dirname(file), v);     // a relative path is relative to the file
  }
  return { file, values };
}
const SETTINGS = readSettings();
export const SETTINGS_FILE = SETTINGS.file;

const pick = (key, dflt) => {                                              // env > settings file > default (a function = computed only when needed)
  const e = process.env[SETTINGS_KEYS[key]];
  if (e) return COMMANDS.has(key) ? e : path.resolve(e);
  return SETTINGS.values[key] ?? (typeof dflt === 'function' ? dflt() : dflt);
};

// ---- where the machine keeps things
export const SYSTEM_DRIVE = process.platform === 'win32' ? (process.env.SystemDrive || path.parse(os.homedir()).root.replace(/[\\/]+$/, '')) : '/';
export const SHARED_DIR = pick('sharedDir', process.platform === 'win32' ? `${SYSTEM_DRIVE}/tmp` : os.tmpdir());   // lock, queue, fx lock, speed file: <system drive>/tmp = where they always were
export const RUNNER_ID = `${path.basename(RUNNER)}-${crypto.createHash('sha1').update(fs.realpathSync(RUNNER)).digest('hex').slice(0, 6)}`;
export const STATE_DIR = pick('stateDir', () => path.join(SHARED_DIR, 'reel-engine-state', RUNNER_ID));
export const PROFILE_ROOT = path.join(STATE_DIR, 'profiles');                                    // throw-away Chrome profiles (F4)
export const GPU_VERDICT_FILE = path.join(SHARED_DIR, 'reel-engine-gpu.json');                    // F8 target; the legacy verdict is still out/gpu-choice.json (GPU_CHOICE_FILE in lib/gpu.mjs)
export const OUT_DIR = pick('outDir', () => path.join(RUNNER, 'out'));
export const CACHE_DIR = pick('cache', () => path.join(STATE_DIR, 'cache'));                      // cleaned poses + typeface (about 10 MB); one per runner folder
export const SCRATCH = pick('scratch', () => path.join(SHARED_DIR, 'reel-engine-scratch'));       // render windows (a spec cannot name one; --scratch / env / settings can)
export const LOCK = pick('lock', () => path.join(SHARED_DIR, 'reel-render.lock'));                // the mutex (mkdir); the FIFO tickets live in QUEUE_DIR
export const QUEUE_DIR = pick('queue', () => path.join(SHARED_DIR, 'reel-render-queue'));
export const SPEED_FILE = pick('speedFile', () => path.join(SHARED_DIR, 'reel-engine-speed.json')); // measured frames/s per gpu + size, for the minutes estimate
export const FX_LOCK = pick('fxLock', () => path.join(SHARED_DIR, 'fx-test.lock'));               // owned by the effects workflow: wait for it, never touch it
export const MIN_FREE_MB = 600;

// ---- tools
const versionParts = (v) => v.split('.').map(Number);
const compareVersions = (a, b) => { const x = versionParts(a), y = versionParts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
/** pin '25.16.x' / '152' / '25.16.0' against a full version: every pin part must equal the version part ('x' = any); no pin = anything */
export const versionMatches = (version, pin) => !pin || (pin.split('.').length <= version.split('.').length && pin.split('.').every((part, i) => part === 'x' || part === version.split('.')[i]));

export const PUPPETEER_PIN = SETTINGS.values.puppeteerVersion || '25.16.x';
export const CHROME_PIN = SETTINGS.values.chromeVersion || null;                                  // null = the highest version found
export const npmCacheDir = () => process.env.npm_config_cache || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'npm-cache') : path.join(os.homedir(), '.npm'));

/** every puppeteer-core install in <npm cache>/_npx/<hash>/node_modules, as [{ modules, version }], hash folders in name order */
function scanPuppeteer(root = npmCacheDir()) {
  const npx = path.join(root, '_npx'), found = [];
  let dirs = [];
  try { dirs = fs.readdirSync(npx).sort(); } catch { /* no npx cache */ }
  for (const d of dirs) {
    const modules = path.join(npx, d, 'node_modules');
    try { const version = JSON.parse(fs.readFileSync(path.join(modules, 'puppeteer-core', 'package.json'), 'utf8')).version; if (typeof version === 'string') found.push({ modules, version }); } catch { /* not a puppeteer install */ }
  }
  return found;
}
/**
 * the installed puppeteer-core that matches the pin (highest version; the lower hash folder name wins a tie), or null. `warn(text)` is called when several folders hold the chosen
 * version: the pick is deterministic but arbitrary, and any `npx` run that brings another copy of that version can change it (fix round 1, Opus L6).
 */
export function findPuppeteer({ npmCache = npmCacheDir(), pin = PUPPETEER_PIN, warn = null } = {}) {
  const ranked = scanPuppeteer(npmCache).filter((f) => versionMatches(f.version, pin)).sort((a, b) => compareVersions(b.version, a.version)), best = ranked[0] ?? null;
  const same = best ? ranked.filter((f) => f.version === best.version) : [], name = (f) => path.basename(path.dirname(f.modules));
  if (warn && same.length > 1) warn(`WARNING: ${same.length} npx folders hold puppeteer-core ${best.version} (${same.map(name).join(', ')}); using ${name(best)} (the lowest folder name). `
    + 'To make this choice permanent, name its node_modules folder with REEL_PUPPETEER (or "puppeteer" in the settings file) and the version with "puppeteerVersion".');
  return best;
}

/** chrome-headless-shell under <root>/chrome-headless-shell/<platform>-<version>/<any folder>/: the pinned version, else the highest -> { exe, version } or null */
export function findChrome({ root = path.join(os.homedir(), '.cache', 'hyperframes', 'chrome'), pin = CHROME_PIN } = {}) {
  const base = path.join(root, 'chrome-headless-shell'), name = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell', found = [];
  let dirs = [];
  try { dirs = fs.readdirSync(base).sort(); } catch { return null; }
  for (const d of dirs) {
    const version = /(\d+(?:\.\d+)+)$/.exec(d)?.[1];
    if (!version || !versionMatches(version, pin)) continue;
    let subs = [];
    try { subs = fs.readdirSync(path.join(base, d)); } catch { continue; }
    const sub = subs.find((s) => fs.existsSync(path.join(base, d, s, name)));
    if (sub) found.push({ exe: path.join(base, d, sub, name), version });
  }
  return found.sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;
}

export const PUPPETEER_MODULES = pick('puppeteer', () => findPuppeteer()?.modules ?? null);       // the node_modules folder that holds puppeteer-core
export const CHROME = pick('chrome', () => findChrome()?.exe ?? null);

// the versions of the two browser tools, for the window keys and the manifests (fix round 1, Opus M4 / Sonnet L13): a Chrome or puppeteer update must not mix old and new windows in one reel
/** version of the chrome-headless-shell at `exe`: the number in the folder name the hyperframes cache gives it (win64-152.0.7541.30), else null */
export function chromeVersionOf(exe) {
  for (let d = exe ? path.dirname(path.resolve(exe)) : null; d && d !== path.dirname(d); d = path.dirname(d)) { const v = /-(\d+(?:\.\d+)+)$/.exec(path.basename(d))?.[1]; if (v) return v; }
  return null;
}
/** version of the puppeteer-core installed in the node_modules folder `modules`, else null */
export function puppeteerVersionOf(modules) {
  try { const v = JSON.parse(fs.readFileSync(path.join(modules, 'puppeteer-core', 'package.json'), 'utf8')).version; return typeof v === 'string' ? v : null; } catch { return null; }
}
export const CHROME_VERSION = chromeVersionOf(CHROME);
export const PUPPETEER_VERSION = PUPPETEER_MODULES ? puppeteerVersionOf(PUPPETEER_MODULES) : null;
export const FFMPEG = pick('ffmpeg', 'ffmpeg');
export const FFPROBE = pick('ffprobe', 'ffprobe');
export const PY = pick('py', () => path.join(WORK, 'venv-mp', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'));
export const RHUBARB = pick('rhubarb', () => path.join(WORK, 'tools/rhubarb/Rhubarb-Lip-Sync-1.14.0-Windows/rhubarb.exe'));
export const MUSE_EVAL = pick('museEval', () => path.join(WORK, 'tools/qc/muse-eval.py'));
export const FONTS_SRC = pick('fonts', () => path.resolve(WORK, '..', 'ai-social-manager', 'assets', 'fonts'));   // read-only source of the bundled OFL fonts
export const MUSE_DIR = pick('museDir', () => path.join(WORK, 'presenter/rig/muse'));
export const MUSE_RIG_JS = pick('museRig', () => path.join(WORK, 'presenter/rig/muse-rig.js'));
export const VENDOR_DIR = pick('vendor', () => path.join(WORK, 'reels/_kit3d/vendor-r186'));
export const MODELS_DIR = pick('models', () => path.join(RUNNER, '..', 'assets', 'models-cc0'));   // the CC0 glTF models of the model3d shot (assets/models-cc0/LICENCES.md)
export const SYSFONT = pick('sysFont', () => (process.platform === 'win32' ? path.join(process.env.WINDIR || process.env.SystemRoot || path.join(SYSTEM_DRIVE + path.sep, 'Windows'), 'Fonts', 'arial.ttf') : null));   // review.mjs contact-sheet labels

// the only fonts the engine may use (published name -> source file)
export const FONT_MAP = {
  'Inter-Regular.ttf': 'Inter_400Regular.ttf', 'Inter-SemiBold.ttf': 'Inter_600SemiBold.ttf', 'Inter-Bold.ttf': 'Inter_700Bold.ttf',
  'Inter-ExtraBold.ttf': 'Inter_800ExtraBold.ttf', 'InstrumentSerif-Italic.ttf': 'InstrumentSerif_400Italic.ttf',
  'RobotoMono-Regular.ttf': 'RobotoMono_400Regular.ttf', 'RobotoMono-Bold.ttf': 'RobotoMono_700Bold.ttf',
};

let announced = false;
/** puppeteer-core, or EngineError tool_missing when no installed copy matches the pin (an explicit REEL_PUPPETEER / settings path is trusted as given) */
export const puppeteer = () => {
  if (!announced && !process.env.REEL_PUPPETEER && !SETTINGS.values.puppeteer) { announced = true; findPuppeteer({ warn: (m) => console.error(m) }); }     // a discovered copy: say once when the pick was a tie
  if (!PUPPETEER_MODULES) {
    const have = [...new Set(scanPuppeteer().map((f) => f.version))];
    throw new EngineError('tool_missing', `no puppeteer-core ${PUPPETEER_PIN} found under ${path.join(npmCacheDir(), '_npx')}${have.length ? ` (installed: ${have.join(', ')})` : ''}; `
      + 'install it (npx puppeteer-core) or name its node_modules folder with REEL_PUPPETEER / "puppeteer" in the settings file');
  }
  return createRequire(path.join(PUPPETEER_MODULES, 'noop.js'))('puppeteer-core');
};

const rootOf = (p) => path.parse(path.resolve(p)).root;
export function freeMB(dir = SYSTEM_DRIVE + path.sep) {
  const s = fs.statfsSync(rootOf(dir));
  return Math.floor((s.bavail * s.bsize) / 1048576);
}

/**
 * Refuse a heavy job when the system drive (the live app) or the drive of the scratch folder is nearly full: EngineError disk_low (exit 3, retryable).
 * `dirs` = the folders that will be written (default: the scratch folder). Returns the free MB of the system drive.
 */
/** one clear error when the browser tools are missing (a new machine has no pinned Chrome): names what is missing, what was looked at, and the four settings to set. Returns nothing when both exist */
export function requireBrowserTools() {
  const missing = [];
  if (!PUPPETEER_MODULES || !fs.existsSync(path.join(PUPPETEER_MODULES, 'puppeteer-core'))) missing.push(`puppeteer-core ${PUPPETEER_PIN} (looked at: ${PUPPETEER_MODULES || 'nothing found'})`);
  if (!CHROME || !fs.existsSync(CHROME)) missing.push(`chrome-headless-shell (looked at: ${CHROME || 'nothing found'})`);
  if (!missing.length) return;
  throw new EngineError('tool_missing', `the browser tools are not installed here. missing: ${missing.join('; ')}. Set REEL_PUPPETEER (the node_modules folder that holds puppeteer-core), `
    + `REEL_CHROME (the chrome-headless-shell executable), REEL_SCRATCH (a folder with room for temporary frames) and REEL_OUT_DIR (where renders and stills go), or the keys puppeteer, chrome, scratch, outDir in local.settings.json; `
    + 'node doctor.mjs shows what is resolved');
}

export function requireFreeSpace(minMB = MIN_FREE_MB, dirs = [SCRATCH], { free = freeMB } = {}) {
  const roots = new Map([SYSTEM_DRIVE + path.sep, ...dirs].map((d) => [rootOf(d).toLowerCase(), rootOf(d)])), freeMBs = [];
  for (const root of roots.values()) {
    const f = free(root);
    if (f < minMB) throw new EngineError('disk_low', `STOP: only ${f} MB free on ${root} (< ${minMB} MB). Not rendering.`, { drive: root, freeMB: f, minMB });
    freeMBs.push(f);
  }
  return freeMBs[0];
}
