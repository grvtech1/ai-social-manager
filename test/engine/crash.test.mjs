// crash.test.mjs - F7 crash safety (R3 phase 0, package B): the window commit protocol (size + sha256, manifest written last), readWindow validation incl. legacy
// manifests, renameRetry, atomic assemble / mux outputs. No browser; tiny mp4s from ffmpeg testsrc. REEL_TEST_CRASH_AT kills a child process at a named point.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadSpec, mouthPath } from '../../src/reels/engine/lib/spec.mjs';
import { windowKeys } from '../../src/reels/engine/lib/segkey.mjs';
import { renderSettings, keyOpts } from '../../src/reels/engine/lib/settings.mjs';
import { barHash } from '../../src/reels/engine/lib/gate.mjs';
import { renameRetry, writeFileAtomic, sha256File } from '../../src/reels/engine/lib/fsx.mjs';
import { winFile, readWindow, writeWindow, commitWindow, failWindow } from '../../src/reels/engine/lib/windows.mjs';
import { assembleWindows } from '../../src/reels/engine/lib/assemble.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine');
const FIX = path.join(HERE, 'fixtures'), CHILD = (n) => path.join(FIX, 'cache', n);
const FPS = 30;
const W = (k, key = 'aaaaaaaaaaaa') => ({ k, a: k, b: k + 1, f0: k * FPS, f1: (k + 1) * FPS, key, beats: ['x'], scenes: ['s'] });
const tmp = (p) => makeTmp(test, p);
const ROOT = tmp('crash-tpl-');
const ff = (...a) => { const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };

const templates = new Map();                                   // frame count -> one tiny mp4, copied for every window (identical codec parameters)
function template(frames) {
  if (!templates.has(frames)) {
    const f = path.join(ROOT, `t${frames}.mp4`);
    ff('-f', 'lavfi', '-i', `testsrc2=size=160x284:rate=${FPS}`, '-frames:v', String(frames), '-c:v', 'libx264', '-g', String(FPS), '-pix_fmt', 'yuv420p', f);
    templates.set(frames, f);
  }
  return templates.get(frames);
}
function partFor(scratch, w, frames = FPS) {
  const p = winFile(scratch, w).replace(/\.mp4$/, '.part.mp4');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.copyFileSync(template(frames), p);
  return p;
}
const man = (frames = FPS) => ({ gate: { ok: true }, gpu: 'fake', frames });
const commit = (scratch, w, frames = FPS) => commitWindow(scratch, w, partFor(scratch, w, frames), man(frames));
const manOf = (scratch, w) => JSON.parse(fs.readFileSync(winFile(scratch, w).replace(/\.mp4$/, '.json'), 'utf8'));
function flipByte(file) {
  const fd = fs.openSync(file, 'r+'), pos = Math.floor(fs.statSync(file).size / 2), b = Buffer.alloc(1);
  fs.readSync(fd, b, 0, 1, pos); b[0] ^= 0xff; fs.writeSync(fd, b, 0, 1, pos); fs.closeSync(fd);
}
const truncate = (file) => fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));

// ---- the commit protocol and readWindow

test('commitWindow writes the manifest last with bytes, sha256, engine and timing; the part file is gone', () => {
  const s = tmp('crash-'), w = W(0), p = partFor(s, w);
  commitWindow(s, w, p, { ...man(), timing: { seek: 1, shot: 2, write: 3 } });
  const f = winFile(s, w), m = manOf(s, w);
  assert.ok(!fs.existsSync(p), 'the .part.mp4 was renamed');
  assert.equal(m.bytes, fs.statSync(f).size); assert.equal(m.sha256, sha256File(f));
  assert.equal(m.engine, 'v1.2-p0'); assert.deepEqual(m.timing, { seek: 1, shot: 2, write: 3 });
  assert.deepEqual([m.key, m.k, m.a, m.b], [w.key, w.k, w.a, w.b]);
  assert.ok(readWindow(s, w));
});

test('the rolling re-check (writeWindow with an old manifest) keeps bytes and sha256', () => {
  const s = tmp('crash-'), w = W(0); commit(s, w);
  const c = readWindow(s, w);
  writeWindow(s, w, { ...c.man, gate: { ok: false, failures: [] } });
  const m = manOf(s, w);
  assert.equal(m.bytes, fs.statSync(winFile(s, w)).size); assert.equal(m.sha256, sha256File(winFile(s, w)));
  assert.equal(m.gate.ok, false); assert.ok(readWindow(s, w));
});

test('a truncated mp4 with a valid manifest is not cached', () => {
  const s = tmp('crash-'), w = W(0); commit(s, w);
  truncate(winFile(s, w));
  assert.equal(readWindow(s, w), null);
});

test('same size, one byte flipped -> not cached', () => {
  const s = tmp('crash-'), good = W(0), bad = W(1); commit(s, good); commit(s, bad);
  const before = fs.statSync(winFile(s, bad)).size;
  flipByte(winFile(s, bad));
  assert.equal(fs.statSync(winFile(s, bad)).size, before, 'same size');
  assert.equal(readWindow(s, bad), null);
  assert.ok(readWindow(s, good), 'the untouched window still counts');
});

test('manifest missing after the rename -> not cached; render --dry-run lists it to render (also a cut-off one)', () => {
  const s = tmp('crash-'), w = W(0); commit(s, w);
  fs.rmSync(winFile(s, w).replace(/\.mp4$/, '.json'));
  assert.equal(readWindow(s, w), null);

  const proj = tmp('crash-proj-'); fs.cpSync(FIX, proj, { recursive: true });
  const spec = path.join(proj, 'demo.spec.json'), base = tmp('crash-scratch-');
  const args = [spec, '--scratch', base, '--reel-id', 'demo', '--seg', '3', '--gate', 'off'];
  const S = loadSpec(spec), cfg = renderSettings(S, args), wins = windowKeys(S, keyOpts(cfg, mouthPath(S, null)));
  assert.equal(wins.length, 4);
  for (const x of wins) commitWindow(cfg.scratch, x, partFor(cfg.scratch, x, x.f1 - x.f0), { gate: { ok: null, skipped: true }, gpu: 'fake', frames: x.f1 - x.f0, bar: barHash() });
  const dry = () => { const r = spawnSync(process.execPath, [path.join(RUNNER, 'render.mjs'), ...args, '--dry-run'], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout; };
  assert.match(dry(), /4 cached, 0 to render/);
  fs.rmSync(winFile(cfg.scratch, wins[1]).replace(/\.mp4$/, '.json'));                       // manifest missing
  assert.match(dry(), /3 cached, 1 to render[^]*to render: w1\[/);
  commitWindow(cfg.scratch, wins[1], partFor(cfg.scratch, wins[1], 90), { gate: { ok: null, skipped: true }, gpu: 'fake', frames: 90, bar: barHash() });
  truncate(winFile(cfg.scratch, wins[2]));                                                    // cut off, manifest intact
  assert.match(dry(), /3 cached, 1 to render[^]*to render: w2\[/);
});

test('a child killed at REEL_TEST_CRASH_AT=after-rename | mid-manifest leaves no window that counts', () => {
  for (const at of ['after-rename', 'mid-manifest']) {
    const s = tmp('crash-'), w = W(0), p = partFor(s, w);
    const r = spawnSync(process.execPath, [CHILD('crashchild.mjs'), JSON.stringify({ scratch: s, w, part: p, man: man() })], { encoding: 'utf8', env: { ...process.env, REEL_TEST: '1', REEL_TEST_CRASH_AT: at } });
    assert.ok(!/COMMITTED/.test(r.stdout), `${at}: the child must die before it finishes (status ${r.status} ${r.signal})`);
    assert.ok(fs.existsSync(winFile(s, w)), `${at}: the crash point is after the mp4 rename`);
    assert.ok(!fs.existsSync(winFile(s, w).replace(/\.mp4$/, '.json')), `${at}: no manifest was published`);
    assert.equal(readWindow(s, w), null, `${at}: nothing counts`);
  }
  const s = tmp('crash-'), w = W(0), p = partFor(s, w);                                       // control: no env var -> the child finishes and the window counts
  const r = spawnSync(process.execPath, [CHILD('crashchild.mjs'), JSON.stringify({ scratch: s, w, part: p, man: man() })], { encoding: 'utf8', env: { ...process.env, REEL_TEST: '1', REEL_TEST_CRASH_AT: '' } });
  assert.match(r.stdout, /COMMITTED/); assert.ok(readWindow(s, w));
});

test('a legacy manifest (no bytes) is verified by frame count and backfilled', () => {
  const s = tmp('crash-'), w = W(0);
  fs.mkdirSync(path.dirname(winFile(s, w)), { recursive: true });
  fs.copyFileSync(template(FPS), winFile(s, w));
  writeWindow(s, w, { gate: { ok: true }, gpu: 'fake', frames: FPS });                      // exactly what the v1.1 runner wrote
  assert.equal(manOf(s, w).bytes, undefined, 'it is a legacy manifest');
  const got = readWindow(s, w);
  assert.ok(got, 'the old cache is kept');
  const m = manOf(s, w);
  assert.equal(m.bytes, fs.statSync(winFile(s, w)).size); assert.equal(m.sha256, sha256File(winFile(s, w)));
  assert.equal(got.man.bytes, m.bytes); assert.equal(m.gate.ok, true, 'the rest of the manifest is untouched');
  flipByte(winFile(s, w)); fs.utimesSync(winFile(s, w), new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.equal(readWindow(s, w), null, 'once backfilled it is protected by the hash');
});

test('a legacy manifest whose mp4 is cut off or has the wrong frame count is not cached', () => {
  const s = tmp('crash-'), cut = W(0), short = W(1), nof = W(2);
  for (const w of [cut, short, nof]) { fs.mkdirSync(path.dirname(winFile(s, w)), { recursive: true }); }
  fs.copyFileSync(template(FPS), winFile(s, cut)); truncate(winFile(s, cut));
  writeWindow(s, cut, { gate: { ok: true }, frames: FPS });
  fs.copyFileSync(template(20), winFile(s, short)); writeWindow(s, short, { gate: { ok: true }, frames: FPS });      // 20 frames, manifest says 30
  fs.copyFileSync(template(20), winFile(s, nof)); writeWindow(s, nof, { gate: { ok: true } });                      // no frames field: the window span (30) decides
  for (const w of [cut, short, nof]) assert.equal(readWindow(s, w), null, `w${w.k}`);
});

test('failWindow renames the mp4 to .failed.mp4 and removes the manifest', () => {
  const s = tmp('crash-'), w = W(0); commit(s, w);
  failWindow(s, w);
  assert.ok(fs.existsSync(winFile(s, w).replace(/\.mp4$/, '.failed.mp4')));
  assert.ok(!fs.existsSync(winFile(s, w)) && !fs.existsSync(winFile(s, w).replace(/\.mp4$/, '.json')));
  assert.equal(readWindow(s, w), null);
});

// ---- fsx

const err = (code) => Object.assign(new Error(code), { code });
function inject(failures, code = 'EPERM') {
  const t = { calls: 0, delays: [] };
  t.opts = { rename: () => { t.calls++; if (t.calls <= failures) throw err(code); }, sleep: (ms) => t.delays.push(ms) };
  return t;
}

test('renameRetry succeeds after 2 injected EPERMs (waiting 100 ms, then 200 ms)', () => {
  const t = inject(2);
  renameRetry('a', 'b', t.opts);
  assert.equal(t.calls, 3); assert.deepEqual(t.delays, [100, 200]);
});

test('renameRetry gives file_locked after 10 tries, delays doubling 100 ms .. 1.6 s', () => {
  const t = inject(Infinity);
  assert.throws(() => renameRetry('a', 'b', t.opts), (e) => e.code === 'file_locked' && /a/.test(e.message) && e.details.tries === 10);
  assert.equal(t.calls, 10); assert.deepEqual(t.delays, [100, 200, 400, 800, 1600, 1600, 1600, 1600, 1600]);
});

test('renameRetry retries EACCES and EBUSY too, but any other error at once and unchanged', () => {
  for (const code of ['EACCES', 'EBUSY']) { const t = inject(1, code); renameRetry('a', 'b', t.opts); assert.equal(t.calls, 2, code); }
  const t = inject(Infinity, 'ENOENT');
  assert.throws(() => renameRetry('a', 'b', t.opts), (e) => e.code === 'ENOENT');
  assert.equal(t.calls, 1); assert.deepEqual(t.delays, []);
  const u = inject(Infinity);
  assert.throws(() => renameRetry('a', 'b', { ...u.opts, tries: 3, firstDelayMs: 10 }), (e) => e.code === 'file_locked');
  assert.deepEqual(u.delays, [10, 20]);
});

test('renameRetry really renames, and replaces an existing destination', () => {
  const d = tmp('crash-'), a = path.join(d, 'a'), b = path.join(d, 'b');
  fs.writeFileSync(a, 'new'); fs.writeFileSync(b, 'old');
  renameRetry(a, b);
  assert.equal(fs.readFileSync(b, 'utf8'), 'new'); assert.ok(!fs.existsSync(a));
});

test('writeFileAtomic replaces the file in one step and leaves no temp file; a locked destination keeps the old content', () => {
  const d = tmp('crash-'), f = path.join(d, 'm.json');
  writeFileAtomic(f, 'one'); writeFileAtomic(f, 'two');
  assert.equal(fs.readFileSync(f, 'utf8'), 'two'); assert.deepEqual(fs.readdirSync(d), ['m.json']);
  const t = inject(Infinity);
  assert.throws(() => writeFileAtomic(f, 'three', t.opts), (e) => e.code === 'file_locked');
  assert.equal(fs.readFileSync(f, 'utf8'), 'two'); assert.deepEqual(fs.readdirSync(d), ['m.json'], 'the temp file is removed');
});

// ---- atomic outputs

test('assemble writes <out>.part.mp4 first and renames; the result carries bytes and sha256', () => {
  const s = tmp('crash-'), wins = [W(0), W(1), W(2)]; wins.forEach((w) => commit(s, w));
  const out = path.join(s, 'out.mp4'), r = assembleWindows({ scratch: s, wins, f0: 0, f1: 90, fps: FPS, out });
  assert.equal(r.bytes, fs.statSync(out).size); assert.equal(r.sha256, sha256File(out));
  assert.ok(!fs.existsSync(path.join(s, 'out.part.mp4')), 'the part file was renamed away');
  const t = assembleWindows({ scratch: s, wins, f0: 10, f1: 75, fps: FPS, out: path.join(s, 'trim.mp4'), exact: true });     // the trimmed path is atomic too
  assert.equal(t.sha256, sha256File(path.join(s, 'trim.mp4')));
  assert.deepEqual(fs.readdirSync(s).filter((n) => /part|untrimmed|concat/.test(n)), []);
});

test('a kill after the part file is written leaves the old output untouched, never a half output', () => {
  const s = tmp('crash-'), wins = [W(0), W(1)]; wins.forEach((w) => commit(s, w));
  const out = path.join(s, 'out.mp4'); fs.writeFileSync(out, 'OLD');
  const r = spawnSync(process.execPath, [CHILD('asmchild.mjs'), JSON.stringify({ scratch: s, wins, out })], { encoding: 'utf8', env: { ...process.env, REEL_TEST: '1', REEL_TEST_CRASH_AT: 'assemble-before-rename' } });
  assert.ok(!/ASSEMBLED/.test(r.stdout), `the child must die (status ${r.status} ${r.signal})`);
  assert.equal(fs.readFileSync(out, 'utf8'), 'OLD');
  assert.ok(fs.existsSync(path.join(s, 'out.part.mp4')) && fs.statSync(path.join(s, 'out.part.mp4')).size > 1000, 'the finished part is what was waiting to be renamed');
});

test('a corrupt window -> assemble_missing, and no output is written', () => {
  const s = tmp('crash-'), wins = [W(0), W(1), W(2)]; wins.forEach((w) => commit(s, w));
  flipByte(winFile(s, wins[1]));
  const out = path.join(s, 'out.mp4');
  assert.throws(() => assembleWindows({ scratch: s, wins, f0: 0, f1: 90, fps: FPS, out }), (e) => e.code === 'assemble_missing' && /w1 \[1-2 s\]/.test(e.message) && /missing or stale/.test(e.message));
  assert.ok(!fs.existsSync(out) && !fs.existsSync(path.join(s, 'out.part.mp4')));
});

test('assemble failures after the windows are found are assemble_failed (frame count, codec parameters)', () => {
  const s = tmp('crash-'); commit(s, W(0)); commit(s, W(1), 25);
  assert.throws(() => assembleWindows({ scratch: s, wins: [W(0), W(1)], f0: 0, f1: 60, fps: FPS, out: path.join(s, 'o.mp4') }), (e) => e.code === 'assemble_failed' && /w1 has 25 frames, expected 30/.test(e.message));
});

function muxProject() {
  const dir = tmp('crash-mux-'); fs.cpSync(FIX, dir, { recursive: true });
  const specFile = path.join(dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  raw.audio = { mix: 'mix.wav' }; fs.writeFileSync(specFile, JSON.stringify(raw));
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ar', '48000', path.join(dir, 'mix.wav'));
  ff('-f', 'lavfi', '-i', `testsrc2=size=160x284:rate=${FPS}:duration=2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'video.mp4'));
  return { dir, spec: specFile, video: path.join(dir, 'video.mp4'), final: path.join(dir, 'final.mp4') };
}
const mux = (p, env = {}) => spawnSync(process.execPath, [path.join(RUNNER, 'mux.mjs'), p.video, p.spec, '--out', p.final, '--no-eval'], { encoding: 'utf8', env: { ...process.env, ...env } });

test('mux writes <out>.part.mp4 then renames and reports bytes and sha256', () => {
  const p = muxProject(), r = mux(p);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const m = /mux output: bytes=(\d+) sha256=([0-9a-f]{64})/.exec(r.stdout);
  assert.ok(m, 'a "mux output: bytes=N sha256=H" line: ' + r.stdout);
  assert.equal(+m[1], fs.statSync(p.final).size); assert.equal(m[2], sha256File(p.final));
  assert.ok(!fs.existsSync(path.join(p.dir, 'final.part.mp4')));
});

test('a mux killed before the rename leaves the old final untouched', () => {
  const p = muxProject(); fs.writeFileSync(p.final, 'OLD');
  const r = mux(p, { REEL_TEST: '1', REEL_TEST_CRASH_AT: 'mux-before-rename' });
  assert.ok(!/muxed /.test(r.stdout), `the child must die (status ${r.status} ${r.signal})`);
  assert.equal(fs.readFileSync(p.final, 'utf8'), 'OLD');
  assert.ok(fs.existsSync(path.join(p.dir, 'final.part.mp4')));
});
