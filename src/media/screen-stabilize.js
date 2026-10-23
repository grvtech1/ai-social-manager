// Camera detection and two-pass video stabilisation for screen tutorial mode.
// A real screen capture is pixel-identical between frames (score ≈ 0).
// A phone filming a screen has sensor noise and hand shake (score high).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';

// ── sampling (same 4-fps / 160-px / gray / tblend pattern as autozoom.js) ───
const SAMPLE_FPS = 4;
const SAMPLE_W = 160;

// ── camera-score thresholds ──────────────────────────────────────────────────
// A pixel changed by this many grey levels between frames counts as sensor noise.
// Screen captures: almost no pixels cross this (identical frames).
// Camera footage: sensor noise pushes most pixels above it.
const NOISE_FLOOR = 4;
// A pixel changed by this many grey levels is a real content change, not noise.
const BIG_CHANGE = 24;
// When more than this fraction of pixels shows a big change, the sample is an
// action frame (a click, a scroll) — skip it so actions don't inflate the score.
const BIG_SKIP = 0.05;
// A score at or above this indicates camera footage.
// Measured on synthetic clips: screen≈0, noise+jitter≈0.5–0.9.
// Threshold at 0.05 leaves a comfortable gap between the two populations.
export const CAMERA_THRESHOLD = 0.05;
// Each vidstab pass over a long (up to 15 min) 1080×1920 recording on the laptop.
const PASS_TIMEOUT_MS = 30 * 60_000;

// ---------------------------------------------------------------------------
// cameraScore
// ---------------------------------------------------------------------------

/**
 * Measure the noise floor of a video file.
 *
 * Returns { score, camera } where:
 *   score  – median fraction of pixels with a tiny change (≥ NOISE_FLOOR grey
 *             levels) across quiet samples (big-change frames are skipped)
 *   camera – true when score ≥ CAMERA_THRESHOLD (phone filming a screen)
 *
 * A clean screen capture has score ≈ 0.  Camera footage with sensor noise
 * has score ≥ 0.1.
 */
export async function cameraScore(file, { signal } = {}) {
  const info = await probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const rot = Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  const [vw, vh] = Math.abs(rot) % 180 === 90 ? [v.height, v.width] : [v.width, v.height];
  const w = SAMPLE_W;
  const h = Math.max(2, Math.round((SAMPLE_W * vh) / vw / 2) * 2);
  const raw = path.join(os.tmpdir(), `asm-cam-${process.pid}-${Date.now()}.gray`);
  try {
    await ffmpeg(
      ['-i', file, '-an',
        '-vf', `fps=${SAMPLE_FPS},scale=${w}:${h}:flags=area,format=gray,tblend=all_mode=difference`,
        '-f', 'rawvideo', raw],
      { timeoutMs: 5 * 60_000, signal },
    );
    const data = fs.readFileSync(raw);
    const fracs = [];
    for (let f = 0; f + w * h <= data.length; f += w * h) {
      const frame = data.subarray(f, f + w * h);
      let noisePixels = 0;
      let bigPixels = 0;
      for (let i = 0; i < w * h; i += 1) {
        const val = frame[i];
        if (val >= NOISE_FLOOR) noisePixels += 1;
        if (val >= BIG_CHANGE) bigPixels += 1;
      }
      // Skip action frames so a user clicking or scrolling does not inflate the score.
      if (bigPixels / (w * h) > BIG_SKIP) continue;
      fracs.push(noisePixels / (w * h));
    }
    if (fracs.length === 0) return { score: 0, camera: false };
    // Median is more robust than mean for a clip that mixes static and busy frames.
    const sorted = [...fracs].sort((a, b) => a - b);
    const score = sorted[Math.floor(sorted.length / 2)];
    return { score, camera: score >= CAMERA_THRESHOLD };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

// ---------------------------------------------------------------------------
// stabilizeFile
// ---------------------------------------------------------------------------

/**
 * Two-pass video stabilisation using libvidstab.
 *
 * The .trf analysis file is written as a relative name inside `cwd`
 * (never as an absolute path) so Windows path-escaping inside filter arg
 * strings is not an issue.  It is deleted in the finally block.
 *
 * Returns { out, frames } where frames is the output frame count.
 */
export async function stabilizeFile(src, out, { signal, cwd } = {}) {
  // Unique relative name avoids collisions when several stabilisations run in parallel.
  const trfName = `vidstab-${process.pid}-${Date.now()}.trf`;

  // Preserve the source frame rate so the output plays at the same speed.
  const srcInfo = await probe(src);
  const sv = srcInfo.streams.find((s) => s.codec_type === 'video');
  const fps = sv?.r_frame_rate ?? sv?.avg_frame_rate ?? '30/1';

  try {
    // Pass 1 – analyse shake; result written to trfName (relative to cwd).
    await ffmpeg(
      ['-i', src,
        '-vf', `vidstabdetect=shakiness=6:accuracy=10:result=${trfName}`,
        '-f', 'null', '-'],
      { cwd, timeoutMs: PASS_TIMEOUT_MS, signal },
    );

    // Pass 2 – transform; optzoom=1 zooms to remove black borders.
    await ffmpeg(
      ['-i', src,
        '-vf', [
          `vidstabtransform=smoothing=20:optzoom=1:interpol=bicubic:input=${trfName}`,
          'unsharp=5:5:0.8:3:3:0',
        ].join(','),
        // veryfast: the steadied copy of a long 1080×1920 recording is ready in minutes, crf 16 keeps text crisp;
        // faststart because it is played as the clean copy when nothing needs blurring.
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
        '-pix_fmt', 'yuv420p', '-r', fps, '-an', '-movflags', '+faststart', out],
      { cwd, timeoutMs: PASS_TIMEOUT_MS, signal },
    );

    const outInfo = await probe(out);
    const ov = outInfo.streams.find((s) => s.codec_type === 'video');
    const frames = Number(ov?.nb_frames ?? 0);
    return { out, frames };
  } finally {
    // Always clean up the .trf even if pass 2 fails or is aborted.
    if (cwd) {
      try { fs.rmSync(path.join(cwd, trfName), { force: true }); } catch { /* cleanup only */ }
    }
  }
}
