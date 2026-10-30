// Generate contact sheets + 12-frame entrance strips for M05 count-up v2
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/179-FX-BATCH-1/count-up/
//
// Produces for each style (blue, pink, neo):
//   contact sheet × 2 backgrounds (mid-grey #7a7a7a, synthetic warm face-frame)
//   entrance strip × 2 backgrounds
// Plus a side-by-side comparison with reference strips e05/e06/e11.
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-count-up-strips.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as countUp } from '../src/moves/lib/count-up.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/179-FX-BATCH-1/count-up';
const REF_STRIPS = [
  'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/e05_strip.jpg',
  'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/e06_strip.jpg',
  'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/e11_strip.jpg',
];
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

// Normal params: 40,000 count-up (clean 5-digit Indian grouping)
const PARAMS   = { from: 0, to: 40000 };
// Stress params: ₹ symbol, large number
const PARAMS_S = { from: 0, to: 1200000, unit: '₹' };
const CLIP_D   = 3.0;

// v2 timing constants (must match count-up.js)
const COUNT_START_S = 8 / 30;   // 0.267s — count begins
const STRIPE_DUR    = 6 / 30;   // 0.200s — stripe fills
const EXIT_DUR      = 0.2;      // exit window
const BOUNCE_DUR    = 4 / 30;   // 0.133s — bounce settle
const FLASH_DUR     = 6 / 30;   // 0.200s — accent flash

function countEndTime(d) {
  return COUNT_START_S + (d - COUNT_START_S - EXIT_DUR) * 0.3;
}

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Synthetic face-frame background ──────────────────────────────────────────
// Warm studio look scaled to card size.
function makeFaceBg(w, h) {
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

// ── Contact sheet ─────────────────────────────────────────────────────────────
// Four timing moments that expose the v2 upgrade features:
//   t=0            entrance start (scale 0.5, stripe=0)
//   t=stripe_end   stripe fully entered, scale≈1.0
//   countEndT      count lands (bounce peak if within BOUNCE_DUR)
//   countEndT+flash mid-flash (number in accent)
function makeContactSheet(tokens, styleId, bgColor, faceBg, outFilename) {
  const d = CLIP_D;
  const countEndT = countEndTime(d);
  const flashMid = countEndT + FLASH_DUR / 2;

  const moments = [
    { t: 0,            label: 't=0 (entrance, scale=0.5)' },
    { t: STRIPE_DUR,   label: `t=6f (stripe full)` },
    { t: countEndT,    label: `t=${countEndT.toFixed(2)}s (count+bounce)` },
    { t: flashMid,     label: `t=${flashMid.toFixed(2)}s (accent flash)` },
  ];

  // Two rows: normal (40k) + stress (₹12L)
  const rows = [
    { params: PARAMS,   label: '40,000 (normal)' },
    { params: PARAMS_S, label: '₹12,00,000 (stress)' },
  ];

  const sz  = countUp.size(PARAMS,   tokens);
  const szS = countUp.size(PARAMS_S, tokens);
  const maxW = Math.max(sz.w, szS.w);
  const maxH = Math.max(sz.h, szS.h);

  const GAP    = 14;
  const TOP_H  = 54;
  const BOT_H  = 26;
  const PAD    = 16;
  const ROW_GAP = 18;
  const COL    = moments.length;

  const sheetW = maxW * COL + GAP * (COL - 1) + PAD * 2;
  const oneRow = maxH + 30;
  const sheetH = TOP_H + rows.length * oneRow + ROW_GAP * (rows.length - 1) + BOT_H + PAD * 2;

  const titleColor = bgColor === '#7a7a7a' ? '#111' : '#EEE';
  const labelColor = bgColor === '#7a7a7a' ? '#111' : '#DDE1EA';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 32}" font-family="Inter" font-weight="800" font-size="22"`
    + ` fill="${titleColor}" text-anchor="middle">`
    + `${esc(`count-up v2 — ${styleId}`)}</text>`;

  // Column headers
  moments.forEach((m, i) => {
    const cx = PAD + i * (maxW + GAP) + maxW / 2;
    svg += `<text x="${cx}" y="${TOP_H - 6}" font-family="Inter" font-weight="500" font-size="11"`
      + ` fill="${labelColor}" text-anchor="middle">${esc(m.label)}</text>`;
  });

  rows.forEach(({ params: rp, label: rowLabel }, rowIdx) => {
    const rowY = TOP_H + PAD + rowIdx * (oneRow + ROW_GAP);

    // Row label (left-aligned)
    svg += `<text x="${PAD}" y="${rowY + 14}" font-family="Inter" font-weight="700" font-size="14"`
      + ` fill="${labelColor}">${esc(rowLabel)}</text>`;

    moments.forEach(({ t }, colIdx) => {
      const fx = PAD + colIdx * (maxW + GAP);
      const fy = rowY + 20;
      const frameSvg = countUp.frame(t, d, rp, tokens);
      const png = svgToPng(frameSvg);
      const b64 = png.toString('base64');

      if (faceBg) {
        const bgPng = svgToPng(makeFaceBg(maxW, maxH));
        svg += `<image href="data:image/png;base64,${bgPng.toString('base64')}" x="${fx}" y="${fy}" width="${maxW}" height="${maxH}"/>`;
      } else {
        svg += `<rect x="${fx}" y="${fy}" width="${maxW}" height="${maxH}" fill="${bgColor}"/>`;
      }
      svg += `<image href="data:image/png;base64,${b64}" x="${fx}" y="${fy}" width="${maxW}" height="${maxH}"/>`;
      svg += `<rect x="${fx}" y="${fy}" width="${maxW}" height="${maxH}" fill="none" stroke="${labelColor}" stroke-width="1" rx="4" opacity="0.5"/>`;
    });
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outFilename), sheet);
  console.log(`  ${outFilename}  ${(sheet.length / 1024).toFixed(1)} KB  (${sheetW}×${sheetH})`);
}

// ── Entrance strip: 12 frames at 30fps (f0–f11, covers 0–0.367s) ─────────────
function makeEntranceStrip(tokens, styleId, bgColor, faceBg, outFilename) {
  const d      = CLIP_D;
  const FRAMES = 12;
  const FPS    = 30;
  const times  = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const sz     = countUp.size(PARAMS, tokens);

  const GAP    = 4;
  const TOP_H  = 40;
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
  svg += `<text x="${sheetW / 2}" y="${PAD + 26}" font-family="Inter" font-weight="700" font-size="16"`
    + ` fill="${labelColor}" text-anchor="middle">`
    + `${esc(`count-up v2 — ${styleId} entrance (f0–f11 @ 30fps, to=40000)`)}`
    + `</text>`;

  times.forEach((t, i) => {
    const x   = PAD + i * (frameW + GAP);
    const y   = TOP_H + PAD;
    const png = svgToPng(countUp.frame(t, d, PARAMS, tokens));
    const b64 = png.toString('base64');

    if (faceBg) {
      const bgPng = svgToPng(makeFaceBg(frameW, frameH));
      svg += `<image href="data:image/png;base64,${bgPng.toString('base64')}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    } else {
      svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    }
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    // Mark the stripe-fill boundary (f6) and count-start (f8) with a tick
    const isStripeEnd    = i === 6;
    const isCountStart   = i === 8;
    const tickLabel      = isCountStart ? 'count↑' : isStripeEnd ? 'stripe' : `f${i}`;
    const tickColor      = isCountStart ? '#FF9900' : isStripeEnd ? '#44BBFF' : labelColor;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 13}" font-family="Inter" font-size="10"`
      + ` fill="${tickColor}" text-anchor="middle">${esc(tickLabel)}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outFilename), strip);
  console.log(`  ${outFilename}  ${(strip.length / 1024).toFixed(1)} KB  (${sheetW}×${sheetH})`);
}

// ── Side-by-side: reference strips on top, ours below ────────────────────────
function makeSideBySide() {
  const refs = REF_STRIPS.filter((p) => fs.existsSync(p));
  if (refs.length === 0) {
    console.warn('  Side-by-side skipped: none of the reference strips found');
    return null;
  }

  const DISPLAY_W = 1080;
  const PAD       = 14;
  const DIVIDER   = 6;
  const TITLE_H   = 28;
  const REF_H     = 160; // estimated render height for each reference strip

  // Build our 4-moment strip in blue on grey at DISPLAY_W scale
  const blueTokens = STYLES[0].tokens;
  const d          = CLIP_D;
  const countEndT  = countEndTime(d);
  const flashMid   = countEndT + FLASH_DUR / 2;
  const ourTimes   = [0, STRIPE_DUR, countEndT, flashMid];
  const ourLabels  = ['f0 scale=0.5', 'f6 stripe full', 'count land+bounce', 'accent flash'];

  const sz     = countUp.size(PARAMS, blueTokens);
  const frameW = sz.w;
  const frameH = sz.h;
  const GAP    = 12;
  const ourW   = frameW * ourTimes.length + GAP * (ourTimes.length - 1) + PAD * 2;
  const ourH   = frameH + 50;
  const scaleX = DISPLAY_W / ourW;
  const scaledH = Math.round(ourH * scaleX);

  const totalH = PAD * 2
    + refs.length * (TITLE_H + REF_H + DIVIDER)
    + TITLE_H + scaledH + PAD;

  const composedW = DISPLAY_W + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${composedW}" height="${totalH}">`;
  svg += `<rect width="${composedW}" height="${totalH}" fill="#1A1F36"/>`;

  // Reference rows
  const REF_LABELS = [
    'Reference: e05_strip.jpg — R2-06 ₹6,911→₹2,40,000 counting up in blueprint card',
    'Reference: e06_strip.jpg — R2-07 glass "FOLLOWERS 0→10,000" stat card',
    'Reference: e11_strip.jpg — R4-01 animated badge counter 1→10 "months of work"',
  ];
  let curY = PAD;
  refs.forEach((refPath, i) => {
    const refBuf  = fs.readFileSync(refPath);
    const refB64  = refBuf.toString('base64');
    const refMime = 'image/jpeg';
    svg += `<text x="${composedW / 2}" y="${curY + 18}" font-family="Inter" font-weight="600"`
      + ` font-size="13" fill="#9BA3B4" text-anchor="middle">${esc(REF_LABELS[i] ?? `Reference ${i + 1}`)}</text>`;
    curY += TITLE_H;
    svg += `<image href="data:${refMime};base64,${refB64}" x="${PAD}" y="${curY}"`
      + ` width="${DISPLAY_W}" height="${REF_H}" preserveAspectRatio="xMidYMid meet"/>`;
    curY += REF_H;
    svg += `<rect x="${PAD}" y="${curY}" width="${DISPLAY_W}" height="2" fill="#3A4060"/>`;
    curY += DIVIDER;
  });

  // Our implementation strip
  svg += `<text x="${composedW / 2}" y="${curY + 18}" font-family="Inter" font-weight="700"`
    + ` font-size="14" fill="#7DC8FF" text-anchor="middle">`
    + `M05 count-up v2 — blue style (entrance 0.5→pop, stripe 0→full, count+bounce, accent flash)`
    + `</text>`;
  curY += TITLE_H;

  let ourSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ourW}" height="${ourH}">`;
  ourSvg += `<rect width="${ourW}" height="${ourH}" fill="#7a7a7a" rx="8"/>`;
  ourTimes.forEach((t, i) => {
    const fx  = PAD + i * (frameW + GAP);
    const fy  = PAD;
    const png = svgToPng(countUp.frame(t, d, PARAMS, blueTokens));
    ourSvg += `<rect x="${fx}" y="${fy}" width="${frameW}" height="${frameH}" fill="#7a7a7a"/>`;
    ourSvg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${fx}" y="${fy}" width="${frameW}" height="${frameH}"/>`;
    ourSvg += `<rect x="${fx}" y="${fy}" width="${frameW}" height="${frameH}" fill="none" stroke="#aaa" stroke-width="1" rx="3"/>`;
    ourSvg += `<text x="${fx + frameW / 2}" y="${fy + frameH + 14}" font-family="Inter" font-size="11"`
      + ` fill="#111" text-anchor="middle">${esc(ourLabels[i])}</text>`;
  });
  ourSvg += '</svg>';

  const ourPng = svgToPng(ourSvg);
  svg += `<image href="data:image/png;base64,${ourPng.toString('base64')}" x="${PAD}" y="${curY}"`
    + ` width="${DISPLAY_W}" height="${scaledH}" preserveAspectRatio="xMidYMid meet"/>`;

  svg += '</svg>';
  const outName  = 'side-by-side.png';
  const composed = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, outName), composed);
  console.log(`  ${outName}  ${(composed.length / 1024).toFixed(1)} KB`);
  return outName;
}

// ── Main ───────────────────────────────────────────────────────────────────────
console.log(`\nGenerating M05 count-up v2 strips → ${OUT}\n`);

for (const { id: styleId, tokens } of STYLES) {
  console.log(`Style: ${styleId}`);
  makeContactSheet(tokens, styleId, '#7a7a7a', false, `${styleId}-contact-grey.png`);
  makeContactSheet(tokens, styleId, '#1A1F36', true,  `${styleId}-contact-face.png`);
  makeEntranceStrip(tokens, styleId, '#7a7a7a', false, `${styleId}-entrance-grey.png`);
  makeEntranceStrip(tokens, styleId, '#1A1F36', true,  `${styleId}-entrance-face.png`);
}

console.log('\nSide-by-side:');
const sbsFile = makeSideBySide();

console.log('\nDone.');
if (sbsFile) console.log(`  side-by-side: ${path.join(OUT, sbsFile)}`);
