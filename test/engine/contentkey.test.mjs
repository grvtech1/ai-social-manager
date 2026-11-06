// contentkey.test.mjs - F7 content-keyed cache (R3 phase 0, package B): no file time reaches a window key, the cleaned-pose / typeface cache is built atomically and
// rebuilt when an input CHANGES (content, never mtime), and a copied reel + copied cache hit every window. No browser; the cache build runs a fake python.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { commitWindow, winFile } from '../../src/reels/engine/lib/windows.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine');
const FIX = path.join(HERE, 'fixtures'), KEYS_CHILD = path.join(FIX, 'cache', 'keyschild.mjs');
const tmp = (p) => makeTmp(test, p);
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');

function walk(dir, fn) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); fn(f); if (e.isDirectory()) walk(f, fn); } }
function touchAll(dir, when) { walk(dir, (f) => fs.utimesSync(f, when, when)); fs.utimesSync(dir, when, when); }
function tree(dir) { const out = []; walk(dir, (f) => { if (fs.statSync(f).isFile()) out.push(`${path.relative(dir, f).split(path.sep).join('/')}=${sha1(fs.readFileSync(f))}`); }); return sha1(out.sort().join('\n')); }
/** change a file's bytes but keep its size and its times: nothing a size/mtime check could see */
function sneakyEdit(file, text) { const st = fs.statSync(file); fs.writeFileSync(file, text); assert.equal(fs.statSync(file).size, st.size); fs.utimesSync(file, st.atime, st.mtime); }

function engineCache() {
  const d = tmp('ck-cache-');
  fs.mkdirSync(path.join(d, 'muse'));
  fs.writeFileSync(path.join(d, 'muse', 'pose_a.png'), 'AAAAAAAA'); fs.writeFileSync(path.join(d, 'pose-bbox.json'), '{"pose_a":[1,2,3]}'); fs.writeFileSync(path.join(d, 'inter800.typeface.json'), '{"f":1}');
  return d;
}
function keysIn(spec, scratchBase, cache, env = {}) {
  const r = spawnSync(process.execPath, [KEYS_CHILD, spec, scratchBase], { encoding: 'utf8', env: { ...process.env, REEL_CACHE: cache, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('dirDigest hashes contents and relative paths, not file times, not the folder it lives in', async () => {
  const { dirDigest } = await import('../../src/reels/engine/lib/segkey.mjs');
  assert.equal(typeof dirDigest, 'function');
  const a = engineCache(), before = dirDigest(a);
  touchAll(a, new Date()); assert.equal(dirDigest(a), before, 'touching every file changes nothing');
  const b = tmp('ck-copy-'); fs.cpSync(a, b, { recursive: true }); touchAll(b, new Date('2031-05-05')); assert.equal(dirDigest(b), before, 'a copy elsewhere with other times');
  fs.writeFileSync(path.join(a, 'pose-bbox.json'), '{"pose_a":[9,2,3]}'); fs.utimesSync(path.join(a, 'pose-bbox.json'), new Date('2029-02-02'), new Date('2029-02-02'));
  assert.notEqual(dirDigest(a), before, 'same size, other content (the per-process memo of fileDigest re-reads when a file time moves; a fresh process sees the same-time case: next test)');
  const c = tmp('ck-ren-'); fs.cpSync(b, c, { recursive: true }); fs.renameSync(path.join(c, 'pose-bbox.json'), path.join(c, 'pose-bbox2.json')); assert.notEqual(dirDigest(c), before, 'a renamed file');
  assert.equal(dirDigest(path.join(a, 'nope')), 'missing');
});

test('touching every file (utimes now) changes no key', () => {
  const proj = tmp('ck-proj-'); fs.cpSync(FIX, proj, { recursive: true });
  const spec = path.join(proj, 'demo.spec.json'), cache = engineCache(), base = tmp('ck-base-');
  const a = keysIn(spec, base, cache);
  touchAll(cache, new Date(Date.now() + 60000)); touchAll(proj, new Date(Date.now() + 60000));
  const b = keysIn(spec, base, cache);
  assert.deepEqual(b.wins.map((w) => w.key), a.wins.map((w) => w.key));
});

// fix round 1 (Sonnet L11): the key covers the INPUTS the asset cache is built from (poses, the two tool scripts, the font), not the built folder - so it is the same before and after the
// cache is built. (This test used to edit the built cache and expect every key to change.)
test('a change in a stamp input of the asset cache (a pose picture) that keeps size and times still changes every key; the built cache folder is not part of the key', () => {
  const proj = tmp('ck-proj-'); fs.cpSync(FIX, proj, { recursive: true });
  const spec = path.join(proj, 'demo.spec.json'), cache = engineCache(), base = tmp('ck-base-'), muse = tmp('ck-muse-');
  fs.writeFileSync(path.join(muse, 'pose_a.png'), 'AAAAAAAA');
  const a = keysIn(spec, base, cache, { REEL_MUSE_DIR: muse });
  sneakyEdit(path.join(cache, 'muse', 'pose_a.png'), 'BBBBBBBB');
  assert.deepEqual(keysIn(spec, base, cache, { REEL_MUSE_DIR: muse }).wins.map((w) => w.key), a.wins.map((w) => w.key), 'the built cache is a function of its inputs: editing it changes no key');
  sneakyEdit(path.join(muse, 'pose_a.png'), 'CCCCCCCC');
  const b = keysIn(spec, base, cache, { REEL_MUSE_DIR: muse });
  assert.ok(a.wins.every((w, i) => w.key !== b.wins[i].key), 'every window key changed');
});

test('copying the reel and the runner cache to new paths with --reel-id -> all windows hit', () => {
  const proj = tmp('ck-proj-'); fs.cpSync(FIX, proj, { recursive: true });
  const spec = path.join(proj, 'demo.spec.json'), cache = engineCache(), base = tmp('ck-base-');
  const a = keysIn(spec, base, cache);
  assert.equal(a.wins.length, 4); assert.equal(a.hits, 0);
  const tpl = path.join(tmp('ck-tpl-'), 't.mp4');
  const f = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x284:rate=30', '-frames:v', '90', '-c:v', 'libx264', '-g', '30', '-pix_fmt', 'yuv420p', tpl], { encoding: 'utf8' });
  assert.equal(f.status, 0, f.stderr);
  for (const w of a.wins) {
    const part = winFile(a.scratch, w).replace(/\.mp4$/, '.part.mp4'); fs.mkdirSync(path.dirname(part), { recursive: true }); fs.copyFileSync(tpl, part);
    commitWindow(a.scratch, w, part, { gate: { ok: null, skipped: true }, gpu: 'fake', frames: 90 });
  }
  assert.equal(keysIn(spec, base, cache).hits, 4, 'control: the original paths hit');
  const proj2 = tmp('ck-proj2-'), cache2 = tmp('ck-cache2-'), base2 = tmp('ck-base2-');
  fs.cpSync(proj, proj2, { recursive: true }); fs.cpSync(cache, cache2, { recursive: true }); fs.cpSync(base, base2, { recursive: true });
  touchAll(cache2, new Date('2031-01-01')); touchAll(proj2, new Date('2031-01-01'));
  const b = keysIn(path.join(proj2, 'demo.spec.json'), base2, cache2);
  assert.deepEqual(b.wins.map((w) => w.key), a.wins.map((w) => w.key));
  assert.equal(b.hits, 4, 'every window of the copy is cached');
});

// ---- the asset cache (cleaned poses + bbox + typeface)

/** a fake "python": clean-poses.py appends -clean to every pose and writes a bbox of content hashes, make-typeface.py writes a json of the font text */
function fakeAssets() {
  const root = tmp('ck-assets-'), muse = path.join(root, 'muse-src'), fonts = path.join(root, 'fonts'), cache = path.join(root, 'cache');
  fs.mkdirSync(muse); fs.mkdirSync(fonts);
  for (const [n, t] of [['pose_a.png', 'AAAA'], ['pose_b.png', 'BBBB'], ['muse-rig.json', '{"rig":1}']]) fs.writeFileSync(path.join(muse, n), t);
  fs.writeFileSync(path.join(fonts, 'Inter_800ExtraBold.ttf'), 'FONT-1');
  const env = { root, muse, fonts, cache, calls: [], failOn: null };
  env.run = (script, argv) => {
    const name = path.basename(script); env.calls.push(name);
    if (env.failOn === name) throw new Error('boom in ' + name);
    if (name === 'clean-poses.py') {
      const [dir, bbox] = argv, out = {};
      for (const f of fs.readdirSync(dir).filter((x) => /^pose_.*\.png$/.test(x))) { fs.appendFileSync(path.join(dir, f), '-clean'); out[f] = sha1(fs.readFileSync(path.join(dir, f))); }
      fs.writeFileSync(bbox, JSON.stringify(out));
    } else fs.writeFileSync(argv[1], JSON.stringify({ font: fs.readFileSync(argv[0], 'utf8') }));
  };
  env.opts = { cacheDir: cache, museDir: muse, fontsSrc: fonts, run: env.run };
  return env;
}
const ensure = async (env) => (await import('../../src/reels/engine/lib/assets.mjs')).ensureAssets(env.opts);

test('the asset cache is built once, stamped last, and left alone while the inputs are the same', async () => {
  const e = fakeAssets(), r = await ensure(e);
  assert.deepEqual(e.calls, ['clean-poses.py', 'make-typeface.py']);
  assert.equal(r.muse, path.join(e.cache, 'muse')); assert.equal(r.bbox, path.join(e.cache, 'pose-bbox.json')); assert.equal(r.typeface, path.join(e.cache, 'inter800.typeface.json'));
  assert.equal(fs.readFileSync(path.join(e.cache, 'muse', 'pose_a.png'), 'utf8'), 'AAAA-clean'); assert.ok(fs.existsSync(path.join(e.cache, 'muse', 'muse-rig.json')));
  assert.deepEqual(r.poseBBox, JSON.parse(fs.readFileSync(r.bbox, 'utf8')));
  assert.ok(fs.existsSync(path.join(e.cache, 'stamp.json')));
  assert.deepEqual(fs.readdirSync(e.root).sort(), ['cache', 'fonts', 'muse-src'], 'no temp folder is left behind');
  await ensure(e); assert.equal(e.calls.length, 2, 'second call: nothing rebuilt');
});

test('a changed pose picture rebuilds the cleaned cache (content decides, not file times)', async () => {
  const e = fakeAssets(), first = await ensure(e);
  sneakyEdit(path.join(e.muse, 'pose_a.png'), 'ZZZZ');                      // same size, same mtime: only the content differs
  const second = await ensure(e);
  assert.equal(e.calls.length, 4, 'rebuilt: both tools ran again');
  assert.equal(fs.readFileSync(path.join(e.cache, 'muse', 'pose_a.png'), 'utf8'), 'ZZZZ-clean');
  assert.notDeepEqual(second.poseBBox, first.poseBBox);
});

test('file times never decide a rebuild: touching the cache, the poses and the font changes nothing', async () => {
  const e = fakeAssets(); await ensure(e);
  const when = new Date(Date.now() + 3600e3);
  touchAll(e.cache, when); touchAll(e.muse, when); touchAll(e.fonts, when);
  await ensure(e); assert.equal(e.calls.length, 2);
});

test('a new font file or a missing stamp rebuilds; the stamp names the tool scripts it covers', async () => {
  const e = fakeAssets(); await ensure(e);
  const stamp = JSON.parse(fs.readFileSync(path.join(e.cache, 'stamp.json'), 'utf8')), tools = path.join(RUNNER, 'tools');
  assert.equal(stamp.parts.cleanPoses, sha1(fs.readFileSync(path.join(tools, 'clean-poses.py')))); assert.equal(stamp.parts.makeTypeface, sha1(fs.readFileSync(path.join(tools, 'make-typeface.py'))));
  sneakyEdit(path.join(e.fonts, 'Inter_800ExtraBold.ttf'), 'FONT-2'); await ensure(e); assert.equal(e.calls.length, 4);
  fs.rmSync(path.join(e.cache, 'stamp.json')); await ensure(e); assert.equal(e.calls.length, 6, 'a cache without a stamp (a build that never finished, or the v1.1 cache) is rebuilt');
});

test('a build that throws midway keeps the old cache and stamp', async () => {
  const e = fakeAssets(); await ensure(e);
  const oldTree = tree(e.cache), oldStamp = fs.readFileSync(path.join(e.cache, 'stamp.json'), 'utf8');
  sneakyEdit(path.join(e.muse, 'pose_b.png'), 'YYYY'); e.failOn = 'make-typeface.py';
  await assert.rejects(ensure(e), /boom in make-typeface/);
  assert.equal(tree(e.cache), oldTree); assert.equal(fs.readFileSync(path.join(e.cache, 'stamp.json'), 'utf8'), oldStamp);
  assert.deepEqual(fs.readdirSync(e.root).sort(), ['cache', 'fonts', 'muse-src'], 'the half-built temp folder is removed');
  e.failOn = null; await ensure(e);
  assert.equal(fs.readFileSync(path.join(e.cache, 'muse', 'pose_b.png'), 'utf8'), 'YYYY-clean', 'the next call builds the new cache');
});

test('the build is deterministic: same inputs, byte-identical cache (stamp included) in two folders', async () => {
  const a = fakeAssets(), b = fakeAssets();
  await ensure(a); await ensure(b);
  assert.equal(tree(a.cache), tree(b.cache));
});

test('two runner folders get two state folders, and each asset cache is built where it is told', async () => {
  const twin = path.join(tmp('ck-runner-'), 'runner-twin');
  fs.cpSync(path.join(RUNNER, 'lib'), path.join(twin, 'lib'), { recursive: true });     // paths.mjs imports ./result.mjs: the twin needs the whole lib folder
  const [mine, other] = await Promise.all([import('../../src/reels/engine/lib/paths.mjs'), import(pathToFileURL(path.join(twin, 'lib', 'paths.mjs')).href)]);
  assert.notEqual(other.RUNNER_ID, mine.RUNNER_ID); assert.notEqual(other.STATE_DIR, mine.STATE_DIR);
  assert.notEqual(other.CACHE_DIR, mine.CACHE_DIR, 'two runner folders -> two default asset caches');
  for (const m of [mine, other]) assert.equal(m.CACHE_DIR, path.join(m.STATE_DIR, 'cache'), 'each default cache lives under its own state folder');
  const a = fakeAssets(), b = fakeAssets(); await ensure(a);
  assert.ok(fs.existsSync(a.cache) && !fs.existsSync(b.cache), 'building one cache leaves the other folder alone');
});
