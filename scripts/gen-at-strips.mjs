// Targeted generator: apple-toggles contact sheets + entrance strips (grey + navy bg)
// Run from worktree root: node --disable-warning=ExperimentalWarning <this file> <outDir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as appleToggles } from '../src/moves/lib/apple-toggles.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = process.argv[2] ?? path.join(os.tmpdir(), 'at-review');
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const NORMAL = { rows: ['2FA', 'Auto-update'], ticks: [0.45, 0.79] };
const STRESS = {
  rows:  ['Screen Lock', 'Auto-update', 'Location', 'Notifications', 'Bluetooth'],
  ticks: [0.45, 0.79, 1.13, 1.47, 1.81],
  off:   [2, 4],
};

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeSheet(m, params, tokens, filename) {
  const d = 3.0;
  const times  = [0.0, d * 0.5, d * 0.95];
  const labels = [`t=0s`, `t=${(d * 0.5).toFixed(1)}s`, `t=${(d * 0.95).toFixed(2)}s`];
  const size = m.size(params, tokens);
  const GAP = 20, TOP_H = 44, BOT_H = 26, PAD = 20;
  const frameW = size.w, frameH = size.h;
  const sheetW = frameW * 3 + GAP * 2 + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="22" fill="#1A1F36" text-anchor="middle">${esc(m.id)} — ${esc(filename.replace(`${m.id}-`, '').replace('.png', ''))}</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP), y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="#9BA3B4" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 20}" font-family="Inter" font-weight="500" font-size="14" fill="#5A6070" text-anchor="middle">${esc(labels[i])}</text>`;
  });
  svg += '</svg>';
  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, filename), sheet);
  console.log(`  ${filename}  ${sheet.length} bytes`);
}

function makeEntranceStrip(m, params, tokens, filename, bgColor = '#1A1F36') {
  const FPS = 20, FRAMES = 12, d = 3.0;
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = m.size(params, tokens);
  const GAP = 6, TOP_H = 36, BOT_H = 20, PAD = 12;
  const frameW = size.w, frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;
  const labelColor  = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';
  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, tokens)));
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  const stripLabel = filename.replace(`${m.id}-`, '').replace('-entrance.png', '').replace('-entrance-grey.png', '').replace('-grey', '');
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">${esc(m.id)} entrance — ${esc(stripLabel)} (12f @ 20fps)</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP), y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });
  svg += '</svg>';
  const strip = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, filename), strip);
  console.log(`  ${filename}  ${strip.length} bytes  (${sheetW}x${sheetH})`);
}

console.log('apple-toggles contact sheets...');
for (const { id, tokens } of STYLES) {
  makeSheet(appleToggles, NORMAL, tokens, `apple-toggles-${id}-normal.png`);
  makeSheet(appleToggles, STRESS, tokens, `apple-toggles-${id}-stress.png`);
}

console.log('\napple-toggles entrance strips...');
for (const { id, tokens } of STYLES) {
  makeEntranceStrip(appleToggles, NORMAL, tokens, `apple-toggles-${id}-entrance.png`,      '#1A1F36');
  makeEntranceStrip(appleToggles, NORMAL, tokens, `apple-toggles-${id}-entrance-grey.png`, '#7a7a7a');
}
console.log('\nDone.');
