// R3-PORT-2: the snapshot of a reel's spec closure (src/reels/engine-snapshot.js).
// Proves: only the files the spec names (and what the scenes import or load from /reel/) are copied; the sanitized
// spec is written next to them and the original is never changed; every copied file has its sha256 in a manifest;
// links, junctions, hardlinks, odd entries, escaping imports, a changing file and an over-size reel are refused,
// and a refused snapshot leaves no folder behind.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEngineSpec } from '../src/reels/engine-spec.js';
import { SNAPSHOT_LIMITS, snapshotSpecClosure } from '../src/reels/engine-snapshot.js';
import { WORK_DIR } from '../scripts/owner-paths.mjs';

const RUNNER_IMPORTGRAPH = path.join(WORK_DIR, 'reels', '_kit3d', 'runner', 'lib', 'importgraph.mjs');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function tmpDir(t) {
  const base = process.env.ASM_TEST_RUN_DIR || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, 'eng-snap-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return dir;
}

function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

const SPEC = {
  version: 1, title: 'T', fps: 30, duration: 20, size: [1080, 1920], scratch: 'C:/tmp/bijli-scratch-full',
  timeline: 'stage/timeline.json', sources: 'research/sources.md',
  audio: { voice: 'voice/vo.wav', mix: 'audio/mix.wav' },
  mouth: { vo: 'voice/vo.wav', schedule: 'audio/mouth-sched.json' },
  scenes: { A: 'scenes/a.js', B: 'scenes/b.js' },
  assets: { 'plates/x.jpg': 'art/x.jpg' },
  beats: [{ id: 'b1', a: 0, b: 10, scene: 'A' }, { id: 'b2', a: 10, b: 20, scene: 'B' }],
};

const FILES = {
  'stage/timeline.json': '{"dur":20}',
  'research/sources.md': '# sources',
  'voice/vo.wav': 'RIFF-voice',
  'audio/mix.wav': 'RIFF-mix',
  'audio/mouth-sched.json': '{"cues":[1,2,3]}',
  'art/x.jpg': 'JPEG-x',
  'scenes/a.js': "import { h } from './lib/h.js';\nimport u from 'engine/util.js';\nimport * as THREE from 'three';\nexport default { id: 'A' };\n",
  'scenes/lib/h.js': "export * from '../shared/s.js';\nexport const later = () => import('./dyn.js');\n",
  'scenes/lib/dyn.js': 'export const d = 1;\n',
  'scenes/shared/s.js': 'export const s = 1;\n',
  'scenes/b.js': "import h from \"/reel/scenes/lib/h.js\";\nconst data = await (await fetch(`/reel/data/table.json`)).json();\nimport('./gone.js');\nexport default { id: 'B' };\n",
  'data/table.json': '{"rows":[]}',
  // present in the project but named by nobody:
  'scenes/unused.js': 'export default {}',
  'scenes/lib/unused2.js': 'export default {}',
  'audio/stems/big.wav': 'RIFF-stem',
  'hf/old/x.js': 'old',
  'out/mouth.json': '{"stale":true}',
  'notes.txt': 'private notes',
};

function reel(t, { files = FILES, spec = SPEC } = {}) {
  const dir = tmpDir(t);
  write(dir, files);
  fs.writeFileSync(path.join(dir, 'reel.spec.json'), JSON.stringify(spec));
  const loaded = loadEngineSpec({ projectDir: dir, specFile: path.join(dir, 'reel.spec.json') });
  return { dir, loaded, dest: path.join(tmpDir(t), 'snap') };
}

const run = (r, extra = {}) => snapshotSpecClosure({ projectDir: r.dir, loaded: r.loaded, destDir: r.dest, ...extra });
const listFiles = (root) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(root, p).split(path.sep).join('/')); } };
  walk(root);
  return out.sort();
};
const refusal = (code, pattern) => (err) => {
  assert.equal(err.name, 'AppError');
  assert.equal(err.code, code, err.message);
  if (pattern) assert.match(err.message, pattern);
  assert.equal(err.retryable, false);
  return true;
};

const EXPECTED = [
  'art/x.jpg', 'audio/mix.wav', 'data/table.json', 'out/mouth.json', 'reel.spec.json', 'research/sources.md', 'scenes/a.js', 'scenes/b.js',
  'scenes/lib/dyn.js', 'scenes/lib/h.js', 'scenes/shared/s.js', 'stage/timeline.json', 'voice/vo.wav',
];

// ---- what is copied ----

test('only the closure is copied: named files, scene imports (static, re-export, literal dynamic, /reel/ URLs) and /reel/ data files', (t) => {
  const r = run_(t);
  assert.deepEqual(listFiles(r.dest), EXPECTED);
  assert.deepEqual(r.snap.files.map((f) => f.rel), EXPECTED);
  for (const never of ['scenes/unused.js', 'scenes/lib/unused2.js', 'audio/stems/big.wav', 'hf/old/x.js', 'notes.txt', 'audio/mouth-sched.json']) assert.equal(fs.existsSync(path.join(r.dest, ...never.split('/'))), false, never);
});

function run_(t, opts = {}) {
  const r = reel(t, opts.reel);
  return { ...r, snap: run(r, opts.extra) };
}

test('the mouth schedule is copied to out/mouth.json whatever it was called, and the stale out/mouth.json of the project is NOT copied over it', (t) => {
  const r = run_(t);
  assert.equal(fs.readFileSync(path.join(r.dest, 'out', 'mouth.json'), 'utf8'), '{"cues":[1,2,3]}');
});

test('a missing mouth schedule is fine (the engine makes one); any other missing file is refused by name', (t) => {
  const { 'audio/mouth-sched.json': _drop, ...files } = FILES;
  const r = run_(t, { reel: { files } });
  assert.equal(fs.existsSync(path.join(r.dest, 'out', 'mouth.json')), false);
  for (const gone of ['scenes/a.js', 'voice/vo.wav', 'art/x.jpg', 'stage/timeline.json', 'research/sources.md', 'audio/mix.wav']) {
    const { [gone]: _x, ...rest } = FILES;
    const bad = reel(t, { files: rest });
    assert.throws(() => run(bad), (err) => refusal('engine_snapshot_missing', new RegExp(gone.replace(/[./]/g, '\\$&')))(err) && !err.message.includes(bad.dir), gone);
    assert.equal(fs.existsSync(bad.dest), false, 'nothing is left behind');
  }
});

test('the sanitized spec is written into the snapshot; the original is untouched', (t) => {
  const r = reel(t);
  const specFile = path.join(r.dir, 'reel.spec.json');
  const before = { bytes: fs.readFileSync(specFile), mtime: fs.statSync(specFile).mtimeMs };
  Object.freeze(r.loaded);
  const snap = run(r);
  assert.deepEqual(fs.readFileSync(specFile), before.bytes);
  assert.equal(fs.statSync(specFile).mtimeMs, before.mtime);
  const written = JSON.parse(fs.readFileSync(path.join(r.dest, 'reel.spec.json'), 'utf8'));
  assert.equal('scratch' in written, false);
  assert.equal(written.mouth.schedule, 'out/mouth.json');
  assert.deepEqual(written, JSON.parse(JSON.stringify(r.loaded.spec)));
  assert.equal(snap.specFile, path.join(r.dest, 'reel.spec.json'));
  assert.equal(snap.specSha256, sha(fs.readFileSync(path.join(r.dest, 'reel.spec.json'))));
  assert.equal(snap.dir, r.dest);
});

// ---- the manifest ----

test('every file has its size and sha256; the manifest is sorted and its own sha256 is stable and changes with any byte', (t) => {
  const a = run_(t);
  let total = 0;
  for (const f of a.snap.files) {
    const bytes = fs.readFileSync(path.join(a.dest, ...f.rel.split('/')));
    assert.equal(f.bytes, bytes.length, f.rel);
    assert.equal(f.sha256, sha(bytes), f.rel);
    total += f.bytes;
  }
  assert.equal(a.snap.totalBytes, total);
  assert.deepEqual(a.snap.files.map((f) => f.rel), [...a.snap.files.map((f) => f.rel)].sort());
  assert.match(a.snap.snapshotSha256, /^[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(a.snap) && Object.isFrozen(a.snap.files) && a.snap.files.every((f) => Object.isFrozen(f)));
  const b = run_(t);
  assert.equal(b.snap.snapshotSha256, a.snap.snapshotSha256, 'same reel, same sha, whatever the folder names are');
  const c = run_(t, { reel: { files: { ...FILES, 'scenes/lib/dyn.js': 'export const d = 2;\n' } } });
  assert.notEqual(c.snap.snapshotSha256, a.snap.snapshotSha256);
});

// ---- imports that leave the folder ----

test('a scene import or /reel/ URL that leaves the reel folder is refused and nothing is left behind', (t) => {
  for (const code of ["import x from '../../outside.js';", "import('../../outside.js');", "const u = '/reel/../x.json';", "import y from '/reel/../../y.js';", "import z from './a:b.js';", "import w from './con.js';"]) {
    const r = reel(t, { files: { ...FILES, 'scenes/a.js': `${code}\nexport default {}` } });
    assert.throws(() => run(r), (err) => refusal('engine_spec_path_outside', /scenes\/a\.js/)(err) && !err.message.includes(r.dir), code);
    assert.equal(fs.existsSync(r.dest), false, code);
  }
});

test('an import that points at nothing is skipped (the engine does the same); a folder is not a file', (t) => {
  const r = run_(t, { reel: { files: { ...FILES, 'scenes/a.js': "import './nowhere.js';\nimport './lib';\nexport default {}" } } });
  assert.ok(r.snap.files.every((f) => f.rel !== 'scenes/lib'));
  assert.equal(fs.existsSync(path.join(r.dest, 'scenes', 'lib', 'h.js')), true, 'b.js still pulls h.js in');
});

// ---- links, hardlinks, odd entries ----

test('a junction in the path of a named or imported file is refused', (t) => {
  const outside = tmpDir(t);
  write(outside, { 'h.js': 'export const h = 1;' });
  const files = { ...FILES };
  delete files['scenes/lib/h.js'];
  delete files['scenes/lib/dyn.js'];
  delete files['scenes/lib/unused2.js'];
  const r = reel(t, { files });
  const link = path.join(r.dir, 'scenes', 'lib');
  try {
    fs.symlinkSync(outside, link, 'junction');
  } catch (err) {
    t.skip(`no junctions here (${err.code})`);
    return;
  }
  try {
    assert.throws(() => run(r), refusal('engine_snapshot_unsafe', /link|junction/i));
    assert.equal(fs.existsSync(r.dest), false);
  } finally {
    fs.unlinkSync(link);
  }
});

test('a hardlinked file is refused', (t) => {
  const r = reel(t);
  fs.linkSync(path.join(r.dir, 'art', 'x.jpg'), path.join(r.dir, 'art', 'same-bytes.jpg'));
  assert.throws(() => run(r), refusal('engine_snapshot_unsafe', /hard ?link/i));
  assert.equal(fs.existsSync(r.dest), false);
});

test('a named path that is a folder, not a file, is refused', (t) => {
  const spec = { ...SPEC, assets: { 'plates/x.jpg': 'art' } };
  const r = reel(t, { spec });
  assert.throws(() => run(r), refusal('engine_snapshot_unsafe', /not a regular file/i));
  assert.equal(fs.existsSync(r.dest), false);
});

// ---- limits ----

test('the limits are 150 MB and a file count; a reel over either is refused with the sizes in plain words', (t) => {
  assert.equal(SNAPSHOT_LIMITS.maxBytes, 150 * 1024 * 1024);
  assert.ok(Number.isInteger(SNAPSHOT_LIMITS.maxFiles) && SNAPSHOT_LIMITS.maxFiles >= 500 && SNAPSHOT_LIMITS.maxFiles <= 5000);
  const r = reel(t);
  assert.throws(() => run(r, { maxBytes: 100 }), refusal('engine_snapshot_too_large', /MB|bytes/i));
  assert.equal(fs.existsSync(r.dest), false);
  assert.throws(() => run(r, { maxFiles: 3 }), refusal('engine_snapshot_too_large', /files/i));
  assert.equal(fs.existsSync(r.dest), false);
  assert.ok(run(r, { maxBytes: 100_000, maxFiles: EXPECTED.length }), 'exactly at the limit is fine');
});

// ---- the destination ----

test('the destination must not exist: nothing is overwritten and an existing folder is never deleted', (t) => {
  const r = reel(t);
  fs.mkdirSync(r.dest, { recursive: true });
  fs.writeFileSync(path.join(r.dest, 'keep.txt'), 'mine');
  assert.throws(() => run(r), refusal('engine_snapshot_unsafe', /already/i));
  assert.equal(fs.readFileSync(path.join(r.dest, 'keep.txt'), 'utf8'), 'mine');
});

test('the snapshot is never made inside the reel folder, not even through a junction', (t) => {
  const r = reel(t);
  const inside = path.join(r.dir, 'snap-here');
  assert.throws(() => run({ ...r, dest: inside }), refusal('engine_snapshot_unsafe', /inside the reel folder/));
  assert.equal(fs.existsSync(inside), false);
  const elsewhere = tmpDir(t);
  const link = path.join(elsewhere, 'via');
  try {
    fs.symlinkSync(r.dir, link, 'junction');
  } catch (err) {
    t.skip(`no junctions here (${err.code})`);
    return;
  }
  try {
    assert.throws(() => run({ ...r, dest: path.join(link, 'snap-there') }), refusal('engine_snapshot_unsafe', /inside the reel folder/));
    assert.equal(fs.existsSync(path.join(r.dir, 'snap-there')), false);
  } finally {
    fs.unlinkSync(link);
  }
});

test('a clash between two named files (the forced out/mouth.json) is refused, not overwritten', (t) => {
  const spec = { ...SPEC, assets: { 'plates/x.jpg': 'out/mouth.json' } };
  const r = reel(t, { spec });
  assert.throws(() => run(r), refusal('engine_snapshot_unsafe', /out\/mouth\.json/));
  assert.equal(fs.existsSync(r.dest), false);
});

// ---- a file that changes while it is copied ----

// An lstat that tells the truth except for one file: from its 2nd look on, a field differs on every look.
function fakeLstat(real, target, field) {
  let n = 0;
  return (p) => {
    const st = real(p);
    if (path.resolve(p) !== target) return st;
    n += 1;
    if (n < 2) return st;
    // A Windows inode can be above 2^53, where "+ n" can change nothing (it made this test flaky): ino and dev become 1 or 2 instead.
    const changed = { ino: st.ino === 1 ? 2 : 1, dev: st.dev === 1 ? 2 : 1, size: st.size + n, mtimeMs: st.mtimeMs + n, nlink: 2 }[field];
    return { isSymbolicLink: () => false, isFile: () => true, isDirectory: () => false, size: st.size, ino: st.ino, dev: st.dev, nlink: st.nlink, mtimeMs: st.mtimeMs, [field]: changed };
  };
}

// The IDENTITY of a file (is a file, inode, device, link count) must be the same at the first look (lstat), on the open
// handle (fstat) and at the last look (lstat): a different one means the path was swapped, which is never retried.
test('a file whose identity changes between the first look, the open handle and the last look is refused (swap)', (t) => {
  for (const field of ['ino', 'dev', 'nlink']) {
    const r = reel(t);
    const _lstat = fakeLstat(fs.lstatSync, path.resolve(r.dir, 'scenes', 'a.js'), field);
    assert.throws(() => run(r, { _lstat }), refusal('engine_snapshot_unsafe', /changed|hard ?link/i), field);
    assert.equal(fs.existsSync(r.dest), false, field);
  }
});

test('size and time are NOT compared between lstat and the open handle (they differ in precision and moment); the copy is still exact', (t) => {
  for (const field of ['size', 'mtimeMs']) {
    const r = reel(t);
    const _lstat = fakeLstat(fs.lstatSync, path.resolve(r.dir, 'scenes', 'a.js'), field);
    const snap = run(r, { _lstat });
    const copied = fs.readFileSync(path.join(r.dest, 'scenes', 'a.js'));
    assert.deepEqual(copied, fs.readFileSync(path.join(r.dir, 'scenes', 'a.js')), field);
    assert.equal(snap.files.find((f) => f.rel === 'scenes/a.js').sha256, sha(copied));
  }
});

// Size and time ARE compared on the SAME open handle before and after the read: a writer that changes the file during the
// copy gets 3 retries, 250 ms apart, then a RETRYABLE engine_snapshot_busy. `_afterRead` is the injected writer.
const A_JS = (r) => path.join(r.dir, 'scenes', 'a.js');

test('a writer that changes the file once during the read: the file is read again after 250 ms and the copy is of the final bytes', (t) => {
  const r = reel(t);
  const waits = [];
  const seen = [];
  const _afterRead = ({ rel, attempt }) => {
    if (rel !== 'scenes/a.js') return;
    seen.push(attempt);
    if (attempt === 0) fs.appendFileSync(A_JS(r), '// edited while being copied\n');
  };
  const snap = run(r, { _afterRead, _sleep: (ms) => waits.push(ms) });
  assert.deepEqual(seen, [0, 1], 'read twice');
  assert.deepEqual(waits, [250]);
  const copied = fs.readFileSync(path.join(r.dest, 'scenes', 'a.js'), 'utf8');
  assert.ok(copied.endsWith('// edited while being copied\n'), 'the final bytes, not the half-edited ones');
  assert.equal(snap.files.find((f) => f.rel === 'scenes/a.js').sha256, sha(Buffer.from(copied)));
  assert.equal(snap.files.find((f) => f.rel === 'scenes/a.js').bytes, Buffer.byteLength(copied));
});

test('a change of the time alone (same size) is also caught, and the real wait is 250 ms', (t) => {
  const r = reel(t);
  let touched = false;
  const _afterRead = ({ rel }) => {
    if (rel !== 'scenes/a.js' || touched) return;
    touched = true;
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(A_JS(r), later, later);
  };
  const started = performance.now();
  const snap = run(r, { _afterRead });
  assert.ok(performance.now() - started >= 200, 'the default wait between reads is 250 ms');
  assert.ok(snap.files.some((f) => f.rel === 'scenes/a.js'));
});

test('a file that is truncated during the read is read again', (t) => {
  const r = reel(t);
  let done = false;
  const snap = run(r, {
    _sleep: () => {},
    _afterRead: ({ rel }) => {
      if (rel !== 'scenes/a.js' || done) return;
      done = true;
      fs.writeFileSync(A_JS(r), 'export default { id: "A2" };\n');
    },
  });
  assert.equal(fs.readFileSync(path.join(r.dest, 'scenes', 'a.js'), 'utf8'), 'export default { id: "A2" };\n');
  assert.ok(snap.totalBytes > 0);
});

test('a writer that never stops: 1 read + 3 retries, 250 ms apart, then a RETRYABLE engine_snapshot_busy and no folder left', (t) => {
  const r = reel(t);
  const waits = [];
  const attempts = [];
  const _afterRead = ({ rel, attempt }) => {
    if (rel !== 'scenes/a.js') return;
    attempts.push(attempt);
    fs.appendFileSync(A_JS(r), 'x');
  };
  assert.throws(() => run(r, { _afterRead, _sleep: (ms) => waits.push(ms) }), (err) => {
    assert.equal(err.name, 'AppError');
    assert.equal(err.code, 'engine_snapshot_busy');
    assert.equal(err.retryable, true);
    assert.ok(err.details.retryAfterSec >= 120, 'the queue waits at least 2 minutes before it tries again (L5: never a tight loop)');
    assert.match(err.message, /scenes\/a\.js/);
    assert.match(err.message, /still being changed|still changing/i);
    assert.ok(!err.message.includes(r.dir));
    return true;
  });
  assert.deepEqual(attempts, [0, 1, 2, 3]);
  assert.deepEqual(waits, [250, 250, 250]);
  assert.equal(fs.existsSync(r.dest), false);
});

test('a swap noticed at the last look, after a retry, is still refused', (t) => {
  const r = reel(t);
  const target = path.resolve(A_JS(r));
  const real = fs.lstatSync;
  let reads = 0;
  const _afterRead = ({ rel }) => {
    if (rel === 'scenes/a.js' && reads === 0) fs.appendFileSync(A_JS(r), 'x');
    if (rel === 'scenes/a.js') reads += 1;
  };
  let looks = 0;
  const _lstat = (p) => {
    const st = real(p);
    if (path.resolve(p) !== target) return st;
    looks += 1;
    return looks >= 3 ? { isSymbolicLink: () => false, isFile: () => true, isDirectory: () => false, size: st.size, ino: st.ino === 1 ? 2 : 1, dev: st.dev, nlink: 1, mtimeMs: st.mtimeMs } : st; // not "+ 1": a Windows inode can be above 2^53
  };
  assert.throws(() => run(r, { _afterRead, _lstat, _sleep: () => {} }), refusal('engine_snapshot_unsafe', /changed/i));
  assert.equal(fs.existsSync(r.dest), false);
});

// A folder on the way to a file is swapped for a junction AFTER the first walk of the path (between the link check and the open).
// The path is walked again after the last lstat, and its real path must still be inside the reel: if not, engine_snapshot_unsafe,
// never retried. The swap is injected: it happens at the first lstat after the file was read (its handle is closed by then).
function swapAfterRead({ r, junctionTo, hideJunction }) {
  const lib = path.join(r.dir, 'scenes', 'lib');
  const target = path.resolve(lib, 'h.js');
  const real = fs.lstatSync;
  const state = { read: false, swapped: false, waits: 0, first: null };
  const swap = () => {
    fs.renameSync(lib, `${lib}-real`);
    fs.symlinkSync(junctionTo, lib, 'junction');
    state.swapped = true;
  };
  const _afterRead = ({ rel }) => { if (rel === 'scenes/lib/h.js') state.read = true; };
  const _lstat = (p) => {
    if (state.read && !state.swapped) swap();
    const st = real(p);
    if (path.resolve(p) === target && !state.swapped) state.first = state.first ?? st;
    if (!state.swapped || !hideJunction) return st;
    // the lstat lies: the folder looks like a plain folder and the file looks like the one that was read, so only the real-path check can see it
    if (path.resolve(p) === lib) return real(`${lib}-real`);
    return path.resolve(p) === target ? state.first : st;
  };
  return { lib, state, _afterRead, _lstat, _sleep: () => { state.waits += 1; } };
}

test('a parent folder swapped for a junction after the first walk is refused when the path is walked again (unsafe, not retried)', (t) => {
  const r = reel(t);
  const inside = swapAfterRead({ r, junctionTo: path.join(r.dir, 'scenes', 'lib-real') });
  try {
    assert.throws(() => run(r, inside), refusal('engine_snapshot_unsafe', /scenes\/lib\/h\.js.*(link|junction)/i));
    assert.equal(inside.state.swapped, true, 'the injected swap really happened');
    assert.equal(inside.state.waits, 0, 'never retried');
    assert.equal(fs.existsSync(r.dest), false);
  } finally {
    if (inside.state.swapped) fs.unlinkSync(inside.lib);
  }
});

test('the real path of the file must still be inside the reel: a swap the lstat cannot see is caught by the real-path check', (t) => {
  const r = reel(t);
  const outside = tmpDir(t);
  write(outside, { 'h.js': 'export const stolen = 1;\n' });
  const swapped = swapAfterRead({ r, junctionTo: outside, hideJunction: true });
  try {
    assert.throws(() => run(r, swapped), refusal('engine_snapshot_unsafe', /scenes\/lib\/h\.js.*outside the reel folder/i));
    assert.equal(swapped.state.swapped, true);
    assert.equal(swapped.state.waits, 0, 'never retried');
    assert.equal(fs.existsSync(r.dest), false);
  } finally {
    if (swapped.state.swapped) fs.unlinkSync(swapped.lib);
  }
});

// ---- reading scripts ----

const FORMS = `import a from './f1.js';
import { b, c as d } from "./f2.js";
import * as e from './f3.js';
import './f4.js';
import x, { y } from './f5.js';
export * from './f6.js';
export { z } from './f8.js';
const m = await import('./f9.js');
const n = await import( "./f10.js" );
const importer = 1; importFoo('./nope.js'); const j = 'import x from "./nope2.js"'.length;
export default { id: 'A' };
`;
const formFiles = () => Object.fromEntries([1, 2, 3, 4, 5, 6, 8, 9, 10].map((n) => [`scenes/f${n}.js`, `export const f${n} = ${n};\n`]));

test('every import form is followed: default, named, namespace, side effect, default plus named, re-exports, literal dynamic imports', (t) => {
  const r = run_(t, { reel: { files: { ...FILES, ...formFiles(), 'scenes/f7.js': 'export const f7 = 7;\n', 'scenes/nope.js': 'x', 'scenes/a.js': `${FORMS}export * as ns from './f7.js';\n` } } });
  const copied = r.snap.files.map((f) => f.rel);
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) assert.ok(copied.includes(`scenes/f${n}.js`), `f${n}.js`);
  assert.equal(copied.includes('scenes/nope.js'), false, 'importFoo(...) is not an import');
});

test('a hostile script (up to 256 KB of import, export and spaces) is read in linear time, not minutes', (t) => {
  const hostile = [
    'import '.repeat(30_000),
    `import ${'a '.repeat(100_000)}`,
    `export {${'a,'.repeat(100_000)}`,
    `import(${' '.repeat(250_000)}`,
    `import${' '.repeat(250_000)}x`,
  ];
  for (const text of hostile) {
    const r = reel(t, { files: { ...FILES, 'scenes/a.js': `${text}\nexport default {}` } });
    const started = performance.now();
    const snap = run(r);
    const ms = performance.now() - started;
    assert.ok(ms < 4000, `${text.slice(0, 12)}... took ${Math.round(ms)} ms`);
    assert.ok(snap.files.some((f) => f.rel === 'scenes/a.js'));
  }
});

test('a script bigger than 256 KB is refused (it is too big to check), and one at exactly 256 KB is read', (t) => {
  const pad = (n) => `export default {};\n${'/'.repeat(n)}`;
  const base = Buffer.byteLength(pad(0));
  const exact = reel(t, { files: { ...FILES, 'scenes/a.js': pad(262_144 - base) } });
  assert.ok(run(exact));
  const big = reel(t, { files: { ...FILES, 'scenes/a.js': pad(262_144 - base + 1) } });
  assert.throws(() => run(big), refusal('engine_snapshot_too_large', /scenes\/a\.js.*256 KB/));
  assert.equal(fs.existsSync(big.dest), false);
});

// ---- the same files as the engine's own import graph ----

test('the files the snapshot takes from a scene equal the engine\'s own importClosure (drift guard; skipped when the runner is not on this PC)', { skip: fs.existsSync(RUNNER_IMPORTGRAPH) ? false : 'the outside runner is not on this PC' }, async (t) => {
  const { importClosure, reelFileRefs } = await import(pathToFileURL(RUNNER_IMPORTGRAPH).href);
  const r = run_(t);
  const specDir = r.dir;
  const fromEngine = new Set();
  for (const scene of ['scenes/a.js', 'scenes/b.js']) {
    for (const f of importClosure(path.join(specDir, scene), { specDir })) {
      fromEngine.add(path.relative(specDir, f).split(path.sep).join('/'));
      for (const g of reelFileRefs(fs.readFileSync(f, 'utf8'), specDir)) fromEngine.add(path.relative(specDir, g).split(path.sep).join('/'));
    }
  }
  const codeAndData = r.snap.files.map((f) => f.rel).filter((x) => x.startsWith('scenes/') || x.startsWith('data/'));
  assert.deepEqual(codeAndData, [...fromEngine].sort());
});

