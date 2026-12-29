// Generate review sheets for AI-PopUp-review/179-FX-BATCH-1/count-up/
// Produces (per style × 2 backgrounds):
//   {style}-contact-{face|grey}.png  — 5-column contact sheet: entrance / blur / hold-pulse /
//                                      exit-start / deep-exit (makes blur, pulse, exit all visible)
//   {style}-entrance-{face|grey}.png — 12-frame entrance strip at 20fps
//   {style}-exit-{face|grey}.png     — 12-frame exit strip at 30fps (stripe shrink + card slide-down)
//   side-by-side.png                 — all 3 styles × 3 representative frames at 540×960 scale
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-count-up-sheets-179.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as countUp } from '../src/moves/lib/count-up.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/179-FX-BATCH-1/count-up`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const PARAMS   = { from: 0, to: 40000 };
const CLIP_DUR = 3.0;

// ── render helpers ────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── contact sheet: 5 columns covering entrance → blur → pulse → exit ─────────
// Times chosen so each new feature is clearly visible in at least one column.
//   f0: t=0.0 s — entrance (card at 0.5 scale, stripe = 0, opacity ≈ 0)
//   f1: t=0.6 s — fast-count with digit blur (blur stdDev ≈ 1.8)
//   f2: t=2.0 s — hold pulse peak (stripe opacity = 0.35 — lowest point in pulse)
//   f3: t=2.85s — mid-exit  (stripe ≈ 25% width, card opacity ≈ 0.25)
//   f4: t=2.95s — deep-exit (stripe ≈ 5% width,  card opacity ≈ 0.05)
const CONTACT_TIMES  = [0.0, 0.6, 2.0, 2.85, 2.95];
const CONTACT_LABELS = ['f0 entrance', 'f18 blur', 'f60 pulse-peak', 'f85 exit↓', 'f88 exit↓↓'];

function makeContactSheet(tokens, bgColor, filename) {
  const size = countUp.size(PARAMS, tokens);
  const pngs = CONTACT_TIMES.map((t) => svgToPng(countUp.frame(t, CLIP_DUR, PARAMS, tokens)));

  const N = CONTACT_TIMES.length;
  const GAP = 14;
  const TOP_H = 40;
  const BOT_H = 24;
  const PAD = 14;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * N + GAP * (N - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const labelColor = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 24}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">count-up v2 — contact sheet (blur + pulse + exit)</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 18}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">${esc(CONTACT_LABELS[i])}</text>`;
  });
  svg += '</svg>';

  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, filename), sheet);
  console.log(`  ${filename}  ${sheet.length} bytes`);
}

// ── entrance strip: 12 frames at 20fps (0 → 0.55 s) ─────────────────────────
function makeEntranceStrip(tokens, bgColor, filename) {
  const FPS = 20;
  const FRAMES = 12;
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = countUp.size(PARAMS, tokens);
  const pngs = times.map((t) => svgToPng(countUp.frame(t, CLIP_DUR, PARAMS, tokens)));

  const GAP = 6;
  const TOP_H = 34;
  const BOT_H = 18;
  const PAD = 10;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const labelColor = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 20}" font-family="Inter" font-weight="700" font-size="15" fill="${labelColor}" text-anchor="middle">count-up entrance — 12f @ 20fps (stripe fill + scale 0.5→1.0)</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 13}" font-family="Inter" font-size="10" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });
  svg += '</svg>';

  const strip = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, filename), strip);
  console.log(`  ${filename}  ${strip.length} bytes`);
}

// ── exit strip: 12 frames at 30fps (last 0.4 s of clip) ──────────────────────
// Shows: accent stripe shrinking right-to-left, card sliding down and fading out.
function makeExitStrip(tokens, bgColor, filename) {
  const FPS = 30;
  const FRAMES = 12;
  const exitStart = CLIP_DUR - 0.2;  // EXIT_DUR = 0.2 s
  // Start from just before exit so viewer sees the transition from hold → exit
  const stripStart = exitStart - 1 / FPS;
  const times = Array.from({ length: FRAMES }, (_, i) => stripStart + i / FPS);
  const size = countUp.size(PARAMS, tokens);
  const pngs = times.map((t) => svgToPng(countUp.frame(Math.min(t, CLIP_DUR - 0.01), CLIP_DUR, PARAMS, tokens)));

  const GAP = 6;
  const TOP_H = 34;
  const BOT_H = 18;
  const PAD = 10;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const labelColor = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 20}" font-family="Inter" font-weight="700" font-size="15" fill="${labelColor}" text-anchor="middle">count-up EXIT — 12f @ 30fps (stripe shrink + fade + slide-down)</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    const label = i === 0 ? 'hold' : `f${i - 1}`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 13}" font-family="Inter" font-size="10" fill="${labelColor}" text-anchor="middle">${label}</text>`;
  });
  svg += '</svg>';

  const strip = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, filename), strip);
  console.log(`  ${filename}  ${strip.length} bytes`);
}

// ── side-by-side: 3 styles × 5 time points ───────────────────────────────────
function makeSideBySide() {
  const times  = [0.0, 0.6, 2.0, 2.85, 2.95];
  const labels = ['0s entrance', '0.6s blur', '2.0s pulse', '2.85s exit', '2.95s exit↓'];

  const allTokens = STYLES.map(({ tokens }) => tokens);
  const styleIds  = STYLES.map(({ id }) => id);
  const sizes     = allTokens.map((tok) => countUp.size(PARAMS, tok));

  const maxW = Math.max(...sizes.map((s) => s.w));
  const maxH = Math.max(...sizes.map((s) => s.h));

  const GAP_X = 14;
  const GAP_Y = 12;
  const PAD   = 14;
  const TOP_H = 44;
  const BOT_H = 0;
  const COLS  = times.length;
  const ROWS  = STYLES.length;

  const sheetW = maxW * COLS + GAP_X * (COLS - 1) + PAD * 2;
  const sheetH = (maxH + 24) * ROWS + GAP_Y * (ROWS - 1) + TOP_H + BOT_H + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#1A1F36" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="20" fill="#DDE1EA" text-anchor="middle">count-up v2 — side-by-side (blue / pink / neo)</text>`;

  // Column headers
  times.forEach((t, ci) => {
    const x = PAD + ci * (maxW + GAP_X) + maxW / 2;
    svg += `<text x="${x}" y="${TOP_H + PAD - 6}" font-family="Inter" font-weight="600" font-size="13" fill="#9BA3C4" text-anchor="middle">${esc(labels[ci])}</text>`;
  });

  for (let ri = 0; ri < ROWS; ri++) {
    const { tokens } = STYLES[ri];
    const size = sizes[ri];
    const rowY = TOP_H + PAD + ri * (maxH + 24 + GAP_Y);

    // Row label
    svg += `<text x="${PAD - 2}" y="${rowY + maxH / 2}" font-family="Inter" font-weight="700" font-size="13" fill="#DDE1EA" dominant-baseline="middle" text-anchor="end">${esc(styleIds[ri])}</text>`;

    for (let ci = 0; ci < COLS; ci++) {
      const t = times[ci];
      const frameW = size.w;
      const frameH = size.h;
      const x = PAD + ci * (maxW + GAP_X);
      const y = rowY;

      const png = svgToPng(countUp.frame(t, CLIP_DUR, PARAMS, tokens));
      const b64 = png.toString('base64');
      svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="#1A1F36"/>`;
      svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
      svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="#3A4060" stroke-width="1" rx="2"/>`;
    }
  }

  svg += '</svg>';

  const sheet = svgToPng(svg);
  const filename = 'side-by-side.png';
  fs.writeFileSync(path.join(OUT, filename), sheet);
  console.log(`  ${filename}  ${sheet.length} bytes`);
}

// ── generate all ──────────────────────────────────────────────────────────────
console.log(`\nGenerating 179 count-up review sheets → ${OUT}`);
console.log('Contact sheets (5 cols: entrance | blur | pulse-peak | exit-start | deep-exit)...');

for (const { id: styleId, tokens } of STYLES) {
  makeContactSheet(tokens, '#1A1F36', `${styleId}-contact-face.png`);
  makeContactSheet(tokens, '#7a7a7a', `${styleId}-contact-grey.png`);
}

console.log('\nEntrance strips (12f @ 20fps)...');
for (const { id: styleId, tokens } of STYLES) {
  makeEntranceStrip(tokens, '#1A1F36', `${styleId}-entrance-face.png`);
  makeEntranceStrip(tokens, '#7a7a7a', `${styleId}-entrance-grey.png`);
}

console.log('\nExit strips (12f @ 30fps — stripe shrink + fade + slide-down)...');
for (const { id: styleId, tokens } of STYLES) {
  makeExitStrip(tokens, '#1A1F36', `${styleId}-exit-face.png`);
  makeExitStrip(tokens, '#7a7a7a', `${styleId}-exit-grey.png`);
}

console.log('\nSide-by-side...');
makeSideBySide();

const total = STYLES.length * (2 + 2 + 2) + 1;
console.log(`\nDone. ${total} files in ${OUT}`);
