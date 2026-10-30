// Generate contact sheets + entrance strips for M04 info-card only.
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/181-FX-BATCH-2/info-card/
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as infoCard } from '../src/moves/lib/info-card.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens, FACE_ZONES } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/181-FX-BATCH-2/info-card';
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo')) },
];
const DURATION = 3.0;

const MOVE_SPECS = [
  {
    move: infoCard,
    normal: { headline: 'ChatGPT', bullets: ['Ek AI chatbot hai', 'OpenAI ne banaya'] },
    stress: {
      headline: 'Kubernetes',
      bullets: [
        'Container orchestration platform hai',
        'Google ne open-source kiya 2014 mein',
        'Production mein pods aur services manage karta hai',
      ],
    },
  },
];

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── 3-frame contact sheet ─────────────────────────────────────────────────────
function makeSheet(m, params, tokens, filename) {
  const d = DURATION;
  const times = [0.0, d * 0.5, d * 0.95];
  const labels = [`t=0s`, `t=${(d * 0.5).toFixed(1)}s`, `t=${(d * 0.95).toFixed(2)}s`];
  const size = m.size(params, tokens);

  const GAP = 20;
  const TOP_H = 44;
  const BOT_H = 26;
  const PAD = 20;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * 3 + GAP * 2 + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="22" fill="#1A1F36" text-anchor="middle">${esc(m.id)} — ${esc(filename.replace(`${m.id}-`, '').replace('.png', ''))}</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="#9BA3B4" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 20}" font-family="Inter" font-weight="500" font-size="14" fill="#5A6070" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, sheet);
  console.log(`  ${filename}  ${sheet.length} bytes  (${frameW}×${frameH} per frame)`);
}

// ── 12-frame entrance strip ───────────────────────────────────────────────────
function makeEntranceStrip(m, params, tokens, filename, bgColor = '#1A1F36') {
  const FPS = 20;
  const FRAMES = 12;
  const d = 3.0;
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = m.size(params, tokens);

  const GAP = 6;
  const TOP_H = 36;
  const BOT_H = 20;
  const PAD = 12;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const labelColor = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';

  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">${esc(m.id)} entrance — ${esc(filename.replace(`${m.id}-`, '').replace('-entrance.png', '').replace('-grey', ''))} (12f @ 20fps)</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, strip);
  console.log(`  ${filename}  ${strip.length} bytes  (${sheetW}×${sheetH})`);
}

// ── side-by-side comparison strip ────────────────────────────────────────────
// reference strips: e07_strip.jpg and e09_strip.jpg from 181 folder parent
// We create our own blue-normal entrance strip matching same 12-frame format,
// then compose: ref label + ref strip image (if available) | info-card strip
function makeSideBySide(m, params, tokens) {
  const FPS = 20;
  const FRAMES = 12;
  const d = 3.0;
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = m.size(params, tokens);
  const GAP = 6;
  const PAD = 12;
  const TOP_H = 36;
  const BOT_H = 20;
  const frameW = size.w;
  const frameH = size.h;
  const stripW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const stripH = frameH + TOP_H + BOT_H + PAD * 2;

  const OUTER_PAD = 24;
  const ROW_GAP = 20;
  const LABEL_H = 40;

  // Build info-card strip (grey background for visibility)
  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));
  const bgColor = '#7a7a7a';
  const labelColor = '#111111';
  const borderColor = '#AAAAAA';

  let infoCardStripSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${stripW}" height="${stripH}">`;
  infoCardStripSvg += `<rect width="${stripW}" height="${stripH}" fill="${bgColor}" rx="12"/>`;
  infoCardStripSvg += `<text x="${stripW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">info-card entrance — blue (12f @ 20fps)</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    infoCardStripSvg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    infoCardStripSvg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    infoCardStripSvg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    infoCardStripSvg += `<text x="${x + frameW / 2}" y="${y + frameH + 14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });
  infoCardStripSvg += '</svg>';
  const infoCardStripPng = svgToPng(infoCardStripSvg);

  // Check for reference strips
  const REF_DIR = 'C:/Users/Gaurav/Documents/AI-PopUp-review/181-FX-BATCH-2';
  const refPaths = ['e07_strip.jpg', 'e09_strip.jpg']
    .map(f => path.join(REF_DIR, f))
    .filter(p => fs.existsSync(p));

  const rows = [];
  for (const refPath of refPaths) {
    const refData = fs.readFileSync(refPath);
    rows.push({ label: path.basename(refPath), data: refData, isRef: true });
  }
  rows.push({ label: 'info-card (M04) — blue normal — grey bg', data: infoCardStripPng, isRef: false });

  const totalH = OUTER_PAD * 2 + rows.length * (LABEL_H + stripH) + (rows.length - 1) * ROW_GAP;
  const totalW = stripW + OUTER_PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${totalW}" height="${totalH}">`;
  svg += `<rect width="${totalW}" height="${totalH}" fill="#18191F" rx="16"/>`;
  svg += `<text x="${totalW / 2}" y="${OUTER_PAD + 28}" font-family="Inter" font-weight="800" font-size="20" fill="#DDE1EA" text-anchor="middle">M04 info-card — entrance comparison</text>`;

  let curY = OUTER_PAD + 44;
  for (const row of rows) {
    // Row label
    svg += `<text x="${OUTER_PAD}" y="${curY + 20}" font-family="Inter" font-weight="600" font-size="14" fill="#9BA3B4">${esc(row.label)}</text>`;
    curY += LABEL_H;

    // Row image
    const ext = row.isRef ? 'jpeg' : 'png';
    const b64 = row.data.toString('base64');
    svg += `<image href="data:image/${ext};base64,${b64}" x="${OUTER_PAD}" y="${curY}" width="${stripW}" height="${stripH}"/>`;
    curY += stripH + ROW_GAP;
  }

  svg += '</svg>';
  const out = svgToPng(svg);
  const outFile = path.join(OUT, 'info-card-vs-reference.png');
  fs.writeFileSync(outFile, out);
  console.log(`  info-card-vs-reference.png  ${out.length} bytes  (${totalW}×${totalH})`);
}

// ── full-canvas placement panel (1080×1920 at 0.25×) ─────────────────────────
// Shows the card composited at CARD_ZONE top (y=160) on a representative canvas,
// with the FACE_ZONE boundary (y=700) annotated.  Confirms card bottom <= 700 px.
function makeFullCanvasPanel(m, params, tokens, styleId) {
  const CANVAS_W = 1080;
  const CANVAS_H = 1920;
  const SCALE    = 0.25;
  const outW     = Math.round(CANVAS_W * SCALE);   // 270
  const outH     = Math.round(CANVAS_H * SCALE);   // 480

  const d    = 3.0;
  const t    = 1.5;   // mid-hold — all content fully visible
  const size = m.size(params, tokens);

  // Centre card horizontally; place at CARD_ZONE top
  const cardX      = Math.round((CANVAS_W - size.w) / 2);
  const cardY      = FACE_ZONES.card.y;   // 160
  const cardBottom = cardY + size.h;

  // Render the card frame
  const frameSvg = m.frame(t, d, params, tokens);
  const framePng = svgToPng(frameSvg);
  const b64      = framePng.toString('base64');

  // Build 1080×1920 SVG with a viewBox so Resvg scales it to outW×outH
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" `
    + `width="${outW}" height="${outH}" `
    + `viewBox="0 0 ${CANVAS_W} ${CANVAS_H}">`;

  // Dark presenter background
  svg += `<rect width="${CANVAS_W}" height="${CANVAS_H}" fill="#181818"/>`;

  // CARD ZONE band (green tint) — y=160 to y=700
  svg += `<rect x="0" y="${FACE_ZONES.card.y}" width="${CANVAS_W}" height="${FACE_ZONES.card.h}" fill="#00FF44" fill-opacity="0.07"/>`;

  // FACE ZONE band (red tint) — y=700 to y=1500
  svg += `<rect x="0" y="${FACE_ZONES.face.y}" width="${CANVAS_W}" height="${FACE_ZONES.face.h}" fill="#FF2222" fill-opacity="0.10"/>`;

  // Horizontal boundary lines
  svg += `<line x1="0" y1="${FACE_ZONES.card.y}" x2="${CANVAS_W}" y2="${FACE_ZONES.card.y}" stroke="#00FF44" stroke-width="3"/>`;
  svg += `<line x1="0" y1="${FACE_ZONES.face.y}" x2="${CANVAS_W}" y2="${FACE_ZONES.face.y}" stroke="#FF4444" stroke-width="4" stroke-dasharray="32,16"/>`;

  // Zone labels
  svg += `<text x="16" y="${FACE_ZONES.card.y - 8}" font-family="sans-serif" font-weight="700" font-size="28" fill="#00FF44">CARD ZONE y=${FACE_ZONES.card.y}</text>`;
  svg += `<text x="16" y="${FACE_ZONES.face.y + 36}" font-family="sans-serif" font-weight="700" font-size="28" fill="#FF6666">FACE ZONE y=${FACE_ZONES.face.y} ← card must not cross</text>`;

  // Composited card
  svg += `<image href="data:image/png;base64,${b64}" x="${cardX}" y="${cardY}" width="${size.w}" height="${size.h}"/>`;

  // Card bottom-edge indicator
  const belowFace = cardBottom > FACE_ZONES.face.y;
  const lineColor = belowFace ? '#FF2222' : '#FFFF00';
  svg += `<line x1="${cardX}" y1="${cardBottom}" x2="${cardX + size.w}" y2="${cardBottom}" stroke="${lineColor}" stroke-width="3" stroke-dasharray="12,8"/>`;
  svg += `<text x="${cardX + size.w + 12}" y="${cardBottom + 6}" font-family="sans-serif" font-weight="700" font-size="26" fill="${lineColor}">bottom=${cardBottom}px${belowFace ? ' ✗ OVER' : ' ✓ OK'}</text>`;

  svg += '</svg>';

  const sheetPng = svgToPng(svg);
  const filename  = `info-card-canvas-${styleId}.png`;
  const outPath   = path.join(OUT, filename);
  fs.writeFileSync(outPath, sheetPng);
  const status    = belowFace ? 'VIOLATION' : `card bottom=${cardBottom}px <= face.y=${FACE_ZONES.face.y} OK`;
  console.log(`  ${filename}  ${sheetPng.length} bytes  (${status})`);
}

// ── run all ───────────────────────────────────────────────────────────────────
console.log('Generating M04 info-card contact sheets (3 styles × normal+stress)...');
let total = 0;
for (const { move: m, normal, stress } of MOVE_SPECS) {
  for (const { id: styleId, tokens } of STYLES) {
    for (const [label, params] of [['normal', normal], ['stress', stress]]) {
      const filename = `${m.id}-${styleId}-${label}.png`;
      try {
        makeSheet(m, params, tokens, filename);
        total += 1;
      } catch (err) {
        console.error(`  ${filename}: FAILED: ${err.message}`);
        console.error(err.stack);
      }
    }
  }
}
console.log(`Done. ${total} contact sheets.\n`);

console.log('Generating entrance strips (12f @ 20fps, 3 styles × 2 backgrounds)...');
let strips = 0;
for (const { move: m, normal } of MOVE_SPECS) {
  for (const { id: styleId, tokens } of STYLES) {
    const filenameNavy = `${m.id}-${styleId}-entrance.png`;
    try {
      makeEntranceStrip(m, normal, tokens, filenameNavy, '#1A1F36');
      strips += 1;
    } catch (err) {
      console.error(`  ${filenameNavy}: FAILED: ${err.message}`);
    }
    const filenameGrey = `${m.id}-${styleId}-entrance-grey.png`;
    try {
      makeEntranceStrip(m, normal, tokens, filenameGrey, '#7a7a7a');
      strips += 1;
    } catch (err) {
      console.error(`  ${filenameGrey}: FAILED: ${err.message}`);
    }
  }
}
console.log(`Done. ${strips} entrance strips.\n`);

console.log('Generating side-by-side comparison...');
const { tokens: blueTokens } = STYLES.find(s => s.id === 'blue');
const { normal: normalParams } = MOVE_SPECS[0];
try {
  makeSideBySide(infoCard, normalParams, blueTokens);
  console.log('Done.\n');
} catch (err) {
  console.error(`  side-by-side: FAILED: ${err.message}`);
  console.error(err.stack);
}

console.log('Generating full-canvas placement panels (FACE_ZONE compliance check)...');
for (const { id: styleId, tokens } of STYLES) {
  try {
    makeFullCanvasPanel(infoCard, normalParams, tokens, styleId);
  } catch (err) {
    console.error(`  canvas-${styleId}: FAILED: ${err.message}`);
    console.error(err.stack);
  }
}
console.log('Done.\n');

console.log(`All output → ${OUT}`);
