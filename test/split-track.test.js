// The clip track of a face-first video with split points: blank clips for the face points and
// the demo / AI clips between them. Clips with different colour tags (an untagged blank, a Veo
// clip tagged smpte170m) must still play at their own times, never sped up or cut short.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { aiFill, encodeGapClip, encodeStockClip, jumpZoom, stackSplit } from '../src/media/split.js';

async function lumaAt(file, t, x, y) {
  const raw = path.join(path.dirname(file), `px-${t}.raw`);
  await ffmpeg(['-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},format=gray`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  return b.reduce((a, v) => a + v, 0) / b.length;
}

test('clips with different colour tags keep their place on the clip track', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-track-'));
  try {
    const frame = { presH: 820, clipH: 1100, top: 60 };
    // A Veo-like clip: bright yellow, tagged smpte170m (as Flow's downloads are).
    const veo = path.join(dir, 'veo.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xeeee22:s=1280x720:r=24:d=3', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'smpte170m', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', veo]);
    const strip = path.join(dir, 'strip.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=1080x820:r=30:d=7', '-pix_fmt', 'yuv420p', strip]);
    const clips = [
      await encodeGapClip({ dir, index: 0, duration: 2, frame }),
      await encodeStockClip({ dir, index: 1, asset: { path: veo }, duration: 3, frame, fit: true }),
      await encodeGapClip({ dir, index: 2, duration: 2, frame }),
    ];
    const out = await stackSplit({ dir, presenterFile: strip, clipFiles: clips, settings: {}, frame, total: 7, out: 'split.mp4' });
    const duration = Number((await probe(out)).format.duration);
    assert.ok(Math.abs(duration - 7) < 0.15, `the track lasts the whole video (${duration.toFixed(2)} s)`);
    const y = frame.presH + 550;
    assert.ok(await lumaAt(out, 1, 540, y) < 40, 'a blank first');
    assert.ok(await lumaAt(out, 3.5, 540, y) > 170, 'the AI clip in the middle, on time');
    assert.ok(await lumaAt(out, 6, 540, y) < 40, 'a blank after it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The punch-in on every other shot grows the picture around your face, so the face stays where
// it was placed (the captions sit just under it). It once grew from the top-left corner: a
// scale whose size changes mid-stream left crop's centre at its first-frame value, and the
// face slid down and right under the captions.
async function whiteCentre(file, t, w, h) {
  const raw = path.join(path.dirname(file), `c-${t}.raw`);
  await ffmpeg(['-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let i = 0; i < w * h; i += 1) if (b[i] > 128) { sx += i % w; sy += Math.floor(i / w); n += 1; }
  return { x: sx / n, y: sy / n, area: n };
}

test('the punch-in zooms around the face, which stays in place and only grows', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-punch-'));
  const [w, h, faceY] = [540, 960, 538];
  const src = path.join(dir, 'src.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', `color=black:s=${w}x${h}:d=3:r=25,drawbox=x=${w / 2 - 10}:y=${faceY - 10}:w=20:h=20:color=white:t=fill`, '-pix_fmt', 'yuv420p', src]);
  const out = path.join(dir, 'out.mp4');
  // Shots change at 1 s and 2 s: the second shot (1–2 s) is punched in.
  await ffmpeg(['-i', src, '-filter_complex', `[0:v]null${jumpZoom(w, h, [0, 1, 2], 3, faceY)},format=yuv420p[v]`, '-map', '[v]', '-c:v', 'libx264', '-crf', '10', out]);
  const before = await whiteCentre(out, 0.5, w, h);
  const punched = await whiteCentre(out, 1.5, w, h);
  assert.ok(Math.abs(before.x - w / 2) < 1.5 && Math.abs(before.y - faceY) < 1.5, `unzoomed face at ${before.x},${before.y}`);
  assert.ok(Math.abs(punched.x - w / 2) < 2 && Math.abs(punched.y - faceY) < 2, `the punched-in face moved to ${punched.x},${punched.y}`);
  assert.ok(punched.area > before.area * 1.15, 'and is bigger');
});

// NOTE: aiFill(8, 13.5) formerly returned { loop: true }.  After F5 it returns
// { bounce: true, slow: 1 } because the 8 s clip is within MAX_BOUNCE_S and
// the bounced version (≈16 s) already covers the 13.5 s point (played as made, ended with the point).
// This test is updated to capture the new intended behaviour.
test('an AI clip a little shorter than its point plays slower to fill it; a 2× shorter one bounces (no jump back)', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  assert.deepEqual(aiFill(8, 6), { slow: 1 });
  assert.ok(Math.abs(aiFill(8, 12).slow - 1.515) < 0.002, 'half as long again: 1.5 times slower, with 1 % over');
  // k = 13.5/8 = 1.6875 > AI_STRETCH_MAX; 8 ≤ MAX_BOUNCE_S; kBounced = 13.5/16 = 0.844 → bounce+slow.
  const bounced135 = aiFill(8, 13.5);
  assert.equal(bounced135.bounce, true, 'clip within bounce limit → bounce, not plain loop');
  assert.equal(bounced135.slow, 1, 'the bounced clip already covers the point: as made, never sped up');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-aifill-'));
  try {
    const frame = { presH: 820, clipH: 1100, top: 60, split: false };
    // 2 s of a white square moving left to right (an AI clip's slow push, in miniature).
    const clip = path.join(dir, 'ai.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=24:d=2', '-f', 'lavfi', '-i', 'color=c=white:s=100x100:r=24:d=2', '-filter_complex', "[0:v][1:v]overlay=x='t*500':y=300", '-pix_fmt', 'yuv420p', '-t', '2', clip]);
    // In the 1080 × 1100 window the clip is 1080 wide (0.84375), 246 px down: the square's row is y ≈ 541.
    const y = 533;
    const slowed = await encodeStockClip({ dir, index: 1, asset: { path: clip }, duration: 3, frame, fit: true });
    assert.ok(Math.abs(Number((await probe(slowed)).format.duration) - 3) < 0.1, 'it lasts the point');
    assert.ok(await lumaAt(slowed, 2.85, 828, y) > 170, 'near its end it is still moving right');
    assert.ok(await lumaAt(slowed, 2.85, 393, y) < 60, 'it never jumped back to the start');
    // 2 s clip, 4 s point: k=2 > AI_STRETCH_MAX; bounced clip ≈ 4 s slowed by 1.01 → fills the
    // point as a ping-pong (forward then backward) with no jump back to frame 0.
    const bounced = await encodeStockClip({ dir, index: 2, asset: { path: clip }, duration: 4, frame, fit: true });
    assert.ok(Math.abs(Number((await probe(bounced)).format.duration) - 4) < 0.1, 'bounced clip lasts the full point');
    // At 2.85 s the clip is in its reverse pass: the square is moving LEFT (back toward frame 0),
    // not at the far-left start position it would have if the clip had looped back to t=0.
    assert.ok(await lumaAt(bounced, 2.85, 393, y) < 60, 'ping-pong: no jump back to start at 2.85 s');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
