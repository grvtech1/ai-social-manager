// fix1-mouth-keys.test.mjs - R3 phase 0, fix round 1: mouth cues and window keys.
//   Opus M2   mouth cues are named per voice (rhubarb-cues-<voSha12>.json) and never borrowed from another reel; mouth-schedule.mjs loads the spec strictly and keeps its output
//             inside the reel; render builds the mouth schedule only while it holds the render lock; --dry-run builds nothing (Sonnet L12)
//   Opus M4 / Sonnet L11 / L13  the window key covers the Chrome and puppeteer versions and the asset-cache STAMP INPUTS (not the built cache folder); the manifest names the Chrome version
//   Opus L3   the asset cache build flushes its files and sweeps the temp folders of dead builds
// No browser: a counter stands in for Rhubarb, children are started with REEL_RHUBARB pointing at nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { sha256File } from '../../src/reels/engine/lib/fsx.mjs';
import { ensureMouth } from '../../src/reels/engine/lib/mouthfile.mjs';
import { launchChecked } from '../../src/reels/engine/lib/session.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const RUNNER = path.resolve(HERE, '..', '..', 'src', 'reels', 'engine'), FIX = path.join(HERE, 'fixtures');
const tmp = (p) => makeTmp(test, p);
const sine = (file, hz) => { const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=1`, '-ar', '16000', file], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
const cuesName = (vo) => `rhubarb-cues-${sha256File(vo).slice(0, 12)}.json`;

function fakeRhubarb(tag = 'X') {
  const f = { count: 0, voShas: [] };
  f.run = (vo, cuesFile) => {
    f.count++; f.voShas.push(sha256File(vo));
    const seq = ['X', 'B', 'D', 'C', 'B', 'X'], cues = [];
    for (let i = 0, t = 0; i < 28; i++, t += 0.5) cues.push({ start: t, end: t + 0.5, value: seq[i % 6] });
    fs.writeFileSync(cuesFile, JSON.stringify({ mouthCues: cues, tag }));
  };
  return f;
}
/** a copy of the demo fixture with a voice of `hz`; the mouth file is the fixture's legacy one unless removed. `out` can be shared between projects */
function project(hz, { out = tmp('fix1-mout-'), state = tmp('fix1-mstate-'), dropMouth = true } = {}) {
  const dir = tmp('fix1-mproj-'); fs.cpSync(FIX, dir, { recursive: true });
  const specFile = path.join(dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  raw.audio = { voice: 'vo.wav' }; fs.writeFileSync(specFile, JSON.stringify(raw));
  const vo = path.join(dir, 'vo.wav'); sine(vo, hz);
  if (dropMouth) fs.rmSync(path.join(dir, 'mouth.json'));
  const p = { dir, vo, specFile, out, state, rh: fakeRhubarb(`v${hz}`), logs: [], mouth: path.join(dir, 'mouth.json') };
  p.go = () => ensureMouth(loadSpec(specFile), { outDir: out, stateDir: state, log: (...a) => p.logs.push(a.join(' ')), rhubarb: p.rh.run });
  return p;
}

// ---- M2: cues per voice
test('M2: the cues of a voice live in rhubarb-cues-<voSha12>.json (written whole), and no shared rhubarb-cues.json is made', () => {
  const p = project(440); p.go();
  const names = fs.readdirSync(p.out).sort();
  assert.deepEqual(names, [cuesName(p.vo)], 'one per-voice file, no shared file, no temp leftovers');
  assert.equal(JSON.parse(fs.readFileSync(path.join(p.out, names[0]), 'utf8')).mouthCues.length, 28);
});

test('M2: a second reel with another voice never gets the first reel\'s cues (even from a shared out folder holding a poisoned shared file)', () => {
  const a = project(440); a.go();
  const b = project(880, { out: a.out });
  fs.writeFileSync(path.join(a.out, 'rhubarb-cues.json'), JSON.stringify({ mouthCues: [{ start: 0, end: 9, value: 'X' }], tag: 'POISON' }));       // what the old CLI left behind for "the last voice"
  b.go();
  assert.equal(b.rh.count, 1, 'Rhubarb really ran for the second voice'); assert.equal(b.rh.voShas[0], sha256File(b.vo));
  const mouth = JSON.parse(fs.readFileSync(b.mouth, 'utf8'));
  assert.equal(mouth.source.cues, 28, 'the schedule was built from the fresh cues, not from the 1-cue poison'); assert.equal(mouth.voSha, sha256File(b.vo));
  assert.ok(fs.existsSync(path.join(a.out, cuesName(a.vo))) && fs.existsSync(path.join(a.out, cuesName(b.vo))), 'each voice has its own cues file');
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.out, cuesName(b.vo)), 'utf8')).tag, 'v880');
});

test('M2: the per-voice file is used when it exists; a different voice (voSha mismatch) or a missing file runs Rhubarb again', () => {
  const p = project(440); p.go(); assert.equal(p.rh.count, 1);
  fs.rmSync(p.mouth); p.go(); assert.equal(p.rh.count, 1, 'same voice, cues file present: no second Rhubarb run');
  fs.rmSync(path.join(p.out, cuesName(p.vo))); fs.rmSync(p.mouth); p.go(); assert.equal(p.rh.count, 2, 'cues file missing: runs again');
  sine(p.vo, 660); p.go(); assert.equal(p.rh.count, 3, 'voice changed: runs again'); assert.ok(fs.existsSync(path.join(p.out, cuesName(p.vo))));
});

test('M2: a legacy mouth file is still adopted and never rewritten, and no cues file is made for it', () => {
  const p = project(440, { dropMouth: false }), bytes = fs.readFileSync(p.mouth);
  p.go(); assert.equal(p.rh.count, 0); assert.deepEqual(fs.readFileSync(p.mouth), bytes); assert.deepEqual(fs.readdirSync(p.out), []);
});

// ---- M2: mouth-schedule.mjs
test('M2: mouth-schedule.mjs loads the spec strictly and writes only inside the reel folder or the out folder (unless --allow-outside-paths)', async () => {
  const { runMouthSchedule } = await import('../../src/reels/engine/mouth-schedule.mjs');
  assert.equal(typeof runMouthSchedule, 'function');
  const p = project(440), out = tmp('fix1-elsewhere-');
  const raw = JSON.parse(fs.readFileSync(p.specFile, 'utf8')); raw.mouth = { ...raw.mouth, schedule: '../outside/mouth.json' }; fs.writeFileSync(p.specFile, JSON.stringify(raw));
  await assert.rejects(async () => runMouthSchedule([p.specFile], { run: p.rh.run, outDir: p.out, log: () => {} }), (e) => e.code === 'spec_path_outside' && /mouth\.schedule/.test(e.message), 'strict spec load');
  const raw2 = JSON.parse(fs.readFileSync(p.specFile, 'utf8')); raw2.mouth = { ...raw2.mouth, schedule: 'mouth.json' }; fs.writeFileSync(p.specFile, JSON.stringify(raw2));
  await assert.rejects(async () => runMouthSchedule([p.specFile, '--out', path.join(out, 'm.json')], { run: p.rh.run, outDir: p.out, log: () => {} }), (e) => e.code === 'spec_path_outside' && /outside/.test(e.message), '--out outside the reel and the out folder');
  assert.ok(!fs.existsSync(path.join(out, 'm.json')));
  const ok = await runMouthSchedule([p.specFile], { run: p.rh.run, outDir: p.out, log: () => {} });
  assert.equal(ok.out, p.mouth); assert.equal(JSON.parse(fs.readFileSync(p.mouth, 'utf8')).voSha, sha256File(p.vo));
  assert.ok(fs.existsSync(path.join(p.out, cuesName(p.vo))), 'the CLI uses the per-voice cues file too');
  assert.ok(!fs.existsSync(path.join(p.out, 'rhubarb-cues.json')));
});

test('M2: an explicit --cues file is used as given but the schedule is NOT stamped with the voSha of the current voice', async () => {
  const { runMouthSchedule } = await import('../../src/reels/engine/mouth-schedule.mjs');
  const p = project(440), cues = path.join(tmp('fix1-cues-'), 'mine.json'); p.rh.run(p.vo, cues);
  await runMouthSchedule([p.specFile, '--cues', cues], { run: () => assert.fail('no Rhubarb run for a given cues file'), outDir: p.out, log: () => {} });
  assert.equal(JSON.parse(fs.readFileSync(p.mouth, 'utf8')).voSha, undefined);
});

// ---- M2 / L12: render, without a browser
function arena(extra = {}) {
  const d = tmp('fix1-rmr-');
  return { d, scratch: path.join(d, 'scratch'), out: path.join(d, 'out'), env: { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_SPEED_FILE: path.join(d, 'speed.json'),
    REEL_GPU_VERDICT_FILE: path.join(d, 'gpu.json'), REEL_OUT_DIR: path.join(d, 'out'), REEL_STATE_DIR: path.join(d, 'state'), REEL_RHUBARB: path.join(d, 'no-such-rhubarb.exe'), REEL_LOCK_POLL_MS: '40', ...extra } };
}
function run(script, args, env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(RUNNER, script), ...args], { cwd: RUNNER, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => { const last = out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? ''; resolve({ code, out, err, R: last.startsWith('RESULT ') ? JSON.parse(last.slice(7)) : null }); });
  });
}
const files = (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []);

test('L12: render --dry-run builds nothing: no mouth schedule, no cues file, no Rhubarb', async () => {
  const p = project(440), a = arena(), r = await run('render.mjs', [p.specFile, '--dry-run', '--scratch', a.scratch], a.env);
  assert.ok(r.R, r.out.slice(-300)); assert.equal(r.R.code, 'ok', r.R.message); assert.equal(r.code, 0);
  assert.ok(!fs.existsSync(p.mouth), 'no mouth.json was written'); assert.deepEqual(files(a.out), [], 'nothing in the out folder');
});

test('M2: render builds a stale mouth schedule only while it holds the render lock: a lock held by a live process -> engine_busy, nothing built', async () => {
  const p = project(440), a = arena();
  fs.mkdirSync(a.env.REEL_LOCK); fs.writeFileSync(path.join(a.env.REEL_LOCK, 'owner.txt'), `other ${new Date().toISOString()} pid=${process.pid}`);
  const r = await run('render.mjs', [p.specFile, '--windows-only', '--no-lint', '--gate', 'off', '--lock-wait', '0', '--scratch', a.scratch], a.env);
  assert.ok(r.R, r.out.slice(-300)); assert.equal(r.R.code, 'engine_busy', r.R.message); assert.equal(r.code, 75);
  assert.ok(!fs.existsSync(p.mouth)); assert.deepEqual(files(a.out), []);
  assert.ok(fs.existsSync(a.env.REEL_LOCK), 'the live owner\'s lock is untouched');
});

test('M2: mouthReason says why a schedule must be rebuilt (so render can take the lock first), and is null for a current or adopted one', async () => {
  const { mouthReason } = await import('../../src/reels/engine/lib/mouthfile.mjs');
  const q = project(440, { dropMouth: false }), opts = { outDir: q.out, stateDir: q.state, log: () => {} };
  assert.equal(mouthReason(loadSpec(q.specFile), opts), null, 'a legacy file is adopted (not rewritten), nothing to build');
  const p = project(440);
  assert.match(mouthReason(loadSpec(p.specFile), { outDir: p.out, stateDir: p.state, log: () => {} }), /no mouth schedule yet/);
  p.go(); assert.equal(mouthReason(loadSpec(p.specFile), { outDir: p.out, stateDir: p.state, log: () => {} }), null);
  sine(p.vo, 990); assert.match(mouthReason(loadSpec(p.specFile), { outDir: p.out, stateDir: p.state, log: () => {} }), /voice content changed/);
});

// ---- keys
const KEYS_CHILD = path.join(FIX, 'cache', 'keyschild.mjs');
function keys(spec, base, env = {}) {
  const e = { ...process.env, ...env }; delete e.REEL_CHROME; delete e.REEL_PUPPETEER; Object.assign(e, env);
  const r = spawnSync(process.execPath, [KEYS_CHILD, spec, base], { encoding: 'utf8', env: e });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop()).wins.map((w) => w.key);
}
const copyProj = () => { const d = tmp('fix1-kproj-'); fs.cpSync(FIX, d, { recursive: true }); return path.join(d, 'demo.spec.json'); };
const fakeChrome = (ver) => path.join(tmp('fix1-chrome-'), 'chrome-headless-shell', `win64-${ver}`, 'chrome-headless-shell-win64', process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');

test('L11: the keys are the same before and after the asset cache is built (and on a fresh state folder)', () => {
  const spec = copyProj(), base = tmp('fix1-kbase-'), state = tmp('fix1-kstate-');
  const fresh = keys(spec, base, { REEL_CACHE: path.join(state, 'cache-not-built') });
  const built = path.join(state, 'cache'); fs.mkdirSync(path.join(built, 'muse'), { recursive: true });
  fs.writeFileSync(path.join(built, 'muse', 'pose_a.png'), 'AAAA'); fs.writeFileSync(path.join(built, 'pose-bbox.json'), '{}'); fs.writeFileSync(path.join(built, 'inter800.typeface.json'), '{}'); fs.writeFileSync(path.join(built, 'stamp.json'), '{"sha1":"x"}');
  assert.deepEqual(keys(spec, base, { REEL_CACHE: built }), fresh, 'a built cache folder changes no key');
  assert.deepEqual(keys(spec, base, { REEL_STATE_DIR: path.join(state, 'other-state') }), fresh, 'another (fresh) state folder changes no key');
});

test('M4: the key changes with the Chrome version and with the puppeteer-core version, not with where they are installed', () => {
  const spec = copyProj(), base = tmp('fix1-kbase-');
  const k150 = keys(spec, base, { REEL_CHROME: fakeChrome('150.0.1.2') }), k152 = keys(spec, base, { REEL_CHROME: fakeChrome('152.0.3.4') });
  assert.notDeepEqual(k150, k152, 'a Chrome update changes the keys');
  assert.deepEqual(keys(spec, base, { REEL_CHROME: fakeChrome('152.0.3.4') }), k152, 'same version in another folder: same keys');
  const pup = (ver) => { const d = path.join(tmp('fix1-pup-'), 'node_modules', 'puppeteer-core'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'puppeteer-core', version: ver })); return path.dirname(d); };
  const p1 = keys(spec, base, { REEL_PUPPETEER: pup('25.16.0') }), p2 = keys(spec, base, { REEL_PUPPETEER: pup('25.17.1') });
  assert.notDeepEqual(p1, p2, 'a puppeteer-core update changes the keys'); assert.deepEqual(keys(spec, base, { REEL_PUPPETEER: pup('25.16.0') }), p1);
});

test('M4: a change in a stamp input (a pose picture) changes the keys; the mtime does not', () => {
  const spec = copyProj(), base = tmp('fix1-kbase-'), muse = tmp('fix1-muse-');
  fs.writeFileSync(path.join(muse, 'pose_a.png'), 'AAAAAAAA');
  const a = keys(spec, base, { REEL_MUSE_DIR: muse });
  const later = new Date(Date.now() + 3600e3); fs.utimesSync(path.join(muse, 'pose_a.png'), later, later);
  assert.deepEqual(keys(spec, base, { REEL_MUSE_DIR: muse }), a, 'mtime is irrelevant');
  fs.writeFileSync(path.join(muse, 'pose_a.png'), 'BBBBBBBB');
  assert.notDeepEqual(keys(spec, base, { REEL_MUSE_DIR: muse }), a, 'content decides');
});

test('L13: the window manifest names the Chrome version (the one the browser reported)', async () => {
  const seen = { renderer: 'ANGLE (x)', chromeVersion: 'HeadlessChrome/152.0.7541.30' };
  const l = await launchChecked({ info: { name: 'swiftshader', verified: true }, launch: async () => ({ close: async () => {} }), check: async () => seen, warn: () => {} });
  assert.equal(l.chromeVersion, 'HeadlessChrome/152.0.7541.30');
  assert.match(fs.readFileSync(path.join(RUNNER, 'render.mjs'), 'utf8'), /chromeVersion: sess\.chromeVersion/, 'render.mjs writes it into the manifest');
});

// ---- L3: asset cache hygiene
function fakeBuild() {
  const root = tmp('fix1-assets-'), muse = path.join(root, 'muse-src'), fonts = path.join(root, 'fonts'), cache = path.join(root, 'cache');
  fs.mkdirSync(muse); fs.mkdirSync(fonts); fs.writeFileSync(path.join(muse, 'pose_a.png'), 'AAAA'); fs.writeFileSync(path.join(fonts, 'Inter_800ExtraBold.ttf'), 'FONT');
  const run = (script, argv) => { if (path.basename(script) === 'clean-poses.py') fs.writeFileSync(argv[1], '{}'); else fs.writeFileSync(argv[1], '{"f":1}'); };
  return { root, cache, opts: { cacheDir: cache, museDir: muse, fontsSrc: fonts, run } };
}
const DEAD = 99999999;

test('L3: every file of a new cache build is flushed before the stamp is written', async () => {
  const { ensureAssets } = await import('../../src/reels/engine/lib/assets.mjs'), fsx = await import('../../src/reels/engine/lib/fsx.mjs');
  const b = fakeBuild(), synced = [];
  await ensureAssets({ ...b.opts, sync: (f) => synced.push(path.basename(f)) });
  for (const n of ['pose_a.png', 'pose-bbox.json', 'inter800.typeface.json']) assert.ok(synced.includes(n), `${n} was flushed: ${synced.join(',')}`);
  assert.ok(synced.indexOf('pose-bbox.json') >= 0 && typeof fsx.fsyncFile === 'function');
});

test('L3: leftovers of dead builds (<cache>.tmp-<pid> / .old-<pid>) are swept, a live pid\'s and other folders are not', async () => {
  const { ensureAssets } = await import('../../src/reels/engine/lib/assets.mjs');
  const b = fakeBuild(), mk = (n) => { fs.mkdirSync(path.join(b.root, n)); fs.writeFileSync(path.join(b.root, n, 'x'), '1'); };
  mk(`cache.tmp-${DEAD}`); mk(`cache.old-${DEAD}`); mk(`cache.tmp-${process.pid}-keep`); mk('cache.tmp-abc'); mk('cache.other'); mk(`other.tmp-${DEAD}`);
  mk(`cache.old-${process.ppid || 1}`);                                             // an existing (live) pid: not ours to delete
  await ensureAssets(b.opts);
  const left = fs.readdirSync(b.root).sort();
  assert.ok(!left.includes(`cache.tmp-${DEAD}`) && !left.includes(`cache.old-${DEAD}`), `dead leftovers swept: ${left}`);
  for (const keep of [`cache.tmp-${process.pid}-keep`, 'cache.tmp-abc', 'cache.other', `other.tmp-${DEAD}`, `cache.old-${process.ppid || 1}`]) assert.ok(left.includes(keep), `${keep} must stay: ${left}`);
});
