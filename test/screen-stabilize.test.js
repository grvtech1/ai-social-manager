// Camera-score detection and two-pass vidstab steadying for screen tutorial mode.
// Tiny synthetic clips (3–4 s) keep each test under a few seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths } from '../src/config.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { activityOf } from '../src/media/screen-activity.js';
import { cameraScore, stabilizeFile } from '../src/media/screen-stabilize.js';

// ---------------------------------------------------------------------------
// cameraScore – noise-floor detection
// ---------------------------------------------------------------------------

test('cameraScore: static screen-like clip → camera false, score near zero', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, `cam-screen-${Date.now()}.mp4`);
  try {
    // Solid background + static text: identical frames → almost no pixel diff.
    await ffmpeg([
      '-f', 'lavfi', '-i', 'color=c=0x1a1a2e:s=320x640:r=30:d=3',
      '-vf', "drawtext=text='Hello Screen':fontcolor=white:fontsize=28:x=80:y=300",
      '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', file,
    ]);
    const result = await cameraScore(file, {});
    assert.equal(typeof result.score, 'number');
    assert.equal(result.camera, false, `static screen should not be detected as camera; score=${result.score}`);
    assert.ok(result.score < 0.05, `screen score ${result.score} expected < 0.05`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('cameraScore: temporal-noise clip → camera true, score clearly above threshold', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, `cam-noise-${Date.now()}.mp4`);
  try {
    // Same clip but every frame gets random noise → many tiny pixel diffs between frames.
    await ffmpeg([
      '-f', 'lavfi', '-i', 'color=c=0x1a1a2e:s=320x640:r=30:d=3',
      '-vf', [
        "drawtext=text='Hello Camera':fontcolor=white:fontsize=28:x=80:y=300",
        'noise=alls=15:allf=t',   // temporal noise simulates sensor noise
      ].join(','),
      '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', file,
    ]);
    const result = await cameraScore(file, {});
    assert.equal(result.camera, true, `noisy clip should be detected as camera; score=${result.score}`);
    assert.ok(result.score >= 0.05, `noise score ${result.score} expected >= 0.05`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('cameraScore: score is a number in [0, 1]', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const file = path.join(paths.tmp, `cam-bounds-${Date.now()}.mp4`);
  try {
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=160x320:r=30:d=2',
      '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-an', file]);
    const { score } = await cameraScore(file, {});
    assert.ok(score >= 0 && score <= 1, `score out of range: ${score}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

// ---------------------------------------------------------------------------
// stabilizeFile – two-pass vidstab
// ---------------------------------------------------------------------------

test('stabilizeFile: output exists, duration and frame count match source within tolerance', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = path.join(paths.tmp, `stab-basic-${Date.now()}`);
  fs.mkdirSync(dir);
  const src = path.join(dir, 'src.mp4');
  const out = path.join(dir, 'out.mp4');
  try {
    // 4-second clip with sinusoidal crop jitter (simulates hand-held camera shake).
    // testsrc2 gives rich content so vidstab has features to track.
    await ffmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=s=360x700:r=30:d=4',
      '-vf', [
        "crop=320:640:x='20+18*sin(n/4)':y='30+18*cos(n/6)'",
        'format=yuv420p',
      ].join(','),
      '-c:v', 'libx264', '-crf', '18', '-an', src,
    ]);

    const srcInfo = await probe(src);
    const srcFmt = srcInfo.format;
    const srcDur = Number(srcFmt?.duration ?? 0);

    const result = await stabilizeFile(src, out, { cwd: dir });

    // 1. Output file must be created and returned correctly
    assert.ok(fs.existsSync(out), 'output file should exist');
    assert.equal(result.out, out);

    // 2. Duration within 0.05 s of source
    const outInfo = await probe(out);
    const outDur = Number(outInfo.format?.duration ?? 0);
    assert.ok(Math.abs(outDur - srcDur) <= 0.05,
      `duration src=${srcDur.toFixed(3)} out=${outDur.toFixed(3)}`);

    // 3. Frame count within 1 of source (vidstab may trim one border frame)
    const srcV = srcInfo.streams.find((s) => s.codec_type === 'video');
    const outV = outInfo.streams.find((s) => s.codec_type === 'video');
    const srcFrames = Number(srcV?.nb_frames ?? 0);
    const outFrames = result.frames;
    if (srcFrames > 0 && outFrames > 0) {
      assert.ok(Math.abs(outFrames - srcFrames) <= 2,
        `frames src=${srcFrames} out=${outFrames}`);
    }

    // 4. No audio track in output
    const outAudio = outInfo.streams.find((s) => s.codec_type === 'audio');
    assert.ok(!outAudio, 'stabilized file should have no audio');

    // 5. .trf file must be cleaned up (not left in cwd)
    const leftovers = fs.readdirSync(dir).filter((f) => f.endsWith('.trf'));
    assert.ok(leftovers.length === 0, `.trf not cleaned up: ${leftovers.join(', ')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stabilizeFile: residual jitter is lower than input jitter', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = path.join(paths.tmp, `stab-jitter-${Date.now()}`);
  fs.mkdirSync(dir);
  const src = path.join(dir, 'src.mp4');
  const out = path.join(dir, 'out.mp4');
  try {
    // Create a clip with large, measurable jitter: 20 px oscillation on testsrc2.
    // Frame-to-frame differences will be high because content shifts.
    await ffmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=s=380x720:r=30:d=4',
      '-vf', [
        "crop=320:640:x='30+25*sin(n/3)':y='40+25*cos(n/5)'",
        'format=yuv420p',
      ].join(','),
      '-c:v', 'libx264', '-crf', '18', '-an', src,
    ]);

    await stabilizeFile(src, out, { cwd: dir });

    const srcInfo = await probe(src);
    const outInfo = await probe(out);
    const srcDur = Number(srcInfo.format?.duration ?? 4);
    const outDur = Number(outInfo.format?.duration ?? 4);

    const srcAct = await activityOf(src, { start: 0, seconds: srcDur });
    const outAct = await activityOf(out, { start: 0, seconds: outDur });

    const avgSrc = srcAct.samples.reduce((s, x) => s + x.frac, 0) / (srcAct.samples.length || 1);
    const avgOut = outAct.samples.reduce((s, x) => s + x.frac, 0) / (outAct.samples.length || 1);

    // Stabilized footage should have less frame-to-frame movement than the jittered source.
    assert.ok(avgOut < avgSrc,
      `stabilized avg frac ${avgOut.toFixed(4)} should be < original ${avgSrc.toFixed(4)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stabilizeFile: AbortSignal cancels the job cleanly', async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = path.join(paths.tmp, `stab-abort-${Date.now()}`);
  fs.mkdirSync(dir);
  const src = path.join(dir, 'src.mp4');
  const out = path.join(dir, 'out.mp4');
  try {
    // A longer clip so we can abort before it finishes
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x640:r=30:d=6',
      '-pix_fmt', 'yuv420p', '-an', '-c:v', 'libx264', '-crf', '23', src]);

    const ac = new AbortController();
    // Abort almost immediately
    setTimeout(() => ac.abort(new Error('test abort')), 50);
    await assert.rejects(
      () => stabilizeFile(src, out, { cwd: dir, signal: ac.signal }),
      'stabilizeFile should reject on abort',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
