// Generate visual strips for M09 dot-grid into 192-FX-BATCH-3/dot-grid/
// Run: node --disable-warning=ExperimentalWarning scripts/gen-dot-grid-strips.mjs
import fs   from 'node:fs';
import path from 'node:path';
import { Resvg }       from '@resvg/resvg-js';
import { move }        from '../src/moves/lib/dot-grid.js';
import { cardStyle }   from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths }   from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/192-FX-BATCH-3/dot-grid`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const PARAMS_NORMAL = { value: 10 };
const PARAMS_STRESS = { value: 235, total: 500, label: 'skills indexed' };
const PARAMS_SMALL  = { value: 4 };
const CLIP_DUR = 3.0;

// Ripple timing constants (must match dot-grid.js).
// For stress (value=235): fillComplete = 2*RING_STAGGER = 8/30 s,
// rippleStart = fillComplete + ENTRANCE_DUR(10/30) = 18/30 = 0.600 s,
// rippleEnd   = rippleStart + RIPPLE_DUR(12/30)   = 30/30 = 1.000 s.
// The contact sheet at [0, 1.5, 2.85] skips the 0.6-1.0 s window entirely,
// so the ripple was never visible in any provided strip (MEDIUM fix).
// We add a dedicated completion frame at t=0.70 s (mid-ripple).
const RIPPLE_SAMPLE_T = 0.70;

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Contact sheet (3 frames for normal/small; 4 frames for stress) ───────────
// Stress gets an extra "completion" frame at RIPPLE_SAMPLE_T (mid-ripple window)
// inserted between t=0 and t=1.5s so the ring-ripple pulse is captured.
// This fixes the MEDIUM issue from review 192: the ripple (t=0.6-1.0s) was
// invisible in the previous 3-panel [0, 1.5, 2.85] contact sheets.
function makeSheet(params, tokens, styleId, suffix) {
  const d = CLIP_DUR;
  const isStress = params.value >= 100;
  const times  = isStress
    ? [0.0, RIPPLE_SAMPLE_T, d * 0.5, d * 0.95]
    : [0.0, d * 0.5, d * 0.95];
  const labels = isStress
    ? ['t=0s', `t=${n2(RIPPLE_SAMPLE_T)}s (ripple)`, `t=${n2(d * 0.5)}s`, `t=${n2(d * 0.95)}s`]
    : ['t=0s', `t=${n2(d * 0.5)}s`, `t=${n2(d * 0.95)}s`];
  const size = move.size(params, tokens);
  const GAP = 20; const TOP_H = 44; const BOT_H = 26; const PAD = 20;
  const sheetW = size.w * times.length + GAP * (times.length - 1) + PAD * 2;
  const sheetH = size.h + TOP_H + BOT_H + PAD * 2;
  const pngs = times.map(t => svgToPng(move.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="14"/>`;
  svg += `<text x="${sheetW/2}" y="${PAD+28}" font-family="Inter" font-weight="800" font-size="22" fill="#1A1F36" text-anchor="middle">dot-grid — ${esc(styleId)} ${esc(suffix)}</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (size.w + GAP);
    const y = TOP_H + PAD;
    svg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${x}" y="${y}" width="${size.w}" height="${size.h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="none" stroke="#9BA3B4" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x+size.w/2}" y="${y+size.h+20}" font-family="Inter" font-weight="500" font-size="14" fill="#5A6070" text-anchor="middle">${esc(labels[i])}</text>`;
  });
  svg += '</svg>';
  const out = path.join(OUT, `dot-grid-${styleId}-${suffix}.png`);
  fs.writeFileSync(out, svgToPng(svg));
  console.log(`  dot-grid-${styleId}-${suffix}.png`);
}

// ── Entrance strip (12 frames for normal; 15 for stress to capture ripple) ───
// Stress runs the strip to t=14/20=0.70s so frames 12-14 show the ring-ripple
// pulse (fires at t=0.60s).  The original 12-frame strip ended at t=0.55s and
// missed both the completion moment (count=235) and the ripple entirely.
function makeEntrance(params, tokens, styleId, suffix, bgColor = '#1A1F36') {
  const FPS = 20;
  const isStress = params.value >= 100;
  const FRAMES = isStress ? 15 : 12;
  const d = 3.0;
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = move.size(params, tokens);
  const GAP = 6; const TOP_H = 36; const BOT_H = 20; const PAD = 12;
  const sheetW = size.w * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = size.h + TOP_H + BOT_H + PAD * 2;
  const labelColor  = bgColor === '#1A1F36' ? '#DDE1EA' : '#111111';
  const borderColor = bgColor === '#1A1F36' ? '#3A4060' : '#AAAAAA';
  const pngs = times.map(t => svgToPng(move.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW/2}" y="${PAD+22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">dot-grid entrance — ${esc(styleId)} (${FRAMES}f @ 20fps)</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (size.w + GAP);
    const y = TOP_H + PAD;
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${x}" y="${y}" width="${size.w}" height="${size.h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x+size.w/2}" y="${y+size.h+14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });
  svg += '</svg>';
  const out = path.join(OUT, `dot-grid-${styleId}-${suffix}-entrance.png`);
  fs.writeFileSync(out, svgToPng(svg));
  console.log(`  dot-grid-${styleId}-${suffix}-entrance.png`);
}

// ── side-by-side: all three styles at hold time ───────────────────────────────
function makeSideBySide() {
  const d = CLIP_DUR; const holdT = d * 0.6;
  const sizes = STYLES.map(({ tokens }) => move.size(PARAMS_STRESS, tokens));
  const pngs  = STYLES.map(({ tokens }) => svgToPng(move.frame(holdT, d, PARAMS_STRESS, tokens)));
  const labels = ['blue', 'pink', 'neo'];
  const maxH = Math.max(...sizes.map(s => s.h));
  const GAP = 30; const TOP_H = 52; const BOT_H = 28; const PAD = 24;
  const sheetW = sizes.reduce((s, sz) => s + sz.w, 0) + GAP * (sizes.length - 1) + PAD * 2;
  const sheetH = maxH + TOP_H + BOT_H + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#1E2235" rx="16"/>`;
  svg += `<text x="${sheetW/2}" y="${PAD+32}" font-family="Inter" font-weight="800" font-size="24" fill="#E8EAF0" text-anchor="middle">M09 dot-grid — blue / pink / neo (value=235, total=500) @ t=${n2(holdT)}s</text>`;
  let x = PAD;
  pngs.forEach((png, i) => {
    const y = TOP_H + PAD + Math.round((maxH - sizes[i].h) / 2);
    svg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${x}" y="${y}" width="${sizes[i].w}" height="${sizes[i].h}"/>`;
    svg += `<text x="${x + sizes[i].w/2}" y="${TOP_H + PAD + maxH + 22}" font-family="Inter" font-weight="600" font-size="16" fill="#B0B6C8" text-anchor="middle">${esc(labels[i])}</text>`;
    x += sizes[i].w + GAP;
  });
  svg += '</svg>';
  const out = path.join(OUT, 'dot-grid-side-by-side.png');
  fs.writeFileSync(out, svgToPng(svg));
  console.log(`  dot-grid-side-by-side.png`);
}

console.log('\nGenerating M09 dot-grid visual strips...');
for (const { id: styleId, tokens } of STYLES) {
  makeSheet(PARAMS_NORMAL, tokens, styleId, 'normal');
  makeSheet(PARAMS_STRESS, tokens, styleId, 'stress');
  makeEntrance(PARAMS_STRESS, tokens, styleId, 'stress');
  makeEntrance(PARAMS_STRESS, tokens, styleId, 'stress', '#E8E8E8');
}
makeSheet(PARAMS_SMALL, STYLES[0].tokens, 'blue', 'small');
makeSideBySide();
console.log('\nDone. Strips written to:', OUT);
