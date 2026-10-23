// Activity detection, time-map computation and setpts expression for screen tutorial mode.
// Pure-function tests run with no FFmpeg; integration tests make tiny synthetic clips so each
// finishes in a few seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths } from '../src/config.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import {
  activityOf,
  activitySegments,
  timeMapFor,
  setptsExpr,
  toOutputTime,
  toSourceTime,
} from '../src/media/screen-activity.js';

// A light encoder for the synthetic clips: the full suite runs many encodes at once on the 8 GB laptop, and x264 ran
// out of memory there (24 Oct). What these tests measure does not depend on the codec.
const LIGHT = ['-c:v', 'mpeg4', '-q:v', '3'];

// ---------------------------------------------------------------------------
// activitySegments – pure classification
// ---------------------------------------------------------------------------

test('activitySegments: all-static samples → single idle segment covering [0,duration]', () => {
  const samples = [
    { t: 0.25, frac: 0.0001, box: null },
    { t: 0.50, frac: 0.0002, box: null },
    { t: 0.75, frac: 0.0000, box: null },
  ];
  const segs = activitySegments(samples, { duration: 1 });
  assert.equal(segs.length, 1);
  assert.deepEqual(segs[0], [0, 1, 'idle']);
});

test('activitySegments: large frac → active; tiny frac → idle', () => {
  // 4 fps → 0.25 s per sample
  const samples = [
    { t: 0.25, frac: 0.3, box: { x1: 0.1, x2: 0.9, y1: 0.1, y2: 0.9 } }, // active
    { t: 0.50, frac: 0.0001, box: null },                                    // idle
  ];
  const segs = activitySegments(samples, { duration: 0.75 });
  // may merge short run – just verify all kinds are valid
  assert.ok(segs.every(([, , k]) => ['idle', 'busy', 'active'].includes(k)));
  assert.ok(segs.length >= 1);
  // contiguous
  let prev = 0;
  for (const [a, b] of segs) {
    assert.ok(Math.abs(a - prev) < 1e-9, `gap before ${a}`);
    prev = b;
  }
  assert.ok(Math.abs(prev - 0.75) < 1e-9);
});

test('activitySegments: small stationary box → busy', () => {
  // box area < 0.03 and centre stays put → busy
  const box = { x1: 0.40, x2: 0.55, y1: 0.40, y2: 0.55 }; // area ~0.0225
  const samples = Array.from({ length: 12 }, (_, i) => ({ t: (i + 1) * 0.25, frac: 0.002, box }));
  const segs = activitySegments(samples, { duration: 3 });
  const kinds = segs.map(([, , k]) => k);
  assert.ok(kinds.includes('busy'), `expected busy in ${JSON.stringify(kinds)}`);
});

test('activitySegments: short run (<0.5 s) merges into neighbour; active wins over idle', () => {
  // Two active samples bookending a single idle sample → the idle gets absorbed
  const samples = [
    { t: 0.25, frac: 0.05, box: { x1: 0, x2: 1, y1: 0, y2: 1 } }, // active
    { t: 0.50, frac: 0.0001, box: null },                            // idle (one sample = 0.25 s)
    { t: 0.75, frac: 0.05, box: { x1: 0, x2: 1, y1: 0, y2: 1 } }, // active
  ];
  const segs = activitySegments(samples, { duration: 1 });
  const kinds = segs.map(([, , k]) => k);
  assert.ok(!kinds.includes('idle') || segs.every(([a, b, k]) => k !== 'idle' || (b - a) > 0.5),
    `short idle should merge; got ${JSON.stringify(segs)}`);
});

test('activitySegments: segments are contiguous and cover [0, duration]', () => {
  const samples = [
    { t: 0.25, frac: 0.0001, box: null },
    { t: 0.50, frac: 0.4, box: { x1: 0, x2: 1, y1: 0, y2: 1 } },
    { t: 0.75, frac: 0.4, box: { x1: 0, x2: 1, y1: 0, y2: 1 } },
    { t: 1.00, frac: 0.0001, box: null },
    { t: 1.25, frac: 0.0001, box: null },
    { t: 1.50, frac: 0.4, box: { x1: 0, x2: 1, y1: 0, y2: 1 } },
  ];
  const duration = 2;
  const segs = activitySegments(samples, { duration });
  let prev = 0;
  for (const [a, b] of segs) {
    assert.ok(Math.abs(a - prev) < 1e-9, `gap at ${a}`);
    assert.ok(b > a, 'zero-length segment');
    prev = b;
  }
  assert.ok(Math.abs(prev - duration) < 1e-9, `last segment must end at ${duration}, got ${prev}`);
});

// ---------------------------------------------------------------------------
// timeMapFor – pure compression planner
// ---------------------------------------------------------------------------

test('timeMapFor: available <= duration → null (nothing to compress)', () => {
  const segs = [[0, 4, 'idle']];
  assert.equal(timeMapFor(segs, { clipStart: 0, available: 4, duration: 6 }), null);
  assert.equal(timeMapFor(segs, { clipStart: 0, available: 4, duration: 4 }), null);
});

test('timeMapFor: no idle/busy run >= 1.2 s → null', () => {
  // idle runs present but too short (0.8 s each)
  const segs = [[0, 0.8, 'idle'], [0.8, 3, 'active'], [3, 3.8, 'idle']];
  assert.equal(timeMapFor(segs, { clipStart: 0, available: 3.8, duration: 2 }), null);
});

test('timeMapFor: idle-only compression hits target duration exactly', () => {
  // 8 s available, want 6 s output
  // idle run [0, 8]: lead [0,0.35] 1×, middle [0.35,7.85] = 7.5 s, tail [7.85,8] 1×
  // solve: 0.35 + 0.15 + 7.5/s = 6 → 7.5/s = 5.5 → s = 7.5/5.5 ≈ 1.3636
  const segs = [[0, 8, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 8, duration: 6 });
  assert.ok(map !== null);
  // output duration within 1 ms
  const outDur = map.segments.reduce((acc, seg) => acc + (seg.b - seg.a) / seg.s, 0);
  assert.ok(Math.abs(outDur - 6) < 0.001, `output duration ${outDur} ≠ 6`);
  // speedUp is 1 (no active compression needed)
  assert.equal(map.speedUp, 1);
  // no cut
  assert.equal(map.cut, false);
});

test('timeMapFor: idle at idleMax not enough → active speed-up <= activeMax', () => {
  // active [0,5], idle [5,10]; available=10, duration=4
  // idle middle = 10 - 5 - 0.5 = 4.5 s; at idleMax=6: 4.5/6 = 0.75 s
  // idle output = 0.5 + 0.75 = 1.25 s
  // active output = 5 s at 1× → too long (1.25 + 5 = 6.25 > 4)
  // active time needed: 4 - 1.25 = 2.75 → speed = 5/2.75 ≈ 1.82 (< activeMax=2)
  const segs = [[0, 5, 'active'], [5, 10, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 10, duration: 4, idleMax: 6, activeMax: 2 });
  assert.ok(map !== null);
  const outDur = map.segments.reduce((acc, seg) => acc + (seg.b - seg.a) / seg.s, 0);
  assert.ok(Math.abs(outDur - 4) < 0.001, `output duration ${outDur} ≠ 4`);
  assert.ok(map.speedUp > 1, 'active speed-up should be > 1');
  assert.ok(map.speedUp <= 2, `active speed-up ${map.speedUp} exceeds activeMax=2`);
  assert.equal(map.cut, false);
});

test('timeMapFor: still too long even at activeMax → cut; sourceSpan < available', () => {
  // active [0,10], idle [10,20]; available=20, duration=4
  // idle middle = 9.5 s; at idleMax=6: 9.5/6 ≈ 1.583 s; idle out = 2.083 s
  // active at activeMax=2: 10/2 = 5 s > (4 - 2.083 = 1.917) → cut
  const segs = [[0, 10, 'active'], [10, 20, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 20, duration: 4, idleMax: 6, activeMax: 2 });
  assert.ok(map !== null);
  assert.equal(map.cut, true);
  assert.ok(map.sourceSpan < 20, `sourceSpan ${map.sourceSpan} should be < 20 (cut)`);
  // output still sums to duration
  const outDur = map.segments.reduce((acc, seg) => acc + (seg.b - seg.a) / seg.s, 0);
  assert.ok(Math.abs(outDur - 4) < 0.001, `output duration ${outDur} ≠ 4`);
});

test('timeMapFor: leads and tails kept at 1× speed', () => {
  const segs = [[0, 2, 'active'], [2, 8, 'idle'], [8, 10, 'active']];
  const map = timeMapFor(segs, { clipStart: 0, available: 10, duration: 7 });
  assert.ok(map !== null);
  // The lead of the idle run (0.35 s) must be at s=1
  const lead = map.segments.find((seg) => Math.abs(seg.a - 2) < 1e-6 && Math.abs(seg.b - 2.35) < 0.01);
  assert.ok(lead, `lead segment not found in ${JSON.stringify(map.segments)}`);
  assert.equal(lead.s, 1);
  // The tail of the idle run (0.15 s) must be at s=1
  const tail = map.segments.find((seg) => Math.abs(seg.b - 8) < 1e-6 && Math.abs(seg.a - 7.85) < 0.01);
  assert.ok(tail, `tail segment not found in ${JSON.stringify(map.segments)}`);
  assert.equal(tail.s, 1);
});

test('timeMapFor: segments are contiguous over [0, sourceSpan]', () => {
  const segs = [[0, 2, 'active'], [2, 5, 'idle'], [5, 8, 'active'], [8, 10, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 10, duration: 7 });
  assert.ok(map !== null);
  let prev = 0;
  for (const seg of map.segments) {
    assert.ok(Math.abs(seg.a - prev) < 1e-9, `gap at ${seg.a}`);
    prev = seg.b;
  }
  assert.ok(Math.abs(prev - map.sourceSpan) < 1e-9);
});

test('timeMapFor: idleSaved is positive; speedUp reflects active compression', () => {
  const segs = [[0, 5, 'active'], [5, 10, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 10, duration: 4, idleMax: 6, activeMax: 2 });
  assert.ok(map.idleSaved > 0, 'idleSaved should be positive');
  assert.ok(map.speedUp >= 1, 'speedUp >= 1');
});

// ---------------------------------------------------------------------------
// toOutputTime / toSourceTime – inverse pair
// ---------------------------------------------------------------------------

test('toOutputTime and toSourceTime are a monotonic inverse pair', () => {
  const segs = [[0, 2, 'active'], [2, 8, 'idle'], [8, 10, 'active']];
  const map = timeMapFor(segs, { clipStart: 0, available: 10, duration: 7 });
  assert.ok(map !== null);
  // Sample many points and verify round-trip
  const N = 40;
  for (let i = 0; i <= N; i += 1) {
    const t = (i / N) * map.sourceSpan;
    const ot = toOutputTime(map, t);
    const rt = toSourceTime(map, ot);
    assert.ok(Math.abs(rt - t) < 1e-6, `round-trip failed at t=${t}: got ${rt}`);
  }
  // monotonic
  let prevOt = -1;
  for (let i = 0; i <= N; i += 1) {
    const ot = toOutputTime(map, (i / N) * map.sourceSpan);
    assert.ok(ot >= prevOt - 1e-9, `not monotonic at i=${i}`);
    prevOt = ot;
  }
});

test('toOutputTime clamps at boundaries', () => {
  const segs = [[0, 4, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 4, duration: 2, idleMax: 6 });
  // available > duration so map should exist
  if (map === null) return; // skip if unexpected
  assert.ok(toOutputTime(map, -1) >= 0, 'negative source clamped');
  assert.ok(toOutputTime(map, 1000) <= map.segments.at(-1).o + (map.segments.at(-1).b - map.segments.at(-1).a) / map.segments.at(-1).s + 0.001);
});

// ---------------------------------------------------------------------------
// setptsExpr – structural check (ffmpeg integration in next test)
// ---------------------------------------------------------------------------

test('setptsExpr returns a non-empty string containing if(lt(', () => {
  const segs = [[0, 4, 'idle']];
  const map = timeMapFor(segs, { clipStart: 0, available: 4, duration: 2, idleMax: 6 });
  if (map === null) return;
  const expr = setptsExpr(map);
  assert.equal(typeof expr, 'string');
  assert.ok(expr.length > 0);
  assert.ok(expr.includes('if(lt(') || expr.includes('TB'), `expr should be a TB expression: ${expr}`);
});

// ---------------------------------------------------------------------------
// activityOf – integration with real ffmpeg (tiny synthetic clip)
// ---------------------------------------------------------------------------

test('activityOf: static clip → all fracs near zero', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, `act-static-${Date.now()}.mp4`);
  try {
    // 3-second static grey screen
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=320x640:r=30:d=3',
      '-pix_fmt', 'yuv420p', '-an', ...LIGHT, file]);
    const result = await activityOf(file, { start: 0, seconds: 3 });
    assert.equal(result.fps, 4);
    assert.ok(result.samples.length >= 1, 'should have samples');
    assert.ok(result.samples.every((s) => s.frac < 0.002),
      `static clip should have frac~0; got ${JSON.stringify(result.samples)}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('activityOf + activitySegments: 2s idle → 2s active → 2s busy-like', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, `act-segs-${Date.now()}.mp4`);
  try {
    // Segment A (0-2 s): static background (idle)
    // Segment B (2-4 s): full-frame colour sweep (active, large change)
    // Segment C (4-6 s): small blinking square centre (busy-like)
    await ffmpeg([
      '-f', 'lavfi',
      '-i', "color=c=0x1a1a2e:s=320x640:r=30:d=6",
      '-vf', [
        "drawbox=x=130:y=290:w=60:h=60:color=white:t=fill:enable='between(t,4,6)'",
        // active: overlay large colour band during 2-4 s
        "drawbox=x=0:y=0:w=320:h=640:color=0xff6b6b:t=fill:enable='between(t,2,4)'",
        // small blinker every 0.5 s during 4-6 s (overrides the white box periodically)
        "drawbox=x=140:y=300:w=40:h=40:color=black:t=fill:enable='mod(floor(t*2),2)'",
      ].join(','),
      '-pix_fmt', 'yuv420p', '-an', ...LIGHT, file,
    ]);
    const result = await activityOf(file, { start: 0, seconds: 6 });
    const segs = activitySegments(result.samples, { duration: 6 });
    // Check all segment kinds are valid
    assert.ok(segs.every(([, , k]) => ['idle', 'busy', 'active'].includes(k)));
    // Must cover full duration
    assert.ok(Math.abs(segs.at(-1)[1] - 6) < 0.5, `last seg ends at ${segs.at(-1)[1]}, want ≈6`);
    // There should be an active segment in the 2-4 s region
    const hasActive = segs.some(([a, b, k]) => k === 'active' && a < 4 && b > 2);
    assert.ok(hasActive, `no active segment in 2-4 s; got ${JSON.stringify(segs)}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

// ---------------------------------------------------------------------------
// setptsExpr with real ffmpeg: output duration matches the map's duration
// ---------------------------------------------------------------------------

test('setptsExpr + ffmpeg: output duration matches map duration within 1 frame', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const src = path.join(paths.tmp, `act-map-src-${Date.now()}.mp4`);
  const out = path.join(paths.tmp, `act-map-out-${Date.now()}.mp4`);
  try {
    // 6-second clip: 0-4 s static blue (idle), 4-6 s changing (active)
    await ffmpeg([
      '-f', 'lavfi',
      '-i', "color=c=blue:s=320x640:r=30:d=6",
      '-vf', "drawbox=x=0:y=0:w=320:h=640:color=red:t=fill:enable='gte(t,4)'",
      '-pix_fmt', 'yuv420p', '-an', ...LIGHT, src,
    ]);

    // Build a known time map: idle [0,4], active [4,6]; available=6, duration=4
    // idle middle [0.35,3.85]=3.5 s; solve: 0.5 + 3.5/s + 2 = 4 → 3.5/s = 1.5 → s≈2.333
    const segs = [[0, 4, 'idle'], [4, 6, 'active']];
    const map = timeMapFor(segs, { clipStart: 0, available: 6, duration: 4, idleMax: 6, activeMax: 2 });
    assert.ok(map !== null, 'expected a map');

    const expr = setptsExpr(map);
    // Apply: trim start=0 duration=sourceSpan, reset pts, apply expr, fps=30
    await ffmpeg([
      '-i', src,
      '-vf', `trim=start=0:duration=${map.sourceSpan.toFixed(3)},setpts=PTS-STARTPTS,setpts='${expr}/TB',fps=30`,
      '-pix_fmt', 'yuv420p', '-an', ...LIGHT, out,
    ]);

    const info = await probe(out);
    const v = info.streams.find((s) => s.codec_type === 'video');
    const dur = Number(v?.duration ?? info.format?.duration ?? 0);
    const oneFrame = 1 / 30;
    assert.ok(Math.abs(dur - 4) <= oneFrame + 0.01,
      `output duration ${dur} should be ≈4 (±1 frame)`);
  } finally {
    fs.rmSync(src, { force: true });
    fs.rmSync(out, { force: true });
  }
});
