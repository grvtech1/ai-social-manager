// apple-toggles review: one 12-frame strip per spec'd event (switch flip, a row that stays OFF, exit fade),
// per card style, on grey #7a7a7a (30 fps frames). Output folder is the first argument (keep it OUTSIDE the repo).
// Run from the worktree root: node --disable-warning=ExperimentalWarning scripts/gen-at-event-strips.mjs <outDir> [flip,off-stays-off,exit]
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/apple-toggles.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = process.argv[2];
if (!OUT) throw new Error('usage: gen-at-event-strips.mjs <outDir>');
fs.mkdirSync(OUT, { recursive: true });

const FPS = 30;
const FRAMES = 12;
const DUR = 3.0;
const BG = '#7a7a7a';
const SCALE = 0.5; // frames are drawn at half size so the strip stays a sane width
const STYLES = ['blue', 'pink', 'neo'];
const BASE = { rows: ['2FA', 'Auto-update', 'VPN'], ticks: [0.45, 0.79, 1.13] };

// start = first sampled second; each event shows FRAMES consecutive 30 fps frames from there
const EVENTS = [
  { id: 'flip', params: BASE, start: 0.4 },                                  // row 0 flips ON at 0.45 s
  { id: 'off-stays-off', params: { ...BASE, off: [1] }, start: 0.74 },       // row 1 tick at 0.79 s, stays OFF
  { id: 'exit', params: BASE, start: DUR - 0.4 },                            // 0.2 s exit fade at the end
];

const png = (svg) => new Resvg(svg, {
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
}).render().asPng();

const ONLY = process.argv[3] ? process.argv[3].split(',') : null; // optional: only these events

for (const styleId of STYLES) {
  const tokens = styleTokens(cardStyle(styleId));
  for (const ev of EVENTS.filter((e) => !ONLY || ONLY.includes(e.id))) {
    const full = move.size(ev.params, tokens);
    const w = Math.round(full.w * SCALE), h = Math.round(full.h * SCALE);
    const GAP = 8, PAD = 12, TOP = 34, BOT = 20;
    const sheetW = PAD * 2 + FRAMES * w + (FRAMES - 1) * GAP;
    const sheetH = PAD * 2 + TOP + BOT + h;
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`
      + `<rect width="${sheetW}" height="${sheetH}" fill="${BG}"/>`
      + `<text x="${sheetW / 2}" y="${PAD + 20}" font-family="Inter" font-weight="700" font-size="20" fill="#111111" text-anchor="middle">`
      + `apple-toggles ${ev.id} - ${styleId} (12 frames at 30 fps from ${ev.start.toFixed(2)} s)</text>`;
    for (let i = 0; i < FRAMES; i++) {
      const t = ev.start + i / FPS;
      const x = PAD + i * (w + GAP);
      const y = PAD + TOP;
      const b64 = png(move.frame(t, DUR, ev.params, tokens)).toString('base64');
      svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${w}" height="${h}"/>`
        + `<text x="${x + w / 2}" y="${y + h + 14}" font-family="Inter" font-size="12" fill="#111111" text-anchor="middle">${t.toFixed(2)} s</text>`;
    }
    svg += '</svg>';
    const file = path.join(OUT, `apple-toggles-${styleId}-event-${ev.id}.png`);
    fs.writeFileSync(file, png(svg));
    process.stdout.write(`${file}\n`);
  }
}
