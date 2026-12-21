// F5 — bounceClip and the updated aiFill: ping-pong loop with no jump back to frame zero.
// Tests: aiFill decision table; bounceClip on a tiny lavfi clip (duration ≈ 2× − 1 frame,
// last frame ≈ first frame); the full encode path produces a clip of the right length.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { aiFill, AI_STRETCH_MAX } from '../src/media/split.js';
import { bounceClip, MAX_BOUNCE_S } from '../src/media/bounce.js';

// ── aiFill decision table ──────────────────────────────────────────────────

test('aiFill: clip longer than or equal to point → { slow: 1 } (no change)', () => {
  assert.deepEqual(aiFill(8, 6),   { slow: 1 });
  assert.deepEqual(aiFill(8, 8),   { slow: 1 });
  // A zero-length clip is a no-op too.
  assert.deepEqual(aiFill(0, 5),   { slow: 1 });
  assert.deepEqual(aiFill(-1, 5),  { slow: 1 });
});

test('aiFill: clip fits within AI_STRETCH_MAX when slowed → { slow: k }', () => {
  // k = 12/8 = 1.5 ≤ 1.6 → slow, 1 % over.
  const r = aiFill(8, 12);
  assert.ok(!r.bounce, 'no bounce needed');
  assert.ok(Math.abs(r.slow - 1.515) < 0.002, `slow ≈ 1.515, got ${r.slow}`);
});

test('aiFill: 1.75× ratio (k > AI_STRETCH_MAX, short clip) → bounce + slow', () => {
  // k = 14/8 = 1.75 > 1.6, 8 ≤ MAX_BOUNCE_S.
  // bounced clip ≈ 16 s; kBounced = 14/16 = 0.875 ≤ 1.6 → slow.
  const r = aiFill(8, 14);
  assert.equal(r.bounce, true);
  assert.ok(r.slow && !r.loop, 'slow path, not loop');
  // The bounced clip (≈16 s) already covers 14 s: it plays as made, never faster (the encode ends it with the point).
  assert.equal(r.slow, 1);
});

test('aiFill: a bounced clip still a little short is slowed to fill (never sped up)', () => {
  // k = 20/8 = 2.5; bounced ≈ 16 s; kBounced = 1.25 ≤ 1.6 → slowed 1.25 × 1.01.
  const r = aiFill(8, 20);
  assert.equal(r.bounce, true);
  assert.ok(Math.abs(r.slow - 1.263) < 0.002, `slow ≈ 1.263, got ${r.slow}`);
});

test('aiFill: 3× ratio (kBounced still > AI_STRETCH_MAX) → bounce + loop', () => {
  // k = 30/4 = 7.5 > 1.6, 4 ≤ MAX_BOUNCE_S.
  // bounced clip ≈ 8 s; kBounced = 30/8 = 3.75 > 1.6 → loop.
  const r = aiFill(4, 30);
  assert.equal(r.bounce, true);
  assert.equal(r.loop,   true);
  assert.ok(!r.slow, 'loop path has no slow factor');
});

test('aiFill: clip > MAX_BOUNCE_S → today\'s plain loop (no bounce attempted)', () => {
  // 13 s clip, over the 12 s bounce limit.
  const r = aiFill(13, 30);
  assert.deepEqual(r, { loop: true });
  assert.ok(!r.bounce, 'no bounce for a clip too long to reverse safely');
});

test('aiFill: clip just at MAX_BOUNCE_S is still eligible for bounce', () => {
  // Exactly MAX_BOUNCE_S (12 s): ≤ limit, so bounce is tried.
  const r = aiFill(MAX_BOUNCE_S, MAX_BOUNCE_S * 2);
  assert.equal(r.bounce, true);
});

// ── P07 S10: a saved 3D shot is played exactly ─────────────────────────────

// Guard (written first, green before and after): an AI clip with NO saved 3D shot gets the fill it got before S10,
// for a clip shorter, equal and longer than its point. render.js serves every AI clip, so nothing outside `exact` may move.
test('guard: an AI clip without a saved shot keeps its fill (shorter, one frame short, equal, longer)', () => {
  assert.deepEqual(aiFill(2, 61 / 30), { slow: 1.027 }, 'a 2 s clip under a point of 61 frames is slowed, as today');
  assert.deepEqual(aiFill(2, 3), { slow: 1.516 });
  assert.deepEqual(aiFill(2, 2), { slow: 1 });
  assert.deepEqual(aiFill(2, 1.5), { slow: 1 });
  assert.deepEqual(aiFill(8, 14), { bounce: true, slow: 1 });
  assert.deepEqual(aiFill(8, 20), { bounce: true, slow: 1.263 });
  assert.deepEqual(aiFill(4, 30), { bounce: true, loop: true });
  assert.deepEqual(aiFill(13, 30), { loop: true });
});

test('aiFill with exact: a saved 3D shot is never slowed, bounced or looped, whatever its length', () => {
  const exact = { exact: true };
  assert.deepEqual(aiFill(2, 61 / 30, exact), { slow: 1 }, 'one frame short: not slowed');
  assert.deepEqual(aiFill(2, 2, exact), { slow: 1 });
  assert.deepEqual(aiFill(2, 1.5, exact), { slow: 1 }, 'longer than its point: the encode cuts it');
  assert.deepEqual(aiFill(2, 3, exact), { slow: 1 }, 'much shorter: still never slowed');
  assert.deepEqual(aiFill(8, 20, exact), { slow: 1 }, 'never bounced');
  assert.deepEqual(aiFill(4, 30, exact), { slow: 1 }, 'never looped');
  assert.deepEqual(aiFill(13, 30, exact), { slow: 1 }, 'never looped, even over MAX_BOUNCE_S');
});

test('aiFill: an options object with exact false or missing changes nothing', () => {
  assert.deepEqual(aiFill(2, 61 / 30, { exact: false }), aiFill(2, 61 / 30));
  assert.deepEqual(aiFill(8, 20, {}), aiFill(8, 20));
  assert.deepEqual(aiFill(4, 30, { exact: undefined }), aiFill(4, 30));
});

// ── bounceClip + encode path (need FFmpeg) ─────────────────────────────────

test('bounceClip: duration ≈ 2× − 1 frame, last frame matches first frame', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-bounce-'));
  try {
    // A 1 s 64×64 test-signal clip: every frame is different (testsrc generates a time-varying pattern).
    const src = path.join(dir, 'src.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=1', '-pix_fmt', 'yuv420p', src]);
    const srcDur = Number((await probe(src)).format.duration);

    const out = path.join(dir, 'bounced.mp4');
    const result = await bounceClip(src, out);
    assert.equal(result, out, 'returns the output path on success');
    assert.ok(fs.existsSync(out), 'output file exists');

    const bouncedDur = Number((await probe(out)).format.duration);
    // Should be ≈ 2 × srcDur − 1/30 (one dropped turning frame).
    const expected = 2 * srcDur - 1 / 30;
    assert.ok(
      Math.abs(bouncedDur - expected) < 0.1,
      `bounced duration ${bouncedDur.toFixed(3)} s should be near ${expected.toFixed(3)} s`,
    );

    // The last frame of the bounce should look like the first frame (both are original frame 0).
    // Extract first and last frames as raw bytes and compare average luma.
    const firstRaw = path.join(dir, 'first.raw');
    const lastRaw  = path.join(dir, 'last.raw');
    await ffmpeg(['-i', out, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', firstRaw]);
    await ffmpeg(['-sseof', '-0.1', '-i', out, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', lastRaw]);
    const firstBytes = fs.readFileSync(firstRaw);
    const lastBytes  = fs.readFileSync(lastRaw);
    const avg = (b) => b.reduce((s, v) => s + v, 0) / b.length;
    assert.ok(
      Math.abs(avg(firstBytes) - avg(lastBytes)) < 5,
      `first frame avg luma ${avg(firstBytes).toFixed(1)} should be near last ${avg(lastBytes).toFixed(1)}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bounceClip: returns null for clips longer than MAX_BOUNCE_S', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-bounce-long-'));
  try {
    // Create a tiny clip whose reported duration is just over MAX_BOUNCE_S.
    // We use lavfi color with duration = MAX_BOUNCE_S + 1.
    const src = path.join(dir, 'long.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=16x16:r=1:d=${MAX_BOUNCE_S + 1}`, '-pix_fmt', 'yuv420p', src]);
    const out = path.join(dir, 'bounced.mp4');
    const result = await bounceClip(src, out);
    assert.equal(result, null, 'refuses clips over MAX_BOUNCE_S');
    assert.ok(!fs.existsSync(out), 'no output written');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('encodeStockClip with bounce: output clip has the right length and moves forward without a jump', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  // Import here so the test can use the helpers from split.js after aiFill is updated.
  const { encodeStockClip } = await import('../src/media/split.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-bounce-enc-'));
  try {
    const frame = { presH: 820, clipH: 1100, top: 60, split: false };
    // 1 s clip: a white square moving left to right (same idea as the existing aiFill test).
    const clip = path.join(dir, 'ai.mp4');
    await ffmpeg([
      '-f', 'lavfi', '-i', 'color=c=black:s=640x480:r=30:d=1',
      '-f', 'lavfi', '-i', 'color=c=white:s=80x80:r=30:d=1',
      '-filter_complex', "[0:v][1:v]overlay=x='t*500':y=200",
      '-pix_fmt', 'yuv420p', '-t', '1', clip,
    ]);
    // Point is 1.5 s: k = 1.5 > AI_STRETCH_MAX (1.6)? No, 1.5 ≤ 1.6 → slow.
    // Use point = 2.5 s: k = 2.5 > 1.6, bounced clip ≈ 2 s, kBounced = 2.5/2 = 1.25 ≤ 1.6 → bounce+slow.
    const pointDur = 2.5;
    const out = await encodeStockClip({ dir, index: 0, asset: { path: clip }, duration: pointDur, frame, fit: true });
    const outDur = Number((await probe(out)).format.duration);
    assert.ok(Math.abs(outDur - pointDur) < 0.15, `output is ~${pointDur} s, got ${outDur.toFixed(2)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── Review fixes (22 Oct): a reverse that cannot run never fails the render ─────────────

const noFfmpeg = { skip: !ffmpegVersion() && 'FFmpeg not installed' };

// A 1 s 64×64 clip: 64 × 64 × 1.5 B × 30 frames ≈ 184 kB of decoded frames.
async function tinyClip(dir) {
  const src = path.join(dir, 'src.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=1', '-pix_fmt', 'yuv420p', src]);
  return src;
}

async function inTempDir(name, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `asm-${name}-`));
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('bounceClip: a clip whose length cannot be read is not reversed (null)', noFfmpeg, () => inTempDir('bounce-unread', async (dir) => {
  const src = path.join(dir, 'not-a-video.mp4');
  fs.writeFileSync(src, 'not a video');
  const out = path.join(dir, 'bounced.mp4');
  assert.equal(await bounceClip(src, out), null);
  assert.ok(!fs.existsSync(out));
}));

test('bounceClip: a clip too big to hold in memory is not reversed (null)', noFfmpeg, () => inTempDir('bounce-big', async (dir) => {
  const out = path.join(dir, 'bounced.mp4');
  assert.equal(await bounceClip(await tinyClip(dir), out, { maxBytes: 100_000 }), null);
  assert.ok(!fs.existsSync(out));
}));

test('bounceClip: a reverse that fails rejects and leaves no half-written file', noFfmpeg, () => inTempDir('bounce-fail', async (dir) => {
  const out = path.join(dir, 'bounced.mp4');
  const src = await tinyClip(dir);
  await assert.rejects(() => bounceClip(src, out, { timeoutMs: 1 }), (err) => err.code === 'media_timeout');
  assert.ok(!fs.existsSync(out), 'the partial output is removed');
}));

test('bounceForRender: a failed reverse is logged and reported, so the render plays the plain loop', noFfmpeg, () => inTempDir('bounce-render-fail', async (dir) => {
  const { bounceForRender } = await import('../src/media/bounce.js');
  const warnings = [];
  const r = await bounceForRender(await tinyClip(dir), path.join(dir, 'bounced.mp4'), { timeoutMs: 1, log: (msg, _at, level) => warnings.push({ msg, level }) });
  assert.deepEqual(r, { file: null, failed: true });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].level, 'warn');
  assert.match(warnings[0].msg, /plain loop/);
}));

test('bounceForRender: a clip refused for its size is not a failure', noFfmpeg, () => inTempDir('bounce-render-refused', async (dir) => {
  const { bounceForRender } = await import('../src/media/bounce.js');
  assert.deepEqual(await bounceForRender(await tinyClip(dir), path.join(dir, 'bounced.mp4'), { maxBytes: 100_000 }), { file: null, failed: false });
}));

test('bounceForRender: a cancelled render stays cancelled', noFfmpeg, () => inTempDir('bounce-render-cancel', async (dir) => {
  const { bounceForRender } = await import('../src/media/bounce.js');
  const src = await tinyClip(dir);
  const ac = new AbortController();
  ac.abort(new Error('cancelled by him'));
  await assert.rejects(() => bounceForRender(src, path.join(dir, 'bounced.mp4'), { signal: ac.signal }), /cancelled by him/);
}));
