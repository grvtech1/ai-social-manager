// window cache on disk + assemble: stream-copy stitch, frame-count and codec-parameter checks, missing / stale windows, exact trim, prune, speed estimate.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { probeVideo } from '../../src/reels/engine/lib/ff.mjs';
import { winFile, writeWindow, readWindow, reusable, prune, newestWindow, estimateMinutes } from '../../src/reels/engine/lib/windows.mjs';
import { assembleWindows, pickWindows } from '../../src/reels/engine/lib/assemble.mjs';
import { videoClock, frameRgb, mad } from './helpers/range-fixture.mjs';

const FPS = 30;
const W = (k, key = 'aaaaaaaaaaaa') => ({ k, a: k, b: k + 1, f0: k * FPS, f1: (k + 1) * FPS, key, beats: ['x'], scenes: ['s'] });
function mk(scratch, w, { size = '160x284', gate = { ok: true }, frames = FPS } = {}) {
  const f = winFile(scratch, w);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${FPS}`, '-frames:v', String(frames), '-c:v', 'libx264', '-g', String(FPS), '-pix_fmt', 'yuv420p', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  writeWindow(scratch, w, { gate, gpu: 'fake', frames });
  return f;
}
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'asm-'));

test('windows are read back only for their own key, and a gate-accepted failure is reusable', () => {
  const s = scratch(), w = W(0); mk(s, w);
  assert.ok(readWindow(s, w));
  assert.equal(readWindow(s, W(0, 'bbbbbbbbbbbb')), null, 'another key = not this window');
  assert.ok(reusable({ gate: { ok: true } }) && reusable({ gate: { ok: false, accepted: true } }) && !reusable({ gate: { ok: false } }) && !reusable(null));
});

test('assemble stitches the windows with stream copy and the frame count is exact', () => {
  const s = scratch(), wins = [W(0), W(1), W(2)]; wins.forEach((w) => mk(s, w));
  const out = path.join(s, 'out.mp4'), r = assembleWindows({ scratch: s, wins, f0: 0, f1: 3 * FPS, fps: FPS, out });
  assert.equal(r.frames, 90); assert.deepEqual(r.windows, [0, 1, 2]); assert.equal(probeVideo(out).frames, 90); assert.equal(r.mixedGpu, false);
});

test('a missing or stale window stops the assemble and names it; --allow-stale uses the newest older render', () => {
  const s = scratch(), wins = [W(0), W(1, 'newkeynewkey')]; mk(s, wins[0]); mk(s, W(1, 'oldkeyoldkey'));
  assert.throws(() => assembleWindows({ scratch: s, wins, f0: 0, f1: 2 * FPS, fps: FPS, out: path.join(s, 'o.mp4') }), /1 window\(s\) missing or stale: w1 \[1-2 s\]/);
  const r = assembleWindows({ scratch: s, wins, f0: 0, f1: 2 * FPS, fps: FPS, out: path.join(s, 'o.mp4'), allowStale: true });
  assert.deepEqual(r.stale, [1]); assert.equal(r.frames, 60);
  assert.equal(path.basename(newestWindow(s, 1).file), 'w01-oldkeyoldkey.mp4');
});

test('a window with the wrong frame count, or different codec parameters, is refused', () => {
  const s = scratch(); mk(s, W(0)); mk(s, W(1), { frames: 25 });
  assert.throws(() => assembleWindows({ scratch: s, wins: [W(0), W(1)], f0: 0, f1: 2 * FPS, fps: FPS, out: path.join(s, 'o.mp4') }), /w1 has 25 frames, expected 30/);
  const t = scratch(); mk(t, W(0)); mk(t, W(1), { size: '200x356' });
  assert.throws(() => assembleWindows({ scratch: t, wins: [W(0), W(1)], f0: 0, f1: 2 * FPS, fps: FPS, out: path.join(t, 'o.mp4') }), /different codec parameters/);
});

test('--exact trims a range that is not on window boundaries to exactly its frames', () => {
  const s = scratch(), wins = [W(0), W(1), W(2)]; wins.forEach((w) => mk(s, w));
  const r = assembleWindows({ scratch: s, wins, f0: 10, f1: 75, fps: FPS, out: path.join(s, 'o.mp4'), exact: true });
  assert.equal(r.frames, 65); assert.equal(r.trimmed, true);
  assert.ok(!fs.existsSync(path.join(s, '.o.mp4.untrimmed.mp4')));
});

test('--exact: the trimmed picture starts at pts 0 on the 1/fps grid (display clock) and its first frame is source frame f0', () => {
  const s = scratch(), wins = [W(0), W(1), W(2)]; wins.forEach((w) => mk(s, w));
  const full = path.join(s, 'full.mp4'), out = path.join(s, 'o.mp4');
  assembleWindows({ scratch: s, wins, f0: 0, f1: 3 * FPS, fps: FPS, out: full });
  for (const f0 of [10, 15, 44]) {                     // the old -ss seek put the first frame half a frame late: some starts (15) rounded to pts 1/fps
    assembleWindows({ scratch: s, wins, f0, f1: 75, fps: FPS, out, exact: true });
    const c = videoClock(out);
    assert.equal(c.frames, 75 - f0); assert.equal(c.fps, FPS);
    assert.equal(c.pts[0], 0, `f0 ${f0}: first frame shown at ${c.pts[0]} s, not 0`);
    c.pts.forEach((p, i) => assert.ok(Math.abs(p - i / FPS) < 1e-3, `f0 ${f0}: frame ${i} at ${p} s, expected ${(i / FPS).toFixed(4)}`));
    const first = frameRgb(out, 0), d = [f0 - 1, f0, f0 + 1].map((i) => mad(first, frameRgb(full, i)));
    assert.ok(d[1] < 2 && d[1] < d[0] && d[1] < d[2], `f0 ${f0}: first frame vs source frames ${f0 - 1}/${f0}/${f0 + 1}: ${d.map((x) => x.toFixed(2)).join(' / ')}`);
  }
});

test('pickWindows reports missing windows without throwing; prune removes only stale files', () => {
  const s = scratch(); mk(s, W(0)); mk(s, W(1, 'oldkeyoldkey'));
  const p = pickWindows(s, [W(0), W(1), W(2)]);
  assert.deepEqual([p.picked.length, p.missing.map((w) => w.k)], [1, [1, 2]]);
  const gone = prune(s, [W(0)]);
  assert.deepEqual(gone.sort(), ['w01-oldkeyoldkey.json', 'w01-oldkeyoldkey.mp4']);
  assert.ok(readWindow(s, W(0)), 'the current window survives the prune');
});

test('the minutes estimate falls back to defaults and scales with frames and preview', () => {
  const full = estimateMinutes(1800, 'swiftshader', false), prev = estimateMinutes(1800, 'swiftshader', true);
  assert.ok(full.minutes > prev.minutes && full.minutes > 0);
  assert.ok(estimateMinutes(1800, 'd3d11', false).minutes < full.minutes, 'd3d11 is faster by default');
});
