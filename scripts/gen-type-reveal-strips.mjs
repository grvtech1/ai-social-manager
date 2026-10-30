// Generate review strips for M08 type-reveal move.
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/181-FX-BATCH-2/type-reveal/
//
// Produces:
//   {blue,pink,neo}-contact-grey.png       3-frame contact sheet on #7a7a7a
//   {blue,pink,neo}-contact-frame.png      3-frame contact sheet on real video frame bg
//   {blue,pink,neo}-entrance-grey.png      12-frame entrance strip on grey
//   {blue,pink,neo}-entrance-frame.png     12-frame entrance strip on real video frame bg
//   {blue,pink,neo}-cursor-blink-grey.png  6-frame blink cycle during typing
//   {blue,pink,neo}-post-blink-grey.png    6-frame first post-type blink cycle
//   {blue,pink,neo}-cursor-fade-grey.png   4-frame cursor fade sequence
//   {blue,pink,neo}-exit-grey.png          6-frame exit animation sequence
//   side-by-side-e16-vs-type-reveal.png    e16 reference vs M08 comparison
//
// Run from worktree:
//   node --disable-warning=ExperimentalWarning scripts/gen-type-reveal-strips.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as typeReveal } from '../src/moves/lib/type-reveal.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

// ── Output folder ─────────────────────────────────────────────────────────────
const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/181-FX-BATCH-2/type-reveal';
fs.mkdirSync(OUT, { recursive: true });

// ── Video frame for real-bg strips ───────────────────────────────────────────
// r6/f0005 is a 180×320 portrait thumbnail of the reference reel.
const FRAME_PATH = 'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/frames/r6/f0005.jpg';
const frameB64 = fs.readFileSync(FRAME_PATH).toString('base64');
// 180×320 → scale by 6× to fill 1080px wide → 1080×1920; use xMidYMid slice in SVG
const FRAME_URI = `data:image/jpeg;base64,${frameB64}`;

// ── Styles ────────────────────────────────────────────────────────────────────
const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

// ── Default params ────────────────────────────────────────────────────────────
const PARAMS = { word1: 'ONE', word2: 'FOLDER' };
const DURATION = 3.0;

// ── FPS + timing (matches type-reveal.js internals) ──────────────────────────
const FPS = 30;
// ONE (3 chars × 3f = 9f) + FOLDER (6 chars × 2f = 12f) = 21f typing
const W1_FRAMES = 3 * 3;    // 9
const W2_FRAMES = 6 * 2;    // 12
const TYPING_F  = W1_FRAMES + W2_FRAMES; // 21
const POST_F    = 6 * 6;    // 36 (6 cycles × 6f)
const FADE_START_F = TYPING_F + POST_F;  // 57
const FADE_END_F   = FADE_START_F + 4;  // 61
const EXIT_START_S = Math.max(DURATION - 0.2, 10 / 30); // ≈ 2.8s
const EXIT_START_F = Math.floor(EXIT_START_S * FPS);     // 84

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();

/** Render type-reveal frame at time t (seconds). */
const renderFrame = (t, tokens) =>
  svgToPng(typeReveal.frame(t, DURATION, PARAMS, tokens));

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Background for video-frame strips ────────────────────────────────────────
// Embed the 180×320 thumbnail, scale to fill 1080×300 using preserveAspectRatio.
const VIDEO_BG = (w, h) =>
  `<image href="${FRAME_URI}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>`;

// ── Save helper ───────────────────────────────────────────────────────────────
function save(filename, png) {
  const p = path.join(OUT, filename);
  fs.writeFileSync(p, png);
  console.log(`  ${filename}  ${png.length} bytes`);
}

// ── Contact sheet (3 times) ───────────────────────────────────────────────────
function makeContactSheet(styleId, tokens, bg, filename) {
  const d = DURATION;
  const times  = [0.0, d * 0.5, d * 0.95];
  const labels = ['t=0s', `t=${(d * 0.5).toFixed(1)}s`, `t=${(d * 0.95).toFixed(2)}s`];
  const { w: fw, h: fh } = typeReveal.size(PARAMS, tokens);

  const GAP = 20, TOP_H = 44, BOT_H = 28, PAD = 20;
  const sheetW = fw * 3 + GAP * 2 + PAD * 2;
  const sheetH = fh + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map((t) => renderFrame(t, tokens));

  const bgRect = bg === 'grey'
    ? `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="14"/>`
    : `<rect width="${sheetW}" height="${sheetH}" fill="#1A1F36" rx="14"/>`;
  const textColor = bg === 'grey' ? '#1A1F36' : '#DDE1EA';
  const borderColor = bg === 'grey' ? '#9BA3B4' : '#3A4060';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += bgRect;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="22" fill="${textColor}" text-anchor="middle">type-reveal — ${esc(styleId)} — ${bg === 'grey' ? 'grey bg' : 'video frame bg'}</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (fw + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');

    // Frame background (video or flat)
    if (bg === 'frame') {
      svg += `<clipPath id="clip${i}"><rect x="${x}" y="${y}" width="${fw}" height="${fh}" rx="3"/></clipPath>`;
      svg += `<g clip-path="url(#clip${i})"><image href="${FRAME_URI}" x="${x}" y="${y}" width="${fw}" height="${fh}" preserveAspectRatio="xMidYMid slice"/></g>`;
    } else {
      svg += `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" fill="#7a7a7a"/>`;
    }
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${fw}" height="${fh}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" fill="none" stroke="${borderColor}" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + fw / 2}" y="${y + fh + 22}" font-family="Inter" font-weight="500" font-size="14" fill="${textColor}" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  save(filename, svgToPng(svg));
}

// ── Entrance strip (12 frames, 0–0.55 s at 20fps) ────────────────────────────
function makeEntranceStrip(styleId, tokens, bg, filename) {
  const NFRAMES = 12;
  const STRIP_FPS = 20;
  const times = Array.from({ length: NFRAMES }, (_, i) => i / STRIP_FPS);
  const { w: fw, h: fh } = typeReveal.size(PARAMS, tokens);

  const GAP = 6, TOP_H = 36, BOT_H = 22, PAD = 12;
  const sheetW = fw * NFRAMES + GAP * (NFRAMES - 1) + PAD * 2;
  const sheetH = fh + TOP_H + BOT_H + PAD * 2;

  const bgColor = bg === 'grey' ? '#7a7a7a' : '#0A0A0A';
  const labelColor = bg === 'grey' ? '#111111' : '#DDDDDD';
  const borderColor = bg === 'grey' ? '#AAAAAA' : '#333333';

  const pngs = times.map((t) => renderFrame(t, tokens));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 24}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">type-reveal entrance — ${esc(styleId)} (12f @ 20fps, ${bg === 'grey' ? 'grey' : 'video frame'} bg)</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (fw + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');

    if (bg === 'frame') {
      svg += `<clipPath id="ec${i}"><rect x="${x}" y="${y}" width="${fw}" height="${fh}"/></clipPath>`;
      svg += `<g clip-path="url(#ec${i})"><image href="${FRAME_URI}" x="${x}" y="${y}" width="${fw}" height="${fh}" preserveAspectRatio="xMidYMid slice"/></g>`;
    } else {
      svg += `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" fill="${bgColor}"/>`;
    }
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${fw}" height="${fh}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + fw / 2}" y="${y + fh + 16}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });

  svg += '</svg>';
  save(filename, svgToPng(svg));
}

// ── Event strip (arbitrary frame indices) ─────────────────────────────────────
function makeEventStrip(styleId, tokens, frameIndices, label, filename) {
  const { w: fw, h: fh } = typeReveal.size(PARAMS, tokens);
  const times = frameIndices.map((f) => f / FPS);
  const pngs  = times.map((t) => renderFrame(t, tokens));

  const GAP = 6, TOP_H = 36, BOT_H = 22, PAD = 12;
  const N = frameIndices.length;
  const sheetW = fw * N + GAP * (N - 1) + PAD * 2;
  const sheetH = fh + TOP_H + BOT_H + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#7a7a7a" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 24}" font-family="Inter" font-weight="700" font-size="17" fill="#111111" text-anchor="middle">type-reveal ${esc(label)} — ${esc(styleId)} (f${frameIndices[0]}–f${frameIndices[N - 1]}, grey bg)</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (fw + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" fill="#7a7a7a"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${fw}" height="${fh}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${fw}" height="${fh}" fill="none" stroke="#AAAAAA" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + fw / 2}" y="${y + fh + 16}" font-family="Inter" font-weight="400" font-size="11" fill="#111111" text-anchor="middle">f${frameIndices[i]}</text>`;
  });

  svg += '</svg>';
  save(filename, svgToPng(svg));
}

// ── Side-by-side: e16 reference vs M08 type-reveal ───────────────────────────
// e16_strip.jpg is 4320×1920 — 4 frames of 1080×1920 side by side.
// We compare at t=0, t=0.5, t=0.95 (3 frames) using the blue style.
function makeSideBySide() {
  const e16Path = 'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/e16_strip.jpg';
  const e16B64  = fs.readFileSync(e16Path).toString('base64');
  const e16URI  = `data:image/jpeg;base64,${e16B64}`;

  // e16_strip is 4320×1920: 4 frames × 1080×1920
  // We want 3 equivalent frames. We'll show: frame 1 (t=0), frame 2 (t≈0.5), frame 3 (t≈0.95) of e16
  // In the strip, frame 1 is at x=0..1080, frame 2 at x=1080..2160, frame 3 at x=2160..3240
  // Each frame cropped from the full strip.

  const SCALE  = 0.25;                          // display at 25% — 1080*0.25 = 270px wide, 1920*0.25 = 480px tall
  const FDISP_W = Math.round(1080 * SCALE);     // 270
  const FDISP_H = Math.round(1920 * SCALE);     // 480
  const N_COLS = 3;

  // Type-reveal renders (1080×300 canvas → scale to FDISP_W × (300*SCALE) = 270×75)
  const TR_DISP_H = Math.round(300 * SCALE);   // 75
  const blueTokens = styleTokens(cardStyle('blue'));
  const times = [0.0, DURATION * 0.5, DURATION * 0.95];
  const trPngs = times.map((t) => renderFrame(t, blueTokens));

  const GAP   = 12;
  const PAD   = 20;
  const ROW_GAP = 28;
  const LABEL_H = 36;
  const ROW1_H  = FDISP_H;   // e16 (portrait frame scaled)
  const ROW2_H  = TR_DISP_H; // type-reveal
  const ROW3_H  = 20;        // bottom labels

  const sheetW = FDISP_W * N_COLS + GAP * (N_COLS - 1) + PAD * 2;
  const sheetH = LABEL_H + ROW1_H + ROW_GAP + LABEL_H + ROW2_H + ROW3_H + PAD * 2;

  const timeLabels = times.map((t) => t === 0 ? 't=0s' : `t=${t.toFixed(2)}s`);
  // e16 frame indices in the 4320-wide strip: each 1080px slice
  const e16SliceX = [0, 1080, 2160];

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#1A1F36" rx="14"/>`;

  // Row headers
  const rowY1 = PAD + LABEL_H;
  const rowY2 = rowY1 + ROW1_H + ROW_GAP + LABEL_H;

  svg += `<text x="${PAD}" y="${PAD + 26}" font-family="Inter" font-weight="700" font-size="18" fill="#FF6B6B">e16 reference (R6 flaw F23: no cursor)</text>`;
  svg += `<text x="${PAD}" y="${rowY1 + ROW1_H + ROW_GAP + 26}" font-family="Inter" font-weight="700" font-size="18" fill="#44CC88">M08 type-reveal (cursor blinks — beats F23)</text>`;

  for (let i = 0; i < N_COLS; i++) {
    const x = PAD + i * (FDISP_W + GAP);

    // e16 frame: clip a 1080×1920 slice from the 4320-wide strip image
    svg += `<clipPath id="sbs${i}"><rect x="${x}" y="${rowY1}" width="${FDISP_W}" height="${FDISP_H}"/></clipPath>`;
    // Position the full strip image such that the desired slice appears at (x, rowY1)
    // Full strip at SCALE: 4320*SCALE × 1920*SCALE = 1080 × 480
    // Slice i starts at x offset: e16SliceX[i] * SCALE from the left
    const imgX = x - Math.round(e16SliceX[i] * SCALE);
    const imgW = Math.round(4320 * SCALE);
    const imgH = Math.round(1920 * SCALE);
    svg += `<g clip-path="url(#sbs${i})"><image href="${e16URI}" x="${imgX}" y="${rowY1}" width="${imgW}" height="${imgH}"/></g>`;
    svg += `<rect x="${x}" y="${rowY1}" width="${FDISP_W}" height="${FDISP_H}" fill="none" stroke="#3A4060" stroke-width="1.5" rx="3"/>`;

    // type-reveal frame
    const trB64 = trPngs[i].toString('base64');
    svg += `<image href="data:image/png;base64,${trB64}" x="${x}" y="${rowY2}" width="${FDISP_W}" height="${TR_DISP_H}"/>`;
    svg += `<rect x="${x}" y="${rowY2}" width="${FDISP_W}" height="${TR_DISP_H}" fill="none" stroke="#3A4060" stroke-width="1.5" rx="3"/>`;

    // Time label at bottom
    svg += `<text x="${x + FDISP_W / 2}" y="${rowY2 + TR_DISP_H + 16}" font-family="Inter" font-weight="500" font-size="13" fill="#9BA3B4" text-anchor="middle">${esc(timeLabels[i])}</text>`;
  }

  svg += '</svg>';
  save('side-by-side-e16-vs-type-reveal.png', svgToPng(svg));
}

// ── Main ──────────────────────────────────────────────────────────────────────
console.log(`\nGenerating type-reveal review strips → ${OUT}\n`);
let count = 0;

for (const { id: styleId, tokens } of STYLES) {
  console.log(`  style: ${styleId}`);

  // Contact sheets
  makeContactSheet(styleId, tokens, 'grey',  `${styleId}-contact-grey.png`);  count++;
  makeContactSheet(styleId, tokens, 'frame', `${styleId}-contact-frame.png`); count++;

  // Entrance strips
  makeEntranceStrip(styleId, tokens, 'grey',  `${styleId}-entrance-grey.png`);  count++;
  makeEntranceStrip(styleId, tokens, 'frame', `${styleId}-entrance-frame.png`); count++;

  // Event strips (grey background only)
  // cursor-blink during typing: show one full 6-frame blink cycle (frames 3-8)
  makeEventStrip(styleId, tokens, [3, 4, 5, 6, 7, 8], 'cursor-blink', `${styleId}-cursor-blink-grey.png`);
  count++;

  // post-type blink: first cycle after typing ends (frames 21-26)
  makeEventStrip(styleId, tokens, [21, 22, 23, 24, 25, 26], 'post-blink', `${styleId}-post-blink-grey.png`);
  count++;

  // cursor fade: frames 57-61 (FADE_START_F to FADE_END_F inclusive + one after)
  makeEventStrip(styleId, tokens, [FADE_START_F, FADE_START_F + 1, FADE_START_F + 2, FADE_START_F + 3, FADE_END_F], 'cursor-fade', `${styleId}-cursor-fade-grey.png`);
  count++;

  // exit animation: frames around EXIT_START_F
  makeEventStrip(styleId, tokens, [EXIT_START_F, EXIT_START_F + 1, EXIT_START_F + 2, EXIT_START_F + 3, EXIT_START_F + 4, EXIT_START_F + 5], 'exit', `${styleId}-exit-grey.png`);
  count++;
}

// Side-by-side comparison
console.log('\n  side-by-side comparison:');
makeSideBySide();
count++;

console.log(`\nDone. ${count} files → ${OUT}`);
