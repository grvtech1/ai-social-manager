// Generate contact sheets + entrance strips for M10 chapter-dots.
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/179-FX-BATCH-1/chapter-dots/
// Per style (blue, pink, neo):
//   - contact sheet: 3 frames (t=0, t=d*0.5, t=d*0.95) on grey background
//   - entrance strip: 12 frames at 20 fps on grey background
//   - side-by-side: reference (placeholder) above, ours below
// No real video frame was found; grey (#7a7a7a) background used throughout.
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/chapter-dots.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/179-FX-BATCH-1/chapter-dots';
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo')) },
];
const DURATION = 3.0;
const BG_GREY  = '#7a7a7a';

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Contact sheet: 3 frames on grey ──────────────────────────────────────────
function makeSheet(tokens, styleId, params, label) {
  const d      = DURATION;
  const times  = [0.0, d * 0.5, d * 0.95];
  const labels = [`t=0s`, `t=${(d * 0.5).toFixed(1)}s`, `t=${(d * 0.95).toFixed(2)}s`];
  const size   = move.size(params, tokens);

  const GAP    = 20;
  const TOP_H  = 48;
  const BOT_H  = 28;
  const PAD    = 20;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * 3 + GAP * 2 + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map((t) => svgToPng(move.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG_GREY}" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="20"
    fill="#FFFFFF" text-anchor="middle">chapter-dots — ${esc(styleId)} / ${esc(label)}</text>`;

  pngs.forEach((png, i) => {
    const x   = PAD + i * (frameW + GAP);
    const y   = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${BG_GREY}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="#AAAAAA" stroke-width="1" rx="3"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 20}" font-family="Inter" font-weight="500"
      font-size="13" fill="#EEEEEE" text-anchor="middle">${esc(labels[i])}</text>`;
  });
  svg += '</svg>';

  const out  = svgToPng(svg);
  const file = path.join(OUT, `chapter-dots-${styleId}-${label}.png`);
  fs.writeFileSync(file, out);
  console.log(`  ${path.basename(file)}  ${out.length} bytes`);
  return file;
}

// ── Entrance strip: 12 frames @ 20 fps on grey ───────────────────────────────
function makeStrip(tokens, styleId, params, label) {
  const FPS    = 20;
  const FRAMES = 12;
  const d      = 3.0;
  const times  = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size   = move.size(params, tokens);

  const GAP    = 6;
  const TOP_H  = 38;
  const BOT_H  = 22;
  const PAD    = 12;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map((t) => svgToPng(move.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG_GREY}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="15"
    fill="#FFFFFF" text-anchor="middle">chapter-dots entrance — ${esc(styleId)} / ${esc(label)} (12f @ 20fps)</text>`;

  pngs.forEach((png, i) => {
    const x   = PAD + i * (frameW + GAP);
    const y   = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${BG_GREY}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="#AAAAAA" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 15}" font-family="Inter" font-size="11"
      fill="#EEEEEE" text-anchor="middle">f${i}</text>`;
  });
  svg += '</svg>';

  const out  = svgToPng(svg);
  const file = path.join(OUT, `chapter-dots-${styleId}-${label}-entrance.png`);
  fs.writeFileSync(file, out);
  console.log(`  ${path.basename(file)}  ${out.length} bytes`);
  return file;
}

// ── Side-by-side: reference placeholder above, ours below ────────────────────
// Reference strips were "—" (none extracted — original dots were 4-5px invisible).
// We show a labelled placeholder row above our blue normal sheet.
function makeSideBySide(ourSheetFile) {
  const ourPng  = fs.readFileSync(ourSheetFile);
  const ourBuf  = ourPng.toString('base64');

  // Decode our sheet dimensions by running it through Resvg
  const ourImg   = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,${ourBuf}"/></svg>`,
    RESVG_OPTS(),
  );
  // Read width/height from our PNG header (bytes 16-23 in PNG are width + height as big-endian uint32)
  const W = ourPng.readUInt32BE(16);
  const H = ourPng.readUInt32BE(20);

  const GAP     = 12;
  const TOP_H   = 44;
  const refH    = H;  // placeholder same height as our sheet
  const totalH  = TOP_H + refH + GAP + H + 20;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${totalH}">`;
  svg += `<rect width="${W}" height="${totalH}" fill="#444444" rx="10"/>`;
  svg += `<text x="${W / 2}" y="30" font-family="Inter" font-weight="800" font-size="18"
    fill="#FFFFFF" text-anchor="middle">M10 chapter-dots — side-by-side (reference vs ours)</text>`;

  // Reference row: labelled grey placeholder (reference strips were "—" — 4px dots, invisible)
  svg += `<rect x="0" y="${TOP_H}" width="${W}" height="${refH}" fill="#333333" rx="6"/>`;
  svg += `<text x="${W / 2}" y="${TOP_H + refH / 2 - 16}" font-family="Inter" font-weight="700"
    font-size="22" fill="#AAAAAA" text-anchor="middle">REFERENCE STRIP</text>`;
  svg += `<text x="${W / 2}" y="${TOP_H + refH / 2 + 8}" font-family="Inter" font-size="17"
    fill="#888888" text-anchor="middle">— (none extracted: original dots were 4–5 px,</text>`;
  svg += `<text x="${W / 2}" y="${TOP_H + refH / 2 + 28}" font-family="Inter" font-size="17"
    fill="#888888" text-anchor="middle">invisible in motion — quality flaw F14)</text>`;

  // Our sheet
  const ourY = TOP_H + refH + GAP;
  svg += `<image href="data:image/png;base64,${ourBuf}" x="0" y="${ourY}" width="${W}" height="${H}"/>`;
  svg += `<text x="${W / 2}" y="${ourY + H + 16}" font-family="Inter" font-weight="700"
    font-size="14" fill="#CCCCCC" text-anchor="middle">OURS: 16 px dots, 40×16 pill, firework on final dot</text>`;

  svg += '</svg>';

  const out  = svgToPng(svg);
  const file = path.join(OUT, 'chapter-dots-side-by-side.png');
  fs.writeFileSync(file, out);
  console.log(`  ${path.basename(file)}  ${out.length} bytes`);
  return file;
}

// ── Run ───────────────────────────────────────────────────────────────────────
console.log('\nGenerating chapter-dots contact sheets (normal + stress)...');
const PARAMS = [
  { label: 'normal', params: { current: 2, total: 5 } },
  { label: 'stress', params: { current: 5, total: 5 } },  // final dot + firework
];

let firstBlueNormalSheet = null;
for (const { label, params } of PARAMS) {
  for (const { id, tokens } of STYLES) {
    const f = makeSheet(tokens, id, params, label);
    if (id === 'blue' && label === 'normal') firstBlueNormalSheet = f;
  }
}

console.log('\nGenerating chapter-dots entrance strips (12f @ 20fps)...');
for (const { id, tokens } of STYLES) {
  makeStrip(tokens, id, { current: 2, total: 5 }, 'normal');
  makeStrip(tokens, id, { current: 5, total: 5 }, 'stress');
}

console.log('\nGenerating side-by-side...');
const sbsFile = makeSideBySide(firstBlueNormalSheet);

console.log(`\nAll outputs in: ${OUT}`);
console.log(`Side-by-side: ${sbsFile}`);
