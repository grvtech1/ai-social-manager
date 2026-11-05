// Generate visual review strips for the tape-label move.
// Output: <os temp dir>/tape-label-review/ by default. Set TAPE_LABEL_REVIEW_DIR to write somewhere else (outside the repo).
// Optional inputs (all environment variables, no machine paths are baked in):
//   TAPE_LABEL_FACE_FRAMES  comma-separated PNG frames, 1080x1920, from real renders (the presenter's face is in them).
//                           The first one is the background of the *-face strips; every one gets a face-check-<n>.png.
//   TAPE_LABEL_REF_STRIP    reference strip PNG for side-by-side.png
//
// Produces per style (blue/pink/neo):
//   <style>-contact-grey.png   — 3-frame contact sheet on mid-grey bg
//   <style>-contact-face.png   — 3-frame contact sheet on real video frame
//   <style>-entrance-grey.png  — 12-frame entrance strip on mid-grey bg
//   <style>-entrance-face.png  — 12-frame entrance strip on real video frame
//
// Event strips (grey bg, verifier evidence):
//   <style>-entrance-grey.png  — frames 0-11 at 30 fps (0-0.37 s): the 6-frame landing, the corner lift, the settle
//   <style>-corner-lift-grey.png — 8 frames around landing (spec: 2-frame corner lift), with measured top rows
//   <style>-sway-hold-grey.png — 12 frames during hold (sway motion visible)
//   <style>-exit-grey.png      — 12 frames of exit fade
//
// Also: side-by-side.png  — closest reference strip above, our blue entrance strip below
//
// Usage:
//   node --disable-warning=ExperimentalWarning scripts/gen-tape-label-strips.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/tape-label.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';
import { pickZone } from '../src/moves/layout.js';

const OUT_DIR = process.env.TAPE_LABEL_REVIEW_DIR ?? path.join(os.tmpdir(), 'tape-label-review');
const FACE_FRAMES = (process.env.TAPE_LABEL_FACE_FRAMES ?? '').split(',').map((f) => f.trim()).filter(Boolean);
const FACE_FRAME = FACE_FRAMES[0] ?? null;
const REF_STRIP  = process.env.TAPE_LABEL_REF_STRIP ?? null;

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const NORMAL_PARAMS = { text: 'AI se ho raha hai' }; // hinglish-ok: on-video label text
const CLIP_DUR = 3.5;
const GREY_BG  = '#7a7a7a';

// ── resvg renderer ────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();

/** Top painted row (alpha > 96) of a rendered frame: of the whole strip and of its left end (first 40 px). */
function paintedRows(svg) {
  const img = new Resvg(svg, RESVG_OPTS()).render();
  const { width: w, height: h, pixels } = img;
  const firstRow = (x0, x1) => {
    for (let y = 0; y < h; y += 1) {
      for (let x = x0; x < x1; x += 1) if (pixels[(y * w + x) * 4 + 3] > 96) return y;
    }
    return null;
  };
  return { top: firstRow(0, w), leftTop: firstRow(0, Math.min(40, w)) };
}

// Load face frame as base64
let faceB64 = null;
if (FACE_FRAME && fs.existsSync(FACE_FRAME)) {
  faceB64 = fs.readFileSync(FACE_FRAME).toString('base64');
}

// ── helpers ───────────────────────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n = (v) => Math.round(v);

/**
 * Build a horizontal contact strip: `frames` SVG frames side by side.
 * bgColor: '#7a7a7a' for grey, 'face' for a 1080×1920 image bg cropped to lower zone.
 * For face bg, each frame is composited over a 1080×220 crop of the face frame.
 */
function makeStrip(params, tokens, times, labels, bgKind, title, filename) {
  const d = CLIP_DUR;
  const size = move.size(params, tokens);
  const isNeo = tokens.panelKind === 'outline-offset';

  const GAP    = 6;
  const TOP_H  = 36;
  const BOT_H  = 20;
  const PAD    = 12;
  const COUNT  = times.length;

  // For face composites we show a 1080×240 crop (lower zone + margin) scaled to match frame width
  const FACE_CROP_Y    = 1480; // px into 1920 — just above the lower zone
  const FACE_CROP_H    = 240;  // px tall crop
  const FACE_CROP_W    = 1080;
  const faceFrameW = size.w;
  const faceFrameH = Math.round(size.w * FACE_CROP_H / FACE_CROP_W);

  const frameW = size.w;
  const frameH = bgKind === 'face' ? faceFrameH : size.h;
  const sheetW = n(frameW * COUNT + GAP * (COUNT - 1) + PAD * 2);
  const sheetH = n(frameH + TOP_H + BOT_H + PAD * 2);

  const bgColor = bgKind === 'face' ? '#1a1f36' : GREY_BG;
  const labelColor = '#eeeeee';
  const borderColor = bgKind === 'face' ? '#3A4060' : '#888888';

  const frames = times.map((t) => move.frame(t, d, params, tokens));
  const pngs   = frames.map((svg) => svgToPng(svg));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="15" fill="${labelColor}" text-anchor="middle">${esc(title)}</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');

    if (bgKind === 'face' && faceB64) {
      // Show a cropped lower-zone slice of the face frame behind the move
      const sx = 0;
      const sy = FACE_CROP_Y;
      const sw = FACE_CROP_W;
      const sh = FACE_CROP_H;
      // We render the face frame as a full-size image clipped to the frame rect.
      // Scale: frameW / FACE_CROP_W, faceFrameH / FACE_CROP_H
      const scaleX = frameW / sw;
      const scaleY = faceFrameH / sh;
      // Apply as: translate(x,y) scale(scaleX, scaleY) translate(-sx, -sy)
      svg += `<g transform="translate(${x},${y}) scale(${scaleX},${scaleY}) translate(${-sx},${-sy})">`;
      svg += `<image href="data:image/png;base64,${faceB64}" x="0" y="0" width="${FACE_CROP_W}" height="1920"/>`;
      svg += `</g>`;
      // Now composite the move frame on top (the move SVG is already sized; center at x=540 of crop)
      // The move is centered in the 1080px face frame; x offset within crop = (540 - size.w/2)
      const moveXInFace  = 540 - size.w / 2;    // px from left edge of face frame
      const moveXInCrop  = (moveXInFace - sx) * scaleX; // scaled to strip frame
      const moveYInFace  = 1560 - size.h / 2;   // spec: center at y=1560
      const moveYInCrop  = (moveYInFace - sy) * scaleY;
      svg += `<image href="data:image/png;base64,${b64}" x="${x + moveXInCrop}" y="${y + moveYInCrop}" width="${size.w * scaleX}" height="${size.h * scaleY}"/>`;
    } else {
      svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${GREY_BG}"/>`;
      svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    }
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 14}" font-family="Inter" font-weight="400" font-size="10" fill="${labelColor}" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  const outPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(outPath, strip);
  console.log(`  ${filename}  ${strip.length} bytes  (${sheetW}x${sheetH})`);
  return outPath;
}

/** Make 3-frame contact sheet */
function makeContactSheet(styleId, tokens, bgKind) {
  const d = CLIP_DUR;
  const times  = [0.0, d * 0.4, d * 0.9];
  const labels = ['t=0 (entrance)', 't=1.4s (hold)', 't=3.15s (exit)'];
  const kind   = bgKind === 'face' ? 'face' : 'grey';
  const title  = `tape-label ${styleId} — contact sheet (${kind})`;
  const fname  = `${styleId}-contact-${kind}.png`;
  return makeStrip(NORMAL_PARAMS, tokens, times, labels, bgKind, title, fname);
}

/** Make 12-frame entrance strip (frames 0-11 at 30 fps: landing, corner lift, settle) */
function makeEntranceStrip(styleId, tokens, bgKind) {
  const FPS = 30;
  const times  = Array.from({ length: 12 }, (_, i) => i / FPS);
  const labels = times.map((t, i) => {
    const r = paintedRows(move.frame(t, CLIP_DUR, NORMAL_PARAMS, tokens));
    return `f${i} top ${r.top ?? '-'}`;
  });
  const kind   = bgKind === 'face' ? 'face' : 'grey';
  const title  = `tape-label ${styleId} — entrance 12f @ 30fps (${kind})`;
  const fname  = `${styleId}-entrance-${kind}.png`;
  return makeStrip(NORMAL_PARAMS, tokens, times, labels, bgKind, title, fname);
}

/** Make corner-lift strip: 8 frames around landing (spec: 2-frame corner lift at ENTRANCE_DUR) */
function makeCornerLiftStrip(styleId, tokens) {
  const ENTRANCE = 6 / 30; // 0.2s
  const FPS = 30;
  // 4 frames before landing, 4 frames after (60 ms window centred on landing)
  const times  = Array.from({ length: 8 }, (_, i) => ENTRANCE - (3 / FPS) + i / FPS); // frames 3..10
  const labels = times.map((t, i) => {
    const r = paintedRows(move.frame(t, CLIP_DUR, NORMAL_PARAMS, tokens));
    return `f${i + 3} left end top ${r.leftTop ?? '-'}`;
  });
  const title  = `tape-label ${styleId} — corner lift: f6 lands, f7 left end rises 6 px, f8 presses down`;
  const fname  = `${styleId}-corner-lift-grey.png`;
  return makeStrip(NORMAL_PARAMS, tokens, times, labels, 'grey', title, fname);
}

/** Make sway-hold strip: 12 frames starting at t=0.5s (hold phase, 15fps for wider window) */
function makeSwayHoldStrip(styleId, tokens) {
  const FPS = 10; // 10fps gives a 1.1s window — sway is slow (0.3Hz period 3.3s)
  const START = 0.5;
  const times  = Array.from({ length: 12 }, (_, i) => START + i / FPS);
  const labels = times.map((t) => `${t.toFixed(2)}s`);
  const title  = `tape-label ${styleId} — sway hold (0.5–1.6s, 10fps)`;
  const fname  = `${styleId}-sway-hold-grey.png`;
  return makeStrip(NORMAL_PARAMS, tokens, times, labels, 'grey', title, fname);
}

/** Make exit strip: 12 frames during the 0.2s exit fade (60fps for smooth fade) */
function makeExitStrip(styleId, tokens) {
  const EXIT_START = CLIP_DUR - 0.2;
  const FPS = 30;
  const COUNT = 12;
  // Start 2 frames before exit begins to show the full → fade
  const times  = Array.from({ length: COUNT }, (_, i) => EXIT_START - (2 / FPS) + i / FPS);
  const labels = times.map((t, i) => `f${i}`);
  const title  = `tape-label ${styleId} — exit fade (last 0.3s)`;
  const fname  = `${styleId}-exit-grey.png`;
  return makeStrip(NORMAL_PARAMS, tokens, times, labels, 'grey', title, fname);
}

// ── Side-by-side: reference strip (top) vs our blue entrance strip (bottom) ──
function makeSideBySide(ourEntrancePath) {
  const refPath = REF_STRIP;
  if (!refPath || !fs.existsSync(refPath)) {
    console.warn('  side-by-side: no reference strip (set TAPE_LABEL_REF_STRIP) — skipping');
    return;
  }

  // Load reference image as base64
  const refB64 = fs.readFileSync(refPath).toString('base64');

  // We'll make an SVG: reference on top, our blue entrance strip below, with a label row.
  // Reference dimensions can be parsed via resvg render; we'll use a fixed crop width.
  const REF_W = 800; // crop/scale reference to this width
  const REF_H = 180; // show top 180px of reference (the tape/sticker beat frames)
  const OUR_W = REF_W;

  // Load our entrance strip PNG
  const ourBuf = fs.readFileSync(ourEntrancePath);
  const ourB64 = ourBuf.toString('base64');

  // Parse our strip dimensions using resvg (just re-render a 1px probe to get metadata)
  // Actually, we know our strip width from gen step — use REF_W for both.
  const GAP = 20;
  const LABEL_H = 30;
  const PAD = 20;
  const sheetW = REF_W + PAD * 2;
  const sheetH = REF_H + GAP + REF_H + LABEL_H * 2 + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#1a1f36" rx="14"/>`;

  // Reference strip (top)
  svg += `<text x="${sheetW / 2}" y="${PAD + 18}" font-family="Inter" font-weight="600" font-size="13" fill="#9ba3b4" text-anchor="middle">Reference: inc-motion-rahux.png (tape/sticker prop — instant appear, frozen)</text>`;
  svg += `<image href="data:image/png;base64,${refB64}" x="${PAD}" y="${PAD + LABEL_H}" width="${REF_W}" height="${REF_H}" preserveAspectRatio="xMidYMid meet"/>`;

  // Our strip (bottom)
  const ourY = PAD + LABEL_H + REF_H + GAP;
  svg += `<text x="${sheetW / 2}" y="${ourY + 18}" font-family="Inter" font-weight="600" font-size="13" fill="#a3c4f3" text-anchor="middle">Ours: tape-label blue — animated entrance + sway + serrated edges (12f @ 30fps)</text>`;
  svg += `<image href="data:image/png;base64,${ourB64}" x="${PAD}" y="${ourY + LABEL_H}" width="${OUR_W}" height="${REF_H}" preserveAspectRatio="xMidYMid meet"/>`;

  svg += '</svg>';
  const sheet = svgToPng(svg);
  const outPath = path.join(OUT_DIR, 'side-by-side.png');
  fs.writeFileSync(outPath, sheet);
  console.log(`  side-by-side.png  ${sheet.length} bytes`);
  return outPath;
}

// ── Face check: the strip at its spec position over a real render frame (1080x1920) ──
function makeFaceCheck(framePath, n) {
  const frameB64 = fs.readFileSync(framePath).toString('base64');
  const tokens = STYLES[0].tokens;
  const size = move.size(NORMAL_PARAMS, tokens);
  const png = svgToPng(move.frame(CLIP_DUR * 0.4, CLIP_DUR, NORMAL_PARAMS, tokens)).toString('base64');
  const spot = pickZone({ moveSize: size, faceRect: null, preferredZone: 'lower' });
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960" viewBox="0 0 1080 1920">`;
  svg += `<image href="data:image/png;base64,${frameB64}" x="0" y="0" width="1080" height="1920"/>`;
  svg += `<image href="data:image/png;base64,${png}" x="${spot.x}" y="${spot.y}" width="${size.w}" height="${size.h}"/>`;
  for (const y of [1500, 1620]) svg += `<line x1="0" y1="${y}" x2="1080" y2="${y}" stroke="#ff00aa" stroke-width="3" stroke-dasharray="14 10"/>`;
  svg += `<text x="20" y="1490" font-family="Inter" font-weight="700" font-size="30" fill="#ff00aa">lower zone y 1500-1620</text></svg>`;
  const out = svgToPng(svg);
  fs.writeFileSync(path.join(OUT_DIR, `face-check-${n}.png`), out);
  console.log(`  face-check-${n}.png  ${out.length} bytes  (${path.basename(framePath)})`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

function main() {
fs.mkdirSync(OUT_DIR, { recursive: true });
console.log(`Generating tape-label review strips → ${OUT_DIR}`);

let blueEntrancePath = null;

for (const { id: styleId, tokens } of STYLES) {
  console.log(`\n  Style: ${styleId}`);

  // Contact sheets
  makeContactSheet(styleId, tokens, 'grey');
  makeContactSheet(styleId, tokens, 'face');

  // Entrance strips
  const p = makeEntranceStrip(styleId, tokens, 'grey');
  makeEntranceStrip(styleId, tokens, 'face');
  if (styleId === 'blue') blueEntrancePath = p;

  // Event strips (grey only — these are for the verifier)
  makeCornerLiftStrip(styleId, tokens);
  makeSwayHoldStrip(styleId, tokens);
  makeExitStrip(styleId, tokens);
}

// Side-by-side
if (blueEntrancePath) {
  console.log('\n  Side-by-side:');
  makeSideBySide(blueEntrancePath);
}

FACE_FRAMES.forEach((f, i) => { if (fs.existsSync(f)) makeFaceCheck(f, i + 1); });

console.log('\nDone.');
}

main();
