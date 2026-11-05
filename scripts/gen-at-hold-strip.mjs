// apple-toggles review: ONE strip that samples the whole hold (1.4 s to 2.8 s, every 0.1 s) for blue, pink and neo,
// on grey #7a7a7a. A thin red frame marks the card's resting size, so the float (card eases to 98.5 % and back) and
// the knob shadow breathe can be seen against a fixed reference. Output folder = first argument (outside the repo).
// Run from the worktree root: node --disable-warning=ExperimentalWarning scripts/gen-at-hold-strip.mjs <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/apple-toggles.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = process.argv[2];
if (!OUT) throw new Error('usage: gen-at-hold-strip.mjs <outDir>');
fs.mkdirSync(OUT, { recursive: true });

const DUR = 3.0;
const PARAMS = { rows: ['2FA', 'Auto-update', 'VPN'], ticks: [0.45, 0.79, 1.13] };
const TIMES = Array.from({ length: 15 }, (_, i) => Math.round((1.4 + i * 0.1) * 100) / 100); // 1.4 .. 2.8 s
const STYLES = ['blue', 'pink', 'neo'];
const Z = 0.5; // cell zoom
const GAP = 8;
const PAD = 12;
const TOP = 34;
const ROW_LABEL = 20;
const BG = '#7a7a7a';

const png = (svg) => new Resvg(svg, {
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
}).render().asPng();

const sizes = STYLES.map((s) => move.size(PARAMS, styleTokens(cardStyle(s))));
const cellW = Math.max(...sizes.map((z) => z.w)) * Z;
const rowH = (z) => z.h * Z + ROW_LABEL;
const sheetW = PAD * 2 + TIMES.length * cellW + (TIMES.length - 1) * GAP;
const sheetH = PAD * 2 + TOP + sizes.reduce((a, z) => a + rowH(z) + GAP, 0);

let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}"><rect width="${sheetW}" height="${sheetH}" fill="${BG}"/>`
  + `<text x="${sheetW / 2}" y="${PAD + 20}" font-family="Inter" font-weight="700" font-size="20" fill="#111111" text-anchor="middle">`
  + 'apple-toggles hold, 1.4 s to 2.8 s every 0.1 s (red frame = resting card size)</text>';
let y = PAD + TOP;
STYLES.forEach((styleId, r) => {
  const tokens = styleTokens(cardStyle(styleId));
  const { w, h } = sizes[r];
  TIMES.forEach((t, c) => {
    const x = PAD + c * (cellW + GAP);
    const b64 = png(move.frame(t, DUR, PARAMS, tokens)).toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${w * Z}" height="${h * Z}"/>`
      + `<rect x="${x}" y="${y}" width="${w * Z}" height="${h * Z}" fill="none" stroke="#ff2b2b" stroke-width="1"/>`
      + `<text x="${x + (w * Z) / 2}" y="${y + h * Z + 14}" font-family="Inter" font-size="12" fill="#111111" text-anchor="middle">${styleId} ${t.toFixed(1)} s</text>`;
  });
  y += rowH(sizes[r]) + GAP;
});
svg += '</svg>';
const file = path.join(OUT, 'apple-toggles-hold-1.4-2.8s.png');
fs.writeFileSync(file, png(svg));
process.stdout.write(`${file}\n`);
