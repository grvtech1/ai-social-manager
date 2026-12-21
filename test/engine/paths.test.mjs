// paths.test.mjs - F2: every machine path is configurable (env, settings file, derived defaults), tools are discovered and pinned, nothing is hard-coded, plus the
// session helpers that live next to the paths (free-space check, throw-away Chrome profile folders) and doctor.mjs. No browser.
// lib/paths.mjs computes its constants when it loads, so most tests run it in a child process with a prepared environment.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { HERE } from './helpers.mjs';
import * as P from '../../src/reels/engine/lib/paths.mjs';
import { cleanStaleProfiles } from '../../src/reels/engine/lib/session.mjs';

const { freeMB, requireFreeSpace, SYSTEM_DRIVE } = P;
const RUNNER = path.resolve(HERE, '..', '..', 'src', 'reels', 'engine');
const PATHS_URL = pathToFileURL(path.join(RUNNER, 'lib/paths.mjs')).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paths-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const baseEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^REEL_/i.test(k)));
/** run `body` (it sees `p` = the lib/paths.mjs module and prints one JSON value) in a fresh node with env over a REEL_-free environment */
function child(env, body) {
  const code = `const p = await import('${PATHS_URL}'); const out = await (async () => { ${body} })(); console.log(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...baseEnv(), ...env } });
  let out = null;
  try { out = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* the import failed */ }
  return { status: r.status, out, stderr: r.stderr };
}
const NAMES = ['OUT_DIR', 'RHUBARB', 'MUSE_DIR', 'MUSE_RIG_JS', 'FONTS_SRC', 'VENDOR_DIR', 'MUSE_EVAL', 'SYSFONT', 'STATE_DIR', 'SHARED_DIR', 'CACHE_DIR', 'SCRATCH', 'LOCK', 'QUEUE_DIR', 'SPEED_FILE',
  'FX_LOCK', 'CHROME', 'PUPPETEER_MODULES', 'PY', 'FFMPEG', 'FFPROBE'];
const consts = (env) => { const r = child(env, `return Object.fromEntries(${JSON.stringify(NAMES)}.map((n) => [n, p[n]]));`); assert.equal(r.status, 0, r.stderr); return r.out; };
const same = (a, b) => path.resolve(String(a).replace(/[\\/]+$/, '')) === path.resolve(String(b).replace(/[\\/]+$/, ''));

// env name -> exported constant; 'cmd' values are command names (kept as given), the others are paths (made absolute)
const OVERRIDES = [
  ['REEL_OUT_DIR', 'OUT_DIR'], ['REEL_RHUBARB', 'RHUBARB'], ['REEL_MUSE_DIR', 'MUSE_DIR'], ['REEL_MUSE_RIG', 'MUSE_RIG_JS'], ['REEL_FONTS', 'FONTS_SRC'], ['REEL_VENDOR', 'VENDOR_DIR'],
  ['REEL_MUSE_EVAL', 'MUSE_EVAL'], ['REEL_SYSFONT', 'SYSFONT'], ['REEL_STATE_DIR', 'STATE_DIR'], ['REEL_SHARED_DIR', 'SHARED_DIR'],
  ['REEL_PUPPETEER', 'PUPPETEER_MODULES'], ['REEL_CHROME', 'CHROME'], ['REEL_PY', 'PY'], ['REEL_CACHE', 'CACHE_DIR'], ['REEL_SCRATCH', 'SCRATCH'], ['REEL_LOCK', 'LOCK'],
  ['REEL_QUEUE', 'QUEUE_DIR'], ['REEL_SPEED_FILE', 'SPEED_FILE'], ['REEL_FX_LOCK', 'FX_LOCK'], ['REEL_FFMPEG', 'FFMPEG', 'cmd'], ['REEL_FFPROBE', 'FFPROBE', 'cmd'],
];

test('each REEL_* override is honoured (the old names and the new ones)', () => {
  const env = Object.fromEntries(OVERRIDES.map(([e, , kind]) => [e, kind === 'cmd' ? `cmd-${e}` : path.join(tmp, 'over', e)]));
  const got = consts(env);
  for (const [e, name, kind] of OVERRIDES) {
    if (kind === 'cmd') assert.equal(got[name], env[e], `${e} -> ${name}`);
    else assert.ok(same(got[name], env[e]), `${e} -> ${name}: got ${got[name]}, want ${env[e]}`);
  }
});

test('the settings file is read; env beats the file; a relative value is relative to the file; an unknown key or a wrong type fails with a clear message', () => {
  const dir = path.join(tmp, 'settings'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'local.settings.json');
  fs.writeFileSync(file, JSON.stringify({ rhubarb: path.join(tmp, 'from-file', 'rhubarb.exe'), fonts: 'fonts-rel', scratch: path.join(tmp, 'file-scratch'), sharedDir: path.join(tmp, 'file-shared') }));
  let got = consts({ REEL_SETTINGS: file });
  assert.ok(same(got.RHUBARB, path.join(tmp, 'from-file', 'rhubarb.exe')));
  assert.ok(same(got.FONTS_SRC, path.join(dir, 'fonts-rel')), 'relative to the settings file');
  assert.ok(same(got.SCRATCH, path.join(tmp, 'file-scratch')));
  assert.ok(same(got.SHARED_DIR, path.join(tmp, 'file-shared')) && same(got.LOCK, path.join(tmp, 'file-shared', 'reel-render.lock')), 'a derived default follows the shared dir from the file');
  got = consts({ REEL_SETTINGS: file, REEL_RHUBARB: path.join(tmp, 'from-env', 'rhubarb.exe') });
  assert.ok(same(got.RHUBARB, path.join(tmp, 'from-env', 'rhubarb.exe')), 'env beats the file');
  assert.ok(same(got.SCRATCH, path.join(tmp, 'file-scratch')), 'the file still sets what env does not');

  for (const [bad, want] of [[{ rhubarbb: 'x' }, /rhubarbb/], [{ rhubarb: 5 }, /rhubarb/], [[1], /object/]]) {
    fs.writeFileSync(file, JSON.stringify(bad));
    const r = child({ REEL_SETTINGS: file }, 'return 1;');
    assert.notEqual(r.status, 0, JSON.stringify(bad)); assert.match(r.stderr, want); assert.match(r.stderr, new RegExp(path.basename(file).replace('.', '\\.')));
  }
  const missing = child({ REEL_SETTINGS: path.join(dir, 'nope.json') }, 'return 1;');
  assert.notEqual(missing.status, 0); assert.match(missing.stderr, /nope\.json/);
});

test('derived defaults: shared dir -> state dir (per runner) -> cache; scratch, lock, queue, speed file and fx lock follow the shared dir', () => {
  const shared = path.join(tmp, 'shared');
  const got = consts({ REEL_SHARED_DIR: shared });
  const id = child({}, 'return p.RUNNER_ID;').out;
  assert.match(id, /^[\w.-]+-[0-9a-f]{6}$/);
  assert.ok(same(got.STATE_DIR, path.join(shared, 'reel-engine-state', id)));
  assert.ok(same(got.CACHE_DIR, path.join(shared, 'reel-engine-state', id, 'cache')), 'each runner folder has its own cache');
  assert.ok(same(got.SCRATCH, path.join(shared, 'reel-engine-scratch')));
  assert.ok(same(got.LOCK, path.join(shared, 'reel-render.lock')) && same(got.QUEUE_DIR, path.join(shared, 'reel-render-queue')));
  assert.ok(same(got.SPEED_FILE, path.join(shared, 'reel-engine-speed.json')) && same(got.FX_LOCK, path.join(shared, 'fx-test.lock')));
  assert.ok(same(got.OUT_DIR, path.join(RUNNER, 'out')));
  const dflt = consts({});
  assert.ok(same(dflt.SHARED_DIR, process.platform === 'win32' ? `${SYSTEM_DRIVE}/tmp` : os.tmpdir()), 'default = <system drive>/tmp, so the lock does not move on this machine');
  assert.ok(same(dflt.FONTS_SRC, path.join(RUNNER, '..', '..', '..', '..', 'ai-social-manager', 'assets', 'fonts')), 'the fonts come from the app folder next to AI-PopUp-work');
  assert.ok(dflt.SYSFONT === null || /arial\.ttf$/i.test(dflt.SYSFONT));
});

test('SCRATCH never depends on D: (or any drive) existing: the same text, whatever drives there are', () => {
  const src = fs.readFileSync(path.join(RUNNER, 'lib/paths.mjs'), 'utf8');
  assert.ok(!/existsSync\(\s*['"`][A-Za-z]:/.test(src), 'no drive probing');
  assert.ok(same(consts({ REEL_SHARED_DIR: path.join(tmp, 's1') }).SCRATCH, path.join(tmp, 's1', 'reel-engine-scratch')));
});

// ---- no user name, drive letter, GPU or Chrome version in anything the runner ships (static scan of the code, comments and tests left out)
function codeOf(file) {
  return fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
}
// this PC's own user name is read from the machine (4+ characters, so a short name does not match everywhere): no name has to be written in this file
const userName = (() => { try { return os.userInfo().username; } catch { return ''; } })();
const USER_RULE = userName.length >= 4 ? [[new RegExp(userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), 'a user name']] : [];
const jsUnder = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsUnder(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
test('no default contains a user name, a literal drive or a tool version (static scan of *.mjs, lib/*.mjs and vendor-stage/**/*.js)', () => {
  const files = [...fs.readdirSync(RUNNER).filter((f) => f.endsWith('.mjs')).map((f) => path.join(RUNNER, f)), ...fs.readdirSync(path.join(RUNNER, 'lib')).filter((f) => f.endsWith('.mjs')).map((f) => path.join(RUNNER, 'lib', f)), ...jsUnder(path.join(RUNNER, 'vendor-stage'))];
  const RULES = [[/(?<![A-Za-z0-9])[A-Za-z]:(?:\/|\\\\)/, 'a literal drive path'], ...USER_RULE, [/['"`]D:/, 'D:'], [/win64-\d/, 'a Chrome version folder'], [/_npx[/\\][0-9a-f]{8,}/, 'an npx hash folder'], [/\b15\d\.0\.\d+\.\d+/, 'a Chrome version']];
  const hits = [];
  for (const f of files) codeOf(f).split('\n').forEach((line, i) => { for (const [re, what] of RULES) if (re.test(line)) hits.push(`${path.relative(RUNNER, f)}:${i + 1} ${what}: ${line.trim().slice(0, 100)}`); });
  assert.deepEqual(hits, []);
});

test('review.mjs takes its font from the system font setting, not from a literal path', () => {
  assert.match(fs.readFileSync(path.join(RUNNER, 'review.mjs'), 'utf8'), /SYSFONT/);
});

// ---- discovery of the tools that are not named by env or settings
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); };
const fakeNpm = (name, versions) => { const root = path.join(tmp, name); for (const [hash, v] of Object.entries(versions)) writeJson(path.join(root, '_npx', hash, 'node_modules', 'puppeteer-core', 'package.json'), { name: 'puppeteer-core', version: v }); return root; };
const exe = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
const fakeChrome = (name, versions) => {
  const root = path.join(tmp, name);
  for (const v of versions) { const f = path.join(root, 'chrome-headless-shell', `${process.platform === 'win32' ? 'win64' : 'linux64'}-${v}`, 'chrome-headless-shell-x', exe); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); }
  return root;
};

test('discovery finds puppeteer-core by the pinned version in a fake npx cache (highest match; a path order breaks ties) and nothing when none matches', () => {
  const npm = fakeNpm('npm1', { ccc: '26.0.0', bbb: '25.15.2', aaa: '25.16.0', zzz: '25.16.3', yyy: '25.16.3' });
  assert.equal(P.findPuppeteer({ npmCache: npm })?.version, '25.16.3', 'default pin 25.16.x');
  assert.ok(P.findPuppeteer({ npmCache: npm }).modules.includes(`${path.sep}yyy${path.sep}`), 'same version twice: the lower path name wins');
  assert.equal(P.findPuppeteer({ npmCache: npm, pin: '25.15.x' })?.version, '25.15.2');
  assert.equal(P.findPuppeteer({ npmCache: npm, pin: '25.16.0' })?.version, '25.16.0');
  assert.equal(P.findPuppeteer({ npmCache: npm, pin: '27.x' }), null);
  assert.equal(P.findPuppeteer({ npmCache: path.join(tmp, 'no-such-cache') }), null);
});

test('discovery finds chrome-headless-shell (highest version, or the pinned one) in a fake tree', () => {
  const root = fakeChrome('chrome1', ['151.0.1.1', '152.0.7977.30', '99.0.0.1']);
  assert.match(P.findChrome({ root })?.version, /^152\.0\.7977\.30$/);
  assert.ok(P.findChrome({ root }).exe.endsWith(exe));
  assert.equal(P.findChrome({ root, pin: '151' })?.version, '151.0.1.1');
  assert.equal(P.findChrome({ root, pin: '152.0.7977.30' })?.version, '152.0.7977.30');
  assert.equal(P.findChrome({ root, pin: '153' }), null);
  assert.equal(P.findChrome({ root: path.join(tmp, 'no-such-chrome') }), null);
});

test('puppeteer() refuses to start with tool_missing when no installed puppeteer-core matches the pin; a pin in the settings file is honoured', () => {
  const npm = fakeNpm('npm2', { aaa: '26.0.0' }), home = path.join(tmp, 'home2');
  const env = { npm_config_cache: npm, USERPROFILE: home, HOME: home };
  const r = child(env, 'try { p.puppeteer(); return { ok: true }; } catch (e) { return { code: e.code, message: e.message }; }');
  assert.equal(r.out.code, 'tool_missing'); assert.match(r.out.message, /25\.16\.x/); assert.match(r.out.message, /26\.0\.0/);
  const file = path.join(tmp, 'pin.json'); fs.writeFileSync(file, JSON.stringify({ puppeteerVersion: '26.x' }));
  const ok = child({ ...env, REEL_SETTINGS: file }, 'return { modules: p.PUPPETEER_MODULES };');
  assert.ok(String(ok.out.modules).includes(`${path.sep}aaa${path.sep}`), ok.stderr);
  const okChrome = child({ ...env, REEL_SETTINGS: file }, 'return { chrome: p.CHROME };');
  assert.equal(okChrome.out.chrome, null, 'no chrome in the fake home: null, and a launch says tool_missing instead of a path error');
});

test('chrome is discovered under the home folder (~/.cache/hyperframes/chrome) when REEL_CHROME is not set', () => {
  const home = path.join(tmp, 'home3'), root = path.join(home, '.cache', 'hyperframes', 'chrome');
  fakeChrome(path.relative(tmp, root), ['152.0.7977.30']);
  const r = child({ USERPROFILE: home, HOME: home }, 'return { chrome: p.CHROME };');
  assert.ok(r.out.chrome && path.resolve(r.out.chrome).startsWith(path.resolve(home) + path.sep) && r.out.chrome.includes('152.0.7977.30') && r.out.chrome.endsWith(exe), JSON.stringify(r.out));
});

// ---- the free-space check reads the system drive AND the scratch drive; it throws disk_low (retryable) instead of exiting
test('the free-space check reads SystemDrive and the drive of the scratch folder; low space is an EngineError disk_low', () => {
  const asked = [], other = process.platform === 'win32' ? 'X:/scratch/here' : '/scratch/here', rootOf = (p) => path.parse(path.resolve(p)).root;
  requireFreeSpace(600, [other], { free: (d) => { asked.push(rootOf(d)); return 5000; } });
  assert.deepEqual([...asked].sort(), [...new Set([rootOf(SYSTEM_DRIVE + path.sep), rootOf(other)])].sort());
  asked.length = 0;
  requireFreeSpace(600, [path.join(SYSTEM_DRIVE + path.sep, 'tmp', 'scratch')], { free: (d) => { asked.push(d); return 5000; } });
  assert.equal(asked.length, 1, 'scratch on the system drive: asked once');
  assert.throws(() => requireFreeSpace(600, [other], { free: (d) => (rootOf(d) === rootOf(other) ? 100 : 5000) }), (e) => e.code === 'disk_low' && e.details.freeMB === 100 && /100 MB/.test(e.message));
  assert.ok(freeMB(os.tmpdir()) > 0);
});

// ---- throw-away Chrome profile folders: the ones of dead sessions are swept, live ones and strangers stay
test('cleanStaleProfiles removes <pid>-<ms> folders of dead processes only', () => {
  const dead = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  const deadPid = Number(dead.stdout.trim()), root = path.join(tmp, 'profiles');
  for (const n of [`${deadPid}-111`, `${process.pid}-222`, 'notes', 'x-1']) { fs.mkdirSync(path.join(root, n, 'Default'), { recursive: true }); fs.writeFileSync(path.join(root, n, 'Default', 'Cookies'), 'c'); }
  fs.writeFileSync(path.join(root, '123-4.txt'), 'file');
  assert.deepEqual(cleanStaleProfiles(root), [`${deadPid}-111`]);
  assert.deepEqual(fs.readdirSync(root).sort(), ['123-4.txt', 'notes', `${process.pid}-222`, 'x-1'].sort());
  assert.deepEqual(cleanStaleProfiles(path.join(tmp, 'no-profiles')), []);
});

// ---- doctor.mjs: the first command on a new laptop
test('doctor.mjs prints every resolved path with exists/MISSING, the tool versions and where the settings came from; a missing tool exits 1', () => {
  const run = (env) => spawnSync(process.execPath, [path.join(RUNNER, 'doctor.mjs')], { encoding: 'utf8', env: { ...baseEnv(), ...env }, timeout: 60000 });
  const r = run({});
  for (const n of ['OUT_DIR', 'RHUBARB', 'MUSE_DIR', 'MUSE_RIG_JS', 'FONTS_SRC', 'VENDOR_DIR', 'SHARED_DIR', 'STATE_DIR', 'CACHE_DIR', 'SCRATCH', 'LOCK', 'CHROME', 'PUPPETEER_MODULES', 'FFMPEG', 'PY']) assert.match(r.stdout, new RegExp(`^${n}\\s`, 'm'), n);
  assert.match(r.stdout, /puppeteer-core\s+\d+\.\d+\.\d+/); assert.match(r.stdout, /settings file/i);
  assert.ok(/ok\b/.test(r.stdout) || /MISSING/.test(r.stdout));
  const bad = run({ REEL_CHROME: path.join(tmp, 'no-chrome.exe') });
  assert.equal(bad.status, 1); assert.match(bad.stdout, /^CHROME\s.*MISSING/m);
  const last = bad.stdout.trim().split('\n').pop();
  assert.ok(last.startsWith('RESULT '), 'the last line is the RESULT (lib/result.mjs)');
  const o = JSON.parse(last.slice(7)); assert.deepEqual([o.tool, o.ok, o.code, o.exit], ['doctor', false, 'tool_missing', 1]);
  // the first-laptop mistake: a settings file that is missing or broken must still end in a RESULT (usage, exit 1), not in a stack trace
  const broken = run({ REEL_SETTINGS: path.join(tmp, 'no-such-settings.json') });
  assert.equal(broken.status, 1);
  const lb = broken.stdout.trim().split('\n').pop();
  assert.ok(lb.startsWith('RESULT '), `no RESULT after a bad settings file; stdout: ${broken.stdout}; stderr: ${broken.stderr.slice(0, 200)}`);
  const ob = JSON.parse(lb.slice(7)); assert.deepEqual([ob.tool, ob.ok, ob.code, ob.exit], ['doctor', false, 'usage', 1]); assert.match(ob.message, /no-such-settings/);
});
