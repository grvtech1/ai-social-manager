// Generate PNG contact sheets: each move at 3 times side by side.
// Run: node --disable-warning=ExperimentalWarning scripts/gen-moves-sheets.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as progressChip } from '../src/moves/lib/progress-chip.js';
import { move as checklist } from '../src/moves/lib/checklist.js';
import { move as stepCard } from '../src/moves/lib/step-card.js';
import { move as countUp } from '../src/moves/lib/count-up.js';
import { move as workflowCard } from '../src/moves/lib/workflow-card.js';
import { cardStyle } from '../src/media/card-style.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/175-weekend-integration/moves-sheet';
fs.mkdirSync(OUT, { recursive: true });

const STYLE_BLUE = cardStyle('blue');
const STYLE_PINK = cardStyle('pink');
const STYLE_NEO  = cardStyle('neo');
const DURATION   = 3.0;

const SPECS = [
  { move: progressChip, params: { current: 2, total: 5, label: 'Step' },                   style: STYLE_BLUE },
  { move: checklist,    params: { items: ['Login mat karo', 'Card details mat dena', 'Har step check karo'] }, style: STYLE_PINK },
  { move: stepCard,     params: { step: 2, total: 5, label: 'Prompt likho' },               style: STYLE_NEO  },
  { move: countUp,      params: { to: 40000 },                                              style: STYLE_BLUE },
  { move: workflowCard, params: { steps: ['Idea', 'Script', 'Publish'] },                   style: STYLE_BLUE },
];

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function makeSheet(spec) {
  const { move: m, params, style } = spec;
  const d = DURATION;
  const times = [0.0, d * 0.5, d * 0.95];
  const labels = [`t=0s`, `t=${(d * 0.5).toFixed(1)}s`, `t=${(d * 0.95).toFixed(2)}s`];
  const size = m.size(params);

  const GAP = 20;
  const TOP_H = 44;
  const BOT_H = 26;
  const PAD = 20;
  const frameW = size.w;
  const frameH = size.h;
  const sheetW = frameW * 3 + GAP * 2 + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  // Render frames to PNG first (sync)
  const pngs = times.map((t) => svgToPng(m.frame(t, d, params, style)));

  // Build composite SVG with embedded PNG data URIs
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="22" fill="#1A1F36" text-anchor="middle">${esc(m.id)}</text>`;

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
  const outPath = path.join(OUT, `${m.id}.png`);
  fs.writeFileSync(outPath, sheet);
  console.log(`  ${m.id}.png  ${sheet.length} bytes  (${frameW}×${frameH} per frame)`);
}

console.log('Generating contact sheets...');
for (const spec of SPECS) {
  try {
    makeSheet(spec);
  } catch (err) {
    console.error(`  ${spec.move.id}: FAILED: ${err.message}`);
  }
}
console.log('Done. Output:', OUT);
