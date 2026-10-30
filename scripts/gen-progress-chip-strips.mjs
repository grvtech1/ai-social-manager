// Generate contact sheets + 12-frame entrance strips for M06 progress-chip
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/179-FX-BATCH-1/progress-chip/
//
// Produces for each style (blue, pink, neo):
//   contact sheet   × 2 backgrounds (mid-grey, synthetic face-frame)
//   entrance strip  × 2 backgrounds
// Plus a side-by-side comparison with the e03 reference strip.
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-progress-chip-strips.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as progressChip } from '../src/moves/lib/progress-chip.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/179-FX-BATCH-1/progress-chip';
const REF_STRIP = 'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/e03_strip.jpg';
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];
const PARAMS  = { current: 2, total: 5, label: 'Step' };
const PARAMS_F = { current: 5, total: 5, label: 'Step' }; // final step (shows gold+particles)
const CLIP_D  = 3.0;

// ── Resvg helpers ──────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Synthetic face-frame background ───────────────────────────────────────────
// A warm-studio 1080×1920 look scaled to a chip-sized tile (280×88 or 298×106).
// Used when no actual render frames are available.
function makeFaceBg(w, h) {
  // Warm gradient: deep amber at centre, dusky green-grey at edges — typical indoor setup
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`
    + `<defs>`
    + `<radialGradient id="facebg" cx="50%" cy="45%" r="60%">`
    + `<stop offset="0%"  stop-color="#5C3D2E"/>`
    + `<stop offset="50%" stop-color="#2E2825"/>`
    + `<stop offset="100%" stop-color="#1A1612"/>`
    + `</radialGradient>`
    + `</defs>`
    + `<rect width="${w}" height="${h}" fill="url(#facebg)"/>`
    + `</svg>`;
}

// ── Contact sheet: 6 timepoints (3 entrance + 3 exit) ────────────────────────
// Entrance column: t=0, t=10f, t=1.5s (hold)
// Exit columns:    t=exit_start, t=exit_mid, t=exit_end
// Each contact sheet shows two rows: normal step (2/5) and final step (5/5).
const EXIT_DUR_S = 8 / 30;  // 0.267 s
function makeContactSheet(tokens, styleId, bgColor, faceBg, outFilename) {
  const d = CLIP_D;
  const exitStart = d - EXIT_DUR_S;
  const exitMid   = d - EXIT_DUR_S / 2;
  const exitEnd   = d - 1 / 30;  // one frame before clip end

  // 6 timepoints: 3 entrance/hold + 3 exit
  const times  = [0, 10 / 30, CLIP_D * 0.5, exitStart, exitMid, exitEnd];
  const labels = [
    't=0 (entrance start)',
    't=10f (entrance end)',
    't=1.5s (hold)',
    `t=exit_start (${exitStart.toFixed(2)}s)`,
    `t=exit_mid (${exitMid.toFixed(2)}s)`,
    `t=exit_end (${exitEnd.toFixed(2)}s)`,
  ];

  const sz     = progressChip.size(PARAMS, tokens);
  const szF    = progressChip.size(PARAMS_F, tokens);
  const maxW   = Math.max(sz.w, szF.w);
  const maxH   = Math.max(sz.h, szF.h);

  const COLS  = times.length;  // 6
  const GAP   = 10;
  const TOP_H = 48;
  const BOT_H = 28;
  const PAD   = 12;
  const ROWS  = 2;  // row 0 = normal (2/5), row 1 = final step (5/5)
  const ROW_LABELS = ['Step 2/5 (normal)', 'Step 5/5 (final — gold+burst)'];

  // divider between entrance and exit columns
  const DIVIDER_X = PAD + 3 * (maxW + GAP) - GAP / 2;

  const sheetW = maxW * COLS + GAP * (COLS - 1) + PAD * 2;
  const sheetH = (maxH + TOP_H + BOT_H) * ROWS + PAD * 2 + 20;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 30}" font-family="Inter" font-weight="800" font-size="20"`
    + ` fill="${bgColor === '#7a7a7a' ? '#111' : '#EEE'}" text-anchor="middle">`
    + `${esc(`progress-chip — ${styleId} (entrance + EXIT)`)}`
    + `</text>`;

  // Column section labels
  const labelColor = bgColor === '#7a7a7a' ? '#111' : '#DDE';
  const entranceLabelX = PAD + (3 * maxW + 2 * GAP) / 2;
  const exitLabelX     = PAD + 3 * (maxW + GAP) + (3 * maxW + 2 * GAP) / 2;
  svg += `<text x="${entranceLabelX}" y="${PAD + 42}" font-family="Inter" font-weight="600" font-size="12" fill="${bgColor === '#7a7a7a' ? '#333' : '#AAB'}" text-anchor="middle">← ENTRANCE / HOLD →</text>`;
  svg += `<text x="${exitLabelX}"     y="${PAD + 42}" font-family="Inter" font-weight="600" font-size="12" fill="${bgColor === '#7a7a7a' ? '#333' : '#F99'}" text-anchor="middle">← EXIT (scale 0.8→0, left −60px) →</text>`;

  for (let row = 0; row < ROWS; row++) {
    const rowParams = row === 0 ? PARAMS : PARAMS_F;
    const rowY = PAD + 44 + row * (maxH + TOP_H + BOT_H + 12);

    svg += `<text x="${PAD}" y="${rowY + 16}" font-family="Inter" font-weight="700" font-size="14" fill="${labelColor}">`
      + `${esc(ROW_LABELS[row])}</text>`;

    // Vertical divider between entrance and exit sections
    svg += `<line x1="${DIVIDER_X}" y1="${rowY + 18}" x2="${DIVIDER_X}" y2="${rowY + maxH + BOT_H + 22}" stroke="${bgColor === '#7a7a7a' ? '#555' : '#556'}" stroke-width="1.5" stroke-dasharray="4,3"/>`;

    times.forEach((t, i) => {
      const frameX = PAD + i * (maxW + GAP);
      const frameY = rowY + 22;
      const frameSvg = progressChip.frame(t, d, rowParams, tokens);
      const png = svgToPng(frameSvg);
      const b64 = png.toString('base64');

      // Background tile (face or solid)
      if (faceBg) {
        const bgSvg = makeFaceBg(maxW, maxH);
        const bgPng = svgToPng(bgSvg);
        svg += `<image href="data:image/png;base64,${bgPng.toString('base64')}" x="${frameX}" y="${frameY}" width="${maxW}" height="${maxH}"/>`;
      } else {
        svg += `<rect x="${frameX}" y="${frameY}" width="${maxW}" height="${maxH}" fill="${bgColor}"/>`;
      }
      svg += `<image href="data:image/png;base64,${b64}" x="${frameX}" y="${frameY}" width="${maxW}" height="${maxH}"/>`;
      // Highlight exit columns with a coloured border
      const borderCol = i >= 3 ? (bgColor === '#7a7a7a' ? '#CC3300' : '#FF6644') : labelColor;
      svg += `<rect x="${frameX}" y="${frameY}" width="${maxW}" height="${maxH}" fill="none" stroke="${borderCol}" stroke-width="${i >= 3 ? 2 : 1}" rx="4"/>`;
      svg += `<text x="${frameX + maxW / 2}" y="${frameY + maxH + 18}" font-family="Inter" font-weight="400" font-size="11" fill="${i >= 3 ? borderCol : labelColor}" text-anchor="middle">${esc(labels[i])}</text>`;
    });
  }
  svg += '</svg>';

  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outFilename), sheet);
  console.log(`  ${outFilename}  ${(sheet.length / 1024).toFixed(1)} KB`);
}

// ── Entrance strip: 12 frames (0–11f at 30fps) ───────────────────────────────
function makeEntranceStrip(tokens, styleId, bgColor, faceBg, outFilename) {
  const d      = CLIP_D;
  const FRAMES = 12;
  const FPS    = 30;
  const times  = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const sz     = progressChip.size(PARAMS, tokens);

  const GAP    = 4;
  const TOP_H  = 36;
  const BOT_H  = 18;
  const PAD    = 10;
  const frameW = sz.w;
  const frameH = sz.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const labelColor  = bgColor === '#7a7a7a' ? '#111111' : '#DDE1EA';
  const borderColor = bgColor === '#7a7a7a' ? '#888888' : '#3A4060';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="15"`
    + ` fill="${labelColor}" text-anchor="middle">`
    + `${esc(`progress-chip — ${styleId} entrance (f0–f11 @ 30fps)`)}`
    + `</text>`;

  times.forEach((t, i) => {
    const x   = PAD + i * (frameW + GAP);
    const y   = TOP_H + PAD;
    const png = svgToPng(progressChip.frame(t, d, PARAMS, tokens));
    const b64 = png.toString('base64');

    if (faceBg) {
      const bgSvg = makeFaceBg(frameW, frameH);
      const bgPng = svgToPng(bgSvg);
      svg += `<image href="data:image/png;base64,${bgPng.toString('base64')}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    } else {
      svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    }
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 12}" font-family="Inter" font-size="10" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outFilename), strip);
  console.log(`  ${outFilename}  ${(strip.length / 1024).toFixed(1)} KB  (${sheetW}×${sheetH})`);
}

// ── Slot-machine transition strip: f0–f11 during Step 2→3 change ─────────────
// Shows 12 frames of the number scroll so the slot-machine mechanic can be
// inspected frame by frame.  The chip is rendered with current=3 (new step)
// so t=0…5 shows the old number sliding out and new number sliding in.
function makeSlotMachineStrip(tokens, styleId, bgColor, faceBg, outFilename) {
  const d      = CLIP_D;
  const FRAMES = 12;
  const FPS    = 30;
  const times  = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  // Use current=3 so the slot-machine scroll shows 2→3 transition at t<SLOT_DUR
  const slotParams = { current: 3, total: 5, label: 'Step' };
  const sz         = progressChip.size(slotParams, tokens);

  const GAP    = 4;
  const TOP_H  = 48;
  const BOT_H  = 20;
  const PAD    = 10;
  const frameW = sz.w;
  const frameH = sz.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const labelColor  = bgColor === '#7a7a7a' ? '#111111' : '#DDE1EA';
  const borderColor = bgColor === '#7a7a7a' ? '#888888' : '#3A4060';
  // highlight slot-machine frames (f0–f5, SLOT_DUR=6f)
  const slotBorderActive = bgColor === '#7a7a7a' ? '#0055CC' : '#66AAFF';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 18}" font-family="Inter" font-weight="700" font-size="14"`
    + ` fill="${labelColor}" text-anchor="middle">`
    + `${esc(`progress-chip — ${styleId} SLOT-MACHINE TRANSITION (Step 2→3, f0–f11 @ 30fps)`)}`
    + `</text>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 34}" font-family="Inter" font-weight="400" font-size="11"`
    + ` fill="${slotBorderActive}" text-anchor="middle">`
    + `f0–f5: slot-machine window (old number exits up, new slides in from below)  |  f6–f11: settled`
    + `</text>`;

  times.forEach((t, i) => {
    const x   = PAD + i * (frameW + GAP);
    const y   = TOP_H + PAD;
    const png = svgToPng(progressChip.frame(t, d, slotParams, tokens));
    const b64 = png.toString('base64');
    const inSlot    = i < 6;  // f0–f5 are within SLOT_DUR (6f)
    const frameBorder = inSlot ? slotBorderActive : borderColor;
    const borderW     = inSlot ? 2 : 1;

    if (faceBg) {
      const bgSvg = makeFaceBg(frameW, frameH);
      const bgPng = svgToPng(bgSvg);
      svg += `<image href="data:image/png;base64,${bgPng.toString('base64')}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    } else {
      svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    }
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${frameBorder}" stroke-width="${borderW}" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 13}" font-family="Inter" font-size="10" fill="${inSlot ? slotBorderActive : labelColor}" text-anchor="middle">f${i}${inSlot ? ' ✦' : ''}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outFilename), strip);
  console.log(`  ${outFilename}  ${(strip.length / 1024).toFixed(1)} KB  (${sheetW}×${sheetH})`);
}

// ── Side-by-side: reference e03_strip.jpg on top, ours below ─────────────────
function makeSideBySide() {
  if (!fs.existsSync(REF_STRIP)) {
    console.warn('  Side-by-side skipped: e03_strip.jpg not found');
    return null;
  }
  const refBuf = fs.readFileSync(REF_STRIP);
  const refB64 = refBuf.toString('base64');
  const refExt = path.extname(REF_STRIP).slice(1).toLowerCase();
  const refMime = refExt === 'jpg' ? 'image/jpeg' : 'image/png';

  // Get approximate dimensions of reference strip by reading it as resvg can't measure JPEG.
  // e03_strip is a catalogue contact sheet — estimate width from filename pattern.
  // Use a fixed display width of 1120px (scale to fit) for both rows.
  const DISPLAY_W = 1120;
  const REF_H     = 200;   // estimate for the reference strip height in the composed image
  const OUR_H     = 200;   // our strip height (will be scaled)

  // Build a new 3-timepoint strip for blue (mid-grey background) at display scale
  const blueTokens = STYLES[0].tokens;
  const sz = progressChip.size(PARAMS, blueTokens);
  const times  = [0, 10 / 30, 0.6];
  const frameW = sz.w;
  const frameH = sz.h;
  const GAP    = 12;
  const PAD    = 12;
  const ourW   = frameW * 3 + GAP * 2 + PAD * 2;
  const ourH   = frameH + 60;

  const scaleX = DISPLAY_W / ourW;
  const scaledH = Math.round(ourH * scaleX);

  const TITLE_H = 32;
  const DIVIDER  = 8;
  // composedH: ref row + entrance row + exit row (each with title + scaled strip)
  const composedH = REF_H + TITLE_H + (TITLE_H + scaledH + DIVIDER + PAD) * 2 + PAD * 4;
  const composedW = DISPLAY_W + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${composedW}" height="${composedH}">`;
  svg += `<rect width="${composedW}" height="${composedH}" fill="#1A1F36"/>`;

  // Row 0: reference label + strip
  svg += `<text x="${composedW / 2}" y="${PAD + 20}" font-family="Inter" font-weight="700" font-size="16" fill="#9BA3B4" text-anchor="middle">Reference: e03_strip.jpg (R1-09 "Step counter 4/5→5/5")</text>`;
  svg += `<image href="data:${refMime};base64,${refB64}" x="${PAD}" y="${PAD + TITLE_H}" width="${DISPLAY_W}" height="${REF_H}" preserveAspectRatio="xMidYMid meet"/>`;

  // Divider
  const divY = PAD + TITLE_H + REF_H + 4;
  svg += `<rect x="${PAD}" y="${divY}" width="${DISPLAY_W}" height="2" fill="#3A4060"/>`;

  // Row 1: ours label + strip (blue, grey background, entrance+hold)
  const ourRowY = divY + DIVIDER + PAD;
  svg += `<text x="${composedW / 2}" y="${ourRowY + 18}" font-family="Inter" font-weight="700" font-size="16" fill="#7DC8FF" text-anchor="middle">M06 progress-chip upgrade — blue style (entrance→hold→gold-flash+burst)</text>`;

  // Build our entrance/hold strip SVG inline (3 frames: f0, f10, hold)
  let ourSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ourW}" height="${ourH}">`;
  ourSvg += `<rect width="${ourW}" height="${ourH}" fill="#7a7a7a" rx="8"/>`;
  times.forEach((t, i) => {
    const fx  = PAD + i * (frameW + GAP);
    const fy  = PAD;
    const png = svgToPng(progressChip.frame(t, CLIP_D, PARAMS, blueTokens));
    ourSvg += `<rect x="${fx}" y="${fy}" width="${frameW}" height="${frameH}" fill="#7a7a7a"/>`;
    ourSvg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${fx}" y="${fy}" width="${frameW}" height="${frameH}"/>`;
    ourSvg += `<rect x="${fx}" y="${fy}" width="${frameW}" height="${frameH}" fill="none" stroke="#aaa" stroke-width="1" rx="3"/>`;
    const lbl = t === 0 ? 'f0 (start)' : t < 0.4 ? `f10 (entrance)` : 't=0.6 (flash)';
    ourSvg += `<text x="${fx + frameW / 2}" y="${fy + frameH + 14}" font-family="Inter" font-size="11" fill="#111" text-anchor="middle">${esc(lbl)}</text>`;
  });
  ourSvg += '</svg>';

  const ourPng  = svgToPng(ourSvg);
  const stripY  = ourRowY + TITLE_H;
  svg += `<image href="data:image/png;base64,${ourPng.toString('base64')}" x="${PAD}" y="${stripY}" width="${DISPLAY_W}" height="${scaledH}" preserveAspectRatio="xMidYMid meet"/>`;

  // Row 2: exit strip — 3 exit keyframes (blue, dark background)
  const exitRowY = stripY + scaledH + DIVIDER + PAD;
  svg += `<text x="${composedW / 2}" y="${exitRowY + 18}" font-family="Inter" font-weight="700" font-size="16" fill="#FF9966" text-anchor="middle">EXIT — scale 0.8→0 + translateX −60px over 8f easeIn (blue style)</text>`;

  const exitStart2 = CLIP_D - EXIT_DUR_S;
  const exitTimes  = [exitStart2, CLIP_D - EXIT_DUR_S / 2, CLIP_D - 1 / 30];
  const exitLabels = ['exit_start', 'exit_mid', 'exit_end'];
  let exitSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ourW}" height="${ourH}">`;
  exitSvg += `<rect width="${ourW}" height="${ourH}" fill="#1A1F36" rx="8"/>`;
  exitTimes.forEach((t, i) => {
    const fx   = PAD + i * (frameW + GAP);
    const fy   = PAD;
    const png  = svgToPng(progressChip.frame(t, CLIP_D, PARAMS, blueTokens));
    exitSvg += `<rect x="${fx}" y="${fy}" width="${frameW}" height="${frameH}" fill="#1A1F36"/>`;
    exitSvg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${fx}" y="${fy}" width="${frameW}" height="${frameH}"/>`;
    exitSvg += `<rect x="${fx}" y="${fy}" width="${frameW}" height="${frameH}" fill="none" stroke="#FF6644" stroke-width="2" rx="3"/>`;
    exitSvg += `<text x="${fx + frameW / 2}" y="${fy + frameH + 14}" font-family="Inter" font-size="11" fill="#FF9966" text-anchor="middle">${esc(exitLabels[i])} (${t.toFixed(2)}s)</text>`;
  });
  exitSvg += '</svg>';

  const exitPng  = svgToPng(exitSvg);
  const exitY    = exitRowY + TITLE_H;
  svg += `<image href="data:image/png;base64,${exitPng.toString('base64')}" x="${PAD}" y="${exitY}" width="${DISPLAY_W}" height="${scaledH}" preserveAspectRatio="xMidYMid meet"/>`;

  svg += '</svg>';

  // Recompute the full composed SVG height now that we have 3 rows
  // (We built it incrementally, so just close it)
  const outName = 'side-by-side.png';
  const composed = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outName), composed);
  console.log(`  ${outName}  ${(composed.length / 1024).toFixed(1)} KB`);
  return outName;
}

// ── Main ───────────────────────────────────────────────────────────────────────
console.log(`\nGenerating M06 progress-chip strips → ${OUT}\n`);

for (const { id: styleId, tokens } of STYLES) {
  console.log(`Style: ${styleId}`);

  // Contact sheets (now 6 columns: entrance/hold + exit)
  makeContactSheet(tokens, styleId, '#7a7a7a', false, `${styleId}-contact-grey.png`);
  makeContactSheet(tokens, styleId, '#1A1F36', true,  `${styleId}-contact-face.png`);

  // Entrance strips
  makeEntranceStrip(tokens, styleId, '#7a7a7a', false, `${styleId}-entrance-grey.png`);
  makeEntranceStrip(tokens, styleId, '#1A1F36', true,  `${styleId}-entrance-face.png`);

  // Slot-machine transition strips (Step 2→3 scroll, f0–f11)
  makeSlotMachineStrip(tokens, styleId, '#7a7a7a', false, `${styleId}-slot-grey.png`);
  makeSlotMachineStrip(tokens, styleId, '#1A1F36', true,  `${styleId}-slot-face.png`);
}

// Side-by-side (reference + entrance/hold + exit)
console.log('\nSide-by-side:');
const sbsFile = makeSideBySide();

console.log('\nDone.');
if (sbsFile) console.log(`Side-by-side: ${path.join(OUT, sbsFile)}`);
