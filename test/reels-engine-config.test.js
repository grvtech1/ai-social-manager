// R3-PORT-2: the app side of the reel engine's configuration (src/reels/engine-config.js).
// Proves: the engineReels settings block is OFF by default and bounded; one precedence rule
// (override > environment > settings or local-tools.json > derived default) with plain-English errors;
// machine paths are checked; the child process gets an allow-listed environment and no secrets.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings, settingsSchema, validateSettings } from '../src/core/settings.js';
import { localTools, LOCAL_ONLY_SETTINGS } from '../src/core/local-tools.js';
import { paths } from '../src/config.js';
import { ENGINE_REELS_DEFAULTS, ENGINE_ENV_NUMBERS, engineReelsSchema, resolveEngineConfig, buildEngineEnv, modelObjects } from '../src/reels/engine-config.js';

const win = { skip: process.platform !== 'win32' ? 'Windows path rules' : false };
const noDir = () => false;
const asDir = (...dirs) => (p) => dirs.includes(p);

// ---- the settings block ----

test('the engineReels block defaults to OFF with the documented numbers', () => {
  assert.deepEqual({ ...ENGINE_REELS_DEFAULTS }, { enabled: false, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5, shotPromotion: false });
  assert.ok(Object.isFrozen(ENGINE_REELS_DEFAULTS));
  assert.deepEqual(defaultSettings().engineReels, { ...ENGINE_REELS_DEFAULTS }, 'config/default-settings.json carries the same block');
  assert.deepEqual(validateSettings(defaultSettings()).engineReels, { ...ENGINE_REELS_DEFAULTS });
});

test('settings stored before the block existed validate and get the defaults, as a new object each time', () => {
  const { engineReels, ...rest } = defaultSettings();
  assert.ok(engineReels);
  const a = settingsSchema.parse(rest);
  assert.deepEqual(a.engineReels, { ...ENGINE_REELS_DEFAULTS });
  a.engineReels.enabled = true; // a caller changing its copy must not change the defaults or the next parse
  assert.equal(ENGINE_REELS_DEFAULTS.enabled, false);
  assert.equal(settingsSchema.parse(rest).engineReels.enabled, false);
});

test('the block rejects out-of-range, fractional and wrongly typed values and accepts the edges', () => {
  const ok = { ...ENGINE_REELS_DEFAULTS };
  const bad = [['minFreeDiskMB', 599], ['minFreeDiskMB', 100001], ['minFreeDiskMB', 600.5], ['minFreeDiskMB', '600'], ['minFreeDiskMB', Number.NaN],
    ['minFreeMemoryMB', 999], ['minFreeMemoryMB', 64001], ['cacheMaxMB', 49], ['cacheMaxMB', 100001], ['lockWaitMinutes', -1], ['lockWaitMinutes', 41], ['enabled', 'yes'], ['enabled', 1]];
  for (const [key, value] of bad) assert.equal(engineReelsSchema.safeParse({ ...ok, [key]: value }).success, false, `${key}=${String(value)} must be refused`);
  for (const [key, value] of [['minFreeDiskMB', 600], ['minFreeDiskMB', 100000], ['minFreeMemoryMB', 1000], ['cacheMaxMB', 50], ['lockWaitMinutes', 0], ['lockWaitMinutes', 40], ['enabled', true]]) {
    assert.equal(engineReelsSchema.safeParse({ ...ok, [key]: value }).success, true, `${key}=${String(value)} must be accepted`);
  }
});

// S4a (C1): engineReels.shotPromotion, the switch that lets a finished 3D shot be saved to a line (default OFF; a plain true/false like `enabled`)

test('shotPromotion is false when the engineReels block is absent, present without the key, or from a settings file written before the key existed', () => {
  const { engineReels, ...rest } = defaultSettings();
  assert.equal(settingsSchema.parse(rest).engineReels.shotPromotion, false, 'no block at all');
  const { shotPromotion, ...withoutKey } = { ...ENGINE_REELS_DEFAULTS, enabled: true };
  assert.equal('shotPromotion' in withoutKey, false);
  assert.equal(engineReelsSchema.parse(withoutKey).shotPromotion, false, 'a block with no key: the inner default, not only the block default');
  assert.equal(engineReelsSchema.parse(withoutKey).enabled, true, 'the other keys are kept');
  const old = structuredClone(defaultSettings());
  delete old.engineReels.shotPromotion;
  assert.equal(validateSettings(old).engineReels.shotPromotion, false, 'an old settings file');
  assert.equal(validateSettings(defaultSettings()).engineReels.shotPromotion, false);
});

test('shotPromotion accepts true and false, and refuses anything else', () => {
  const ok = { ...ENGINE_REELS_DEFAULTS };
  for (const value of [true, false]) assert.equal(engineReelsSchema.parse({ ...ok, shotPromotion: value }).shotPromotion, value);
  for (const value of ['yes', 'true', 1, 0, null]) assert.equal(engineReelsSchema.safeParse({ ...ok, shotPromotion: value }).success, false, `shotPromotion=${String(value)} must be refused`);
});

test('shotPromotion does not touch the switch that starts the engine: enabled stays its own key', () => {
  const on = engineReelsSchema.parse({ ...ENGINE_REELS_DEFAULTS, shotPromotion: true });
  assert.deepEqual([on.enabled, on.shotPromotion], [false, true]);
  const other = engineReelsSchema.parse({ ...ENGINE_REELS_DEFAULTS, enabled: true });
  assert.deepEqual([other.enabled, other.shotPromotion], [true, false]);
});

// ---- precedence for the numbers ----

test('the numbers follow override > environment > settings > default', () => {
  const field = { minFreeDiskMB: [700, '800', 900], minFreeMemoryMB: [3500, '4000', 4500], cacheMaxMB: [500, '600', 700], lockWaitMinutes: [7, '8', 9] };
  for (const [name, [fromSettings, fromEnv, fromOverride]] of Object.entries(field)) {
    const envName = ENGINE_ENV_NUMBERS[name];
    assert.match(envName, /^ASM_ENGINE_[A-Z_]+$/);
    const settings = { ...ENGINE_REELS_DEFAULTS, [name]: fromSettings };
    assert.equal(resolveEngineConfig({ settings: undefined, tools: {}, env: {}, isDir: noDir })[name], ENGINE_REELS_DEFAULTS[name], `${name}: no settings = default`);
    const s = resolveEngineConfig({ settings, tools: {}, env: {}, isDir: noDir });
    assert.equal(s[name], fromSettings);
    assert.equal(s.sources[name], 'settings');
    const e = resolveEngineConfig({ settings, tools: {}, env: { [envName]: fromEnv }, isDir: noDir });
    assert.equal(e[name], Number(fromEnv));
    assert.equal(e.sources[name], 'environment');
    const o = resolveEngineConfig({ settings, tools: {}, env: { [envName]: fromEnv }, overrides: { [name]: fromOverride }, isDir: noDir });
    assert.equal(o[name], fromOverride);
    assert.equal(o.sources[name], 'override');
  }
});

test('an empty environment variable counts as not set; the result is frozen and the inputs are not changed', () => {
  const settings = Object.freeze({ ...ENGINE_REELS_DEFAULTS, minFreeDiskMB: 750 });
  const env = Object.freeze({ ASM_ENGINE_MIN_FREE_DISK_MB: '' });
  const overrides = Object.freeze({});
  const cfg = resolveEngineConfig({ settings, tools: Object.freeze({}), env, overrides, isDir: noDir });
  assert.equal(cfg.minFreeDiskMB, 750);
  assert.ok(Object.isFrozen(cfg) && Object.isFrozen(cfg.sources));
  assert.equal(cfg.enabled, false, 'enabled comes from the settings only');
});

test('a bad number is refused with a plain message that names where it came from', () => {
  const base = { settings: { ...ENGINE_REELS_DEFAULTS }, tools: {}, isDir: noDir };
  for (const text of ['abc', '599', '12.5', '-700', '1e3', '0x2bc', '700 MB', '100001']) {
    assert.throws(() => resolveEngineConfig({ ...base, env: { ASM_ENGINE_MIN_FREE_DISK_MB: text } }),
      (err) => err.code === 'engine_config_invalid' && /ASM_ENGINE_MIN_FREE_DISK_MB/.test(err.message) && /600/.test(err.message), `env ${text}`);
  }
  assert.throws(() => resolveEngineConfig({ ...base, env: {}, overrides: { cacheMaxMB: 49 } }),
    (err) => err.code === 'engine_config_invalid' && /cache/i.test(err.message) && /50/.test(err.message));
  assert.throws(() => resolveEngineConfig({ ...base, settings: { ...ENGINE_REELS_DEFAULTS, lockWaitMinutes: 99 }, env: {} }),
    (err) => err.code === 'engine_config_invalid' && /lock/i.test(err.message));
  assert.throws(() => resolveEngineConfig({ ...base, settings: { ...ENGINE_REELS_DEFAULTS, enabled: 'yes' }, env: {} }), (err) => err.code === 'engine_config_invalid');
});

// ---- machine paths ----

test('the scratch folder: local-tools.json when it exists, else data/tmp/reel-engine; environment and override win', win, () => {
  const derived = path.join(paths.tmp, 'reel-engine');
  const none = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });
  assert.equal(none.scratchDir, derived);
  assert.equal(none.sources.scratchDir, 'default');
  assert.equal(none.outDir, path.join(derived, '_out'), 'the engine output folder is inside the scratch folder, never inside the engine\'s own code folder');
  assert.equal(none.sources.outDir, 'default');
  const tools = { reelEngineScratchDir: 'D:\\reel-scratch' };
  assert.equal(resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: {}, isDir: noDir }).scratchDir, derived, 'a named folder that is not there is not used');
  const named = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: {}, isDir: asDir('D:\\reel-scratch') });
  assert.equal(named.scratchDir, 'D:\\reel-scratch');
  assert.equal(named.sources.scratchDir, 'local-tools');
  const env = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: { REEL_SCRATCH: 'E:\\other' }, isDir: asDir('D:\\reel-scratch') });
  assert.equal(env.scratchDir, 'E:\\other');
  assert.equal(env.sources.scratchDir, 'environment');
  const over = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: { REEL_SCRATCH: 'E:\\other' }, overrides: { scratchDir: 'F:\\x' }, isDir: noDir });
  assert.equal(over.scratchDir, 'F:\\x');
  assert.equal(over.sources.scratchDir, 'override');
  assert.equal(over.outDir, 'F:\\x\\_out', 'the output folder follows the scratch folder that won');
});

test('a scratch folder named in local-tools.json that is not there (drive not plugged in) falls back openly: the reason is in the result', win, () => {
  const derived = path.join(paths.tmp, 'reel-engine');
  const tools = { reelEngineScratchDir: 'D:\\reel-scratch' };
  const cfg = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: {}, isDir: noDir });
  assert.equal(cfg.scratchDir, derived);
  assert.equal(cfg.sources.scratchDir, 'default');
  const why = cfg.reasons.scratchDir;
  assert.equal(typeof why, 'string');
  assert.ok(why.includes('D:\\reel-scratch'), why);
  assert.match(why, /not found/i);
  assert.ok(why.includes(derived), 'it says which folder is used instead');
  assert.ok(why.includes(`on ${path.parse(derived).root.replace(/[\\/]+$/, '')}`), 'and on which drive');
  assert.match(why, /local-tools\.json/);
  assert.ok(Object.isFrozen(cfg.reasons));
  assert.ok(!why.includes('undefined'));
});

test('no reason is given when nothing fell back: the folder is there, or none was named, or the environment or an override names it', win, () => {
  const quiet = (input) => resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, env: {}, isDir: noDir, ...input });
  assert.deepEqual(quiet({ tools: {} }).reasons, {});
  assert.deepEqual(quiet({ tools: { reelEngineScratchDir: 'D:\\reel-scratch' }, isDir: asDir('D:\\reel-scratch') }).reasons, {});
  assert.deepEqual(quiet({ tools: { reelEngineScratchDir: 'D:\\reel-scratch' }, env: { REEL_SCRATCH: 'E:\\s' } }).reasons, {});
  assert.deepEqual(quiet({ tools: { reelEngineScratchDir: 'D:\\reel-scratch' }, overrides: { scratchDir: 'F:\\s' } }).reasons, {});
});

test('the engine output folder: follows the scratch folder, REEL_OUT_DIR beats it, an override beats both, and it is checked like any path', win, () => {
  const base = { settings: ENGINE_REELS_DEFAULTS, tools: {}, isDir: noDir };
  const env = resolveEngineConfig({ ...base, env: { REEL_OUT_DIR: 'E:\\engine-out' } });
  assert.equal(env.outDir, 'E:\\engine-out');
  assert.equal(env.sources.outDir, 'environment');
  const over = resolveEngineConfig({ ...base, env: { REEL_OUT_DIR: 'E:\\engine-out' }, overrides: { outDir: 'F:\\o' } });
  assert.equal(over.outDir, 'F:\\o');
  for (const bad of ['out', '\\\\server\\share\\o', 'C:\\a\\..\\b']) {
    assert.throws(() => resolveEngineConfig({ ...base, env: { REEL_OUT_DIR: bad } }), (err) => err.code === 'engine_config_invalid' && /output folder/i.test(err.message), bad);
  }
});

test('Chrome and puppeteer: local-tools.json, then the environment, then the override; empty = the engine finds them', win, () => {
  const tools = { reelChromeExe: 'C:\\chrome\\chrome-headless-shell.exe', reelPuppeteerDir: 'C:\\npx\\node_modules' };
  const a = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });
  assert.equal(a.chromeExe, '');
  assert.equal(a.puppeteerDir, '');
  const b = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: {}, isDir: noDir });
  assert.equal(b.chromeExe, tools.reelChromeExe);
  assert.equal(b.puppeteerDir, tools.reelPuppeteerDir);
  const c = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: { REEL_CHROME: 'D:\\c.exe', REEL_PUPPETEER: 'D:\\p' }, isDir: noDir });
  assert.equal(c.chromeExe, 'D:\\c.exe');
  assert.equal(c.puppeteerDir, 'D:\\p');
  const d = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools, env: { REEL_CHROME: 'D:\\c.exe' }, overrides: { chromeExe: 'E:\\o.exe', puppeteerDir: 'E:\\o' }, isDir: noDir });
  assert.equal(d.chromeExe, 'E:\\o.exe');
  assert.equal(d.puppeteerDir, 'E:\\o');
});

test('a machine path must be a plain absolute path: relative, UNC, device, NUL, ".." and over-long ones are refused', win, () => {
  const refused = ['tmp\\x', '.\\x', 'C:foo', '\\x', '/x', '\\\\server\\share\\x', '//server/share/x', '\\\\?\\C:\\x', '\\\\.\\C:\\x', 'C:\\a\\..\\b', 'C:\\a\\x\0y', 'C:\\a\\x\ny', `C:\\${'a'.repeat(500)}`];
  for (const value of refused) {
    for (const where of ['tools', 'env', 'override']) {
      const input = { settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, overrides: {}, isDir: noDir };
      if (where === 'tools') input.tools = { reelEngineScratchDir: value };
      if (where === 'env') input.env = { REEL_SCRATCH: value };
      if (where === 'override') input.overrides = { scratchDir: value };
      assert.throws(() => resolveEngineConfig(input), (err) => err.code === 'engine_config_invalid' && /scratch/i.test(err.message), `${where}: ${JSON.stringify(value).slice(0, 40)}`);
    }
  }
  assert.throws(() => resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: { reelChromeExe: '\\\\server\\share\\chrome.exe' }, env: {}, isDir: noDir }), (err) => err.code === 'engine_config_invalid' && /chrome/i.test(err.message));
  assert.throws(() => resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: { reelPuppeteerDir: 'node_modules' }, env: {}, isDir: noDir }), (err) => err.code === 'engine_config_invalid' && /puppeteer/i.test(err.message));
});

// ---- the child process environment ----

const SECRETS = {
  OPENAI_API_KEY: 'sk-test-1', GEMINI_API_KEY: 'g-test', ANTHROPIC_API_KEY: 'a-test', GITHUB_TOKEN: 'ghp_x', GH_TOKEN: 'ghp_y',
  AWS_SECRET_ACCESS_KEY: 'aws', META_APP_SECRET: 'meta', ASM_DASHBOARD_PASSWORD: 'pw', KAGGLE_KEY: 'kg', ELEVENLABS_API_KEY: 'el',
  NODE_OPTIONS: '--require C:\\evil.js', NODE_PATH: 'C:\\evil', ASM_DATA_DIR: 'C:\\data', ASM_PORT: '8787', HTTPS_PROXY: 'http://proxy',
};

test('the child environment is an allow-list: no secrets, no NODE_OPTIONS, a new frozen object', () => {
  const base = { ...SECRETS, PATH: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: 'C:\\Temp', USERPROFILE: 'C:\\Users\\x', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local', npm_config_cache: 'C:\\npm', REEL_SHARED_DIR: 'C:\\shared' };
  const snapshot = JSON.stringify(base);
  const cfg = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });
  const env = buildEngineEnv(cfg, base);
  assert.equal(JSON.stringify(base), snapshot, 'the base environment is not changed');
  assert.ok(Object.isFrozen(env));
  assert.notEqual(env, base);
  for (const name of Object.keys(SECRETS)) assert.equal(name in env, false, `${name} must not reach the engine`);
  assert.ok(Object.keys(env).every((k) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)));
  assert.equal(env.PATH, 'C:\\bin');
  assert.equal(env.SystemRoot, 'C:\\Windows');
  assert.equal(env.TEMP, 'C:\\Temp');
  assert.equal(env.REEL_SHARED_DIR, 'C:\\shared', 'a REEL_* name on the allow-list passes through');
  for (const [k, v] of Object.entries(env)) assert.equal(typeof v, 'string', k);
});

test('the engine variables come from the resolved config and beat the same names in the base environment', () => {
  const cfg = resolveEngineConfig({ settings: { ...ENGINE_REELS_DEFAULTS, lockWaitMinutes: 5 }, tools: { reelChromeExe: process.platform === 'win32' ? 'C:\\c.exe' : '/c', reelPuppeteerDir: process.platform === 'win32' ? 'C:\\p' : '/p' }, env: {}, overrides: { scratchDir: process.platform === 'win32' ? 'D:\\s' : '/s' }, isDir: noDir });
  const env = buildEngineEnv(cfg, { REEL_LOCK_WAIT_MIN: '40', REEL_SCRATCH: 'E:\\elsewhere', REEL_OUT_DIR: 'E:\\somewhere\\out', REEL_CHROME: 'E:\\other.exe' });
  assert.equal(env.REEL_LOCK_WAIT_MIN, '5');
  assert.equal(env.REEL_SCRATCH, cfg.scratchDir);
  assert.equal(env.REEL_OUT_DIR, cfg.outDir, 'the engine never writes its output inside src/');
  assert.equal(env.REEL_CHROME, cfg.chromeExe);
  assert.equal(env.REEL_PUPPETEER, cfg.puppeteerDir);
  const bare = buildEngineEnv(resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir }), { REEL_CHROME: 'E:\\other.exe' });
  assert.equal('REEL_CHROME' in bare, false, 'no configured Chrome = no variable: the engine finds it itself (an operator value does not sneak past the config)');
  assert.equal('REEL_PUPPETEER' in bare, false);
});

test('test-only engine variables, non-string values and NUL bytes never reach the child; names match in any case', () => {
  const cfg = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });
  const env = buildEngineEnv(cfg, { Path: 'C:\\bin', systemroot: 'C:\\Windows', REEL_TEST: '1', REEL_TEST_CRASH_AT: '3', REEL_TEST_BOOT_MS: '5', REEL_GPU_VERDICT_FILE: 'C:\\v.json', TEMP: 12, TMP: 'C:\\t\0x', WINDIR: undefined, HOME: null });
  assert.equal(env.Path, 'C:\\bin');
  assert.equal(env.systemroot, 'C:\\Windows');
  assert.equal('REEL_GPU_VERDICT_FILE' in env, false, 'not on the explicit REEL_* allow-list');
  for (const name of ['REEL_TEST', 'REEL_TEST_CRASH_AT', 'REEL_TEST_BOOT_MS', 'TEMP', 'TMP', 'WINDIR', 'HOME']) assert.equal(name in env, false, name);
});

// ---- the tools the engine must find (R3-PORT-2 fix round, item 1) ----
// The vendored engine sits at src/reels/engine, so its own defaults (three folders up = the app folder) point to folders that do not exist.

const TOOL_VARIABLES = { REEL_VENDOR: 'vendorDir', REEL_FONTS: 'fonts', REEL_RHUBARB: 'rhubarb', REEL_PY: 'py', REEL_MUSE_DIR: 'museDir', REEL_MUSE_RIG: 'museRig' };
const rigTools = { animatedRhubarbPath: 'D:\\tools\\rhubarb\\rhubarb.exe', pythonExe: 'D:\\venv-mp\\Scripts\\python.exe', animatedRigDir: 'D:\\presenter\\rig\\muse' };
const ENGINE_FOLDER = path.join(paths.root, 'src', 'reels', 'engine');

test('REEL_VENDOR is the vendored three.js folder and REEL_FONTS is the app\'s own fonts folder, always', () => {
  const cfg = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });
  assert.equal(cfg.vendorDir, path.join(ENGINE_FOLDER, 'vendor', 'three-r186'));
  assert.equal(cfg.fonts, paths.fonts);
  assert.equal(cfg.sources.vendorDir, 'default');
  const env = buildEngineEnv(cfg, {});
  assert.equal(env.REEL_VENDOR, cfg.vendorDir);
  assert.equal(env.REEL_FONTS, cfg.fonts);
});

test('REEL_RHUBARB, REEL_PY, REEL_MUSE_DIR and REEL_MUSE_RIG come from local-tools.json; the rig script is muse-rig.js beside the rig folder', win, () => {
  const cfg = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: rigTools, env: {}, isDir: noDir });
  assert.equal(cfg.rhubarb, rigTools.animatedRhubarbPath);
  assert.equal(cfg.py, rigTools.pythonExe);
  assert.equal(cfg.museDir, rigTools.animatedRigDir);
  assert.equal(cfg.museRig, 'D:\\presenter\\rig\\muse-rig.js');
  assert.equal(cfg.sources.rhubarb, 'local-tools');
  assert.equal(cfg.sources.museDir, 'local-tools');
  const env = buildEngineEnv(cfg, {});
  assert.equal(env.REEL_RHUBARB, rigTools.animatedRhubarbPath);
  assert.equal(env.REEL_PY, rigTools.pythonExe);
  assert.equal(env.REEL_MUSE_DIR, rigTools.animatedRigDir);
  assert.equal(env.REEL_MUSE_RIG, 'D:\\presenter\\rig\\muse-rig.js');
});

for (const [name, field] of Object.entries(TOOL_VARIABLES)) {
  test(`${name} in the user's own environment never overrides the app's value, and is dropped when the app has none`, win, () => {
    const hostile = Object.fromEntries(Object.keys(TOOL_VARIABLES).map((n) => [n, `E:\\evil\\${n.toLowerCase()}`]));
    // the config is resolved from the SAME hostile environment: the tool variables are not read from it
    const named = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: rigTools, env: hostile, isDir: noDir });
    const env = buildEngineEnv(named, hostile);
    assert.equal(env[name], named[field], `${name} = the app's value`);
    assert.ok(!env[name].includes('evil'), `${name} = ${env[name]}`);
    // an app with no Rhubarb / Python / rig configured sets nothing: the hostile value must not slip through
    const bare = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: hostile, isDir: noDir });
    const bareEnv = buildEngineEnv(bare, hostile);
    assert.ok(!(name in bareEnv) || !bareEnv[name].includes('evil'), `${name} must not come from the environment`);
  });
}

test('the tool paths are checked like any machine path (UNC and relative are refused, named by what they are); an override wins', win, () => {
  for (const [key, label] of [['animatedRhubarbPath', /rhubarb/i], ['pythonExe', /python/i], ['animatedRigDir', /rig/i]]) {
    for (const bad of ['\\\\server\\share\\x', 'tools\\x.exe']) {
      assert.throws(() => resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: { ...rigTools, [key]: bad }, env: {}, isDir: noDir }), (err) => err.code === 'engine_config_invalid' && label.test(err.message), `${key} ${bad}`);
    }
  }
  const over = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: rigTools, env: {}, overrides: { vendorDir: 'F:\\v', fonts: 'F:\\f' }, isDir: noDir });
  assert.equal(over.vendorDir, 'F:\\v');
  assert.equal(over.fonts, 'F:\\f');
});

// ---- which REEL_* names of the operator reach the engine (fix round, item 2) ----

const REEL_PASS = ['REEL_FFMPEG', 'REEL_FFPROBE', 'REEL_SYSFONT', 'REEL_LOCK_POLL_MS', 'REEL_SHARED_DIR', 'REEL_LOCK', 'REEL_QUEUE', 'REEL_FX_LOCK'];
const REEL_DENIED = ['REEL_CHROME_NO_SANDBOX', 'REEL_IGNORE_FX_LOCK', 'REEL_SETTINGS', 'REEL_TEST', 'REEL_TEST_CRASH_AT', 'REEL_TEST_BOOT_MS'];
const bareConfig = () => resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });

test('only the REEL_* names on the explicit allow-list pass through, with their values and in any letter case', () => {
  const base = Object.fromEntries(REEL_PASS.map((n) => [n, `value-of-${n}`]));
  const env = buildEngineEnv(bareConfig(), { ...base, reel_ffmpeg: 'lower-case-name' });
  for (const name of REEL_PASS) assert.equal(env[name], `value-of-${name}`, name);
  assert.equal(env.reel_ffmpeg, 'lower-case-name');
});

test('every other REEL_* name is dropped (an unknown one, the state, cache, speed, verdict and muse-eval paths)', () => {
  const other = ['REEL_STATE_DIR', 'REEL_CACHE', 'REEL_SPEED_FILE', 'REEL_GPU_VERDICT_FILE', 'REEL_MUSE_EVAL', 'REEL_SOMETHING_NEW', 'REELX_FFMPEG', 'REEL_', 'REEL_FFMPEG2'];
  const env = buildEngineEnv(bareConfig(), Object.fromEntries(other.map((n) => [n, 'x'])));
  for (const name of other) assert.equal(name in env, false, name);
});

for (const name of REEL_DENIED) {
  test(`${name} is denied: it never reaches the engine, in any letter case`, () => {
    const env = buildEngineEnv(bareConfig(), { [name]: '1', [name.toLowerCase()]: '1' });
    assert.equal(name in env, false, name);
    assert.equal(name.toLowerCase() in env, false, name.toLowerCase());
    assert.deepEqual(Object.keys(env).filter((k) => /sandbox|ignore_fx|settings|test/i.test(k)), []);
  });
}

// ---- local-tools.json keys ----

test('the new local-tools.json keys are read, trimmed, and cannot be set over HTTP', () => {
  const file = path.join(paths.data, 'local-tools.json');
  fs.mkdirSync(paths.data, { recursive: true });
  try {
    fs.rmSync(file, { force: true });
    const none = localTools();
    assert.deepEqual([none.reelChromeExe, none.reelPuppeteerDir, none.reelEngineScratchDir], ['', '', '']);
    fs.writeFileSync(file, JSON.stringify({ reelChromeExe: ' D:\\c\\chrome-headless-shell.exe ', reelPuppeteerDir: 'D:\\npx\\node_modules', reelEngineScratchDir: 'D:\\reel', reelOther: 'x', pythonExe: 5 }));
    const tools = localTools();
    assert.equal(tools.reelChromeExe, 'D:\\c\\chrome-headless-shell.exe');
    assert.equal(tools.reelPuppeteerDir, 'D:\\npx\\node_modules');
    assert.equal(tools.reelEngineScratchDir, 'D:\\reel');
    assert.equal(tools.pythonExe, '', 'a non-string value is ignored');
    assert.equal('reelOther' in tools, false);
  } finally {
    fs.rmSync(file, { force: true });
  }
  const listed = LOCAL_ONLY_SETTINGS.map((k) => k.join('.'));
  for (const name of ['engineReels.chromeExe', 'engineReels.puppeteerDir', 'engineReels.scratchDir', 'engineReels.modelsDir']) assert.ok(listed.includes(name), `${name} must be refused by PUT /api/settings`);
  assert.ok(Object.isFrozen(LOCAL_ONLY_SETTINGS));
});

// ---- the 3D models of the object shot (the kit folder, named on this PC only) ----

test('REEL_MODELS or reelModelsDir names the model folder; with neither, the engine gets no REEL_MODELS', win, () => {
  const none = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: {}, env: {}, isDir: noDir });
  assert.equal(none.modelsDir, '');
  assert.equal('REEL_MODELS' in buildEngineEnv(none, { REEL_MODELS: 'E:\\other' }), false);
  const named = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: { reelModelsDir: 'D:\\kit\\models' }, env: {}, isDir: noDir });
  assert.equal(named.modelsDir, 'D:\\kit\\models');
  assert.equal(buildEngineEnv(named, {}).REEL_MODELS, 'D:\\kit\\models');
  const env = resolveEngineConfig({ settings: ENGINE_REELS_DEFAULTS, tools: { reelModelsDir: 'D:\\kit\\models' }, env: { REEL_MODELS: 'E:\\kit' }, isDir: noDir });
  assert.equal(buildEngineEnv(env, {}).REEL_MODELS, 'E:\\kit');
});

test('only an object whose model file is in the folder is offered; no folder or a bad one offers none', win, () => {
  const clock = path.join('D:\\kit', 'alarm_clock_01', 'alarm_clock_01_1k.gltf');
  const exists = (file) => file === clock;
  assert.deepEqual(modelObjects(ENGINE_REELS_DEFAULTS, { tools: { reelModelsDir: 'D:\\kit' }, env: {}, exists }), ['alarm_clock_01']);
  assert.deepEqual(modelObjects(ENGINE_REELS_DEFAULTS, { tools: {}, env: {}, exists: () => true }), []);
  assert.deepEqual(modelObjects(ENGINE_REELS_DEFAULTS, { tools: { reelModelsDir: 'kit' }, env: {}, exists: () => true }), []);
});
