// SVG move engine: renders a resolved move instance to a PNG sequence at the render FPS.
// Reuses svgToPngAsync from src/media/slides.js (same resvg worker, no new dependency).
//
// Key design:
// - Only frames inside `instance.spans` are re-drawn; outside them the last rendered PNG is
//   written unchanged (hold last frame), so span-limited moves draw very few unique frames.
// - Returns { files: string[], framesDrawn: number } where framesDrawn counts unique renders.
import fs from 'node:fs';
import path from 'node:path';
import { svgToPngAsync } from '../media/slides.js';
import { getMove } from './registry.js';

/** Frames per second the move sequence is encoded at (must match the composeFace FPS = 30). */
export const MOVES_FPS = 30;

/**
 * True when local time `t` falls inside any of the animation spans.
 * @param {number} t seconds since move started
 * @param {Array<[number,number]>} spans array of [start, end] second pairs
 */
function inSpans(t, spans) {
  for (const [a, b] of spans) {
    if (t >= a - 1e-9 && t <= b + 1e-9) return true;
  }
  return false;
}

/**
 * Compute the number of frames renderMoveFrames will write for `instance`.
 * Mirrors the exact loop in renderMoveFrames (span frames + 1 hold) so the count
 * is byte-for-byte consistent — composeFace uses it to set `tpad` duration.
 */
export function countMoveFrames(instance) {
  const mod = getMove(instance.move, instance.version);
  const d = instance.end - instance.start;
  const params = { ...mod.defaults, ...instance.params };
  const spans = instance.spans ?? mod.spans(d, params);
  // Use the same iteration as renderMoveFrames: t = i / MOVES_FPS, check inSpans.
  const frameCount = Math.max(1, Math.ceil(d * MOVES_FPS));
  let spanFrames = 0;
  for (let i = 0; i < frameCount; i++) {
    const t = i / MOVES_FPS;
    if (inSpans(t, spans)) spanFrames++;
  }
  return spanFrames > 0 ? spanFrames + 1 : 1; // at least 1 hold frame
}

/**
 * Render a move instance to a PNG sequence in `dir`.
 * Files are named `mv_<hash>_%04d.png` (0-padded, consecutive frame index).
 *
 * M3: Only frames inside `instance.spans` are rendered; after the last span ends
 * ONE hold frame (a copy of the last rendered PNG) is appended.  composeFace then
 * adds `tpad=stop_mode=clone:stop_duration=X` to hold that final frame for the
 * remaining duration — so a 20 s overlay writes ~12 PNGs instead of 600.
 *
 * @param {{uid, move, version, hash, params, spans, start, end}} instance resolved move instance
 * @param {string} dir render directory to write frames into
 * @param {object} style style tokens (from card-style.js styleDefs) — passed to move.frame
 * @returns {Promise<{ files: string[], framesDrawn: number }>}
 */
export async function renderMoveFrames(instance, dir, style) {
  const mod = getMove(instance.move, instance.version);
  const d = instance.end - instance.start;
  const frameCount = Math.max(1, Math.ceil(d * MOVES_FPS));
  const params = { ...mod.defaults, ...instance.params };
  const spans = instance.spans ?? mod.spans(d, params);

  const files = [];
  let framesDrawn = 0;
  let lastPng = null;
  let outIdx = 0; // consecutive output frame index

  for (let i = 0; i < frameCount; i++) {
    const t = i / MOVES_FPS;
    if (inSpans(t, spans)) {
      const svg = mod.frame(t, d, params, style);
      lastPng = await svgToPngAsync(svg);
      framesDrawn++;
      const name = `mv_${instance.hash}_${String(outIdx).padStart(4, '0')}.png`;
      fs.writeFileSync(path.join(dir, name), lastPng);
      files.push(path.join(dir, name));
      outIdx++;
    }
  }

  // ONE hold frame after the last animation span.
  // composeFace extends playback to overlay.end via tpad=stop_mode=clone.
  if (lastPng !== null) {
    const name = `mv_${instance.hash}_${String(outIdx).padStart(4, '0')}.png`;
    fs.writeFileSync(path.join(dir, name), lastPng);
    files.push(path.join(dir, name));
  }

  return { files, framesDrawn };
}
