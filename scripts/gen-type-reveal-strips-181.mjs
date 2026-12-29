// Generate review strips for FX BATCH-2 — type-reveal (M08).
// Output: <home>/Documents/AI-PopUp-review/181-FX-BATCH-2/type-reveal/final/
//
// Strips produced (3 styles each unless noted):
//   01-entrance-{blue,pink,neo}.png    12f @ 20fps covering 0–0.55s
//   02-neo-panel-neo.png               neo only — 4 key frames showing 8px outline + shadow
//   03-smear-{blue,pink,neo}.png       arrival frame + frame+1 (smear gone next frame)
//   04-typing-{blue,pink,neo}.png      8 frames mid-typing with cursor blink
//   05-post-blink-{blue,pink,neo}.png  6 frames first post-type blink
//   06-cursor-fade-{blue,pink,neo}.png 5 frames cursor fade sequence
//   07-hold-all.png                    hold frame (t=1.5s) all 3 styles side-by-side
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-type-reveal-strips-181.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/type-reveal.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/181-FX-BATCH-2/type-reveal/final`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const FPS      = 30;
const CLIP_D   = 3.0;
const PARAMS   = { word1: 'ONE', word2: 'FOLDER' };

// M08 timing constants (from type-reveal.js)
// ONE (3 chars × 3f) + FOLDER (6 chars × 2f) = 9 + 12 = 21 frames typing
const TYPING_END_F  = 21;
const POST_BLINK_F  = TYPING_END_F;       // 21 — first post-type blink cycle starts
const FADE_START_F  = TYPING_END_F + 6 * 6;  // 57 — cursor fade starts
const FADE_END_F    = FADE_START_F + 4;       // 61
const ARRIVAL_F     = 0;                      // smear on arrival (f0)

const BG = '#7a7a7a';

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Strip builder ─────────────────────────────────────────────────────────────
const GAP    = 8;
const PAD    = 12;
const LROW   = 32;
const BOT    = 18;
const FTITLE = 18;

function makeStrip(title, rows, bg = BG) {
  const maxFrameH = Math.max(...rows.flatMap((r) => r.frames.map((f) => f.size.h)));
  const maxCols   = Math.max(...rows.map((r) => r.frames.length));
  const fw        = Math.max(...rows.flatMap((r) => r.frames.map((f) => f.size.w)));
  const sheetW    = maxCols * (fw + GAP) - GAP + PAD * 2;
  const rowH      = LROW + maxFrameH + BOT;
  const sheetH    = FTITLE + PAD + rows.length * rowH + PAD;
  const labelFg   = bg === BG ? '#C8CDD8' : '#111111';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bg}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 12}" font-family="Inter" font-weight="700" font-size="11"`;
  svg += ` fill="${labelFg}" text-anchor="middle">${esc(title)}</text>`;

  rows.forEach(({ label, frames }, rIdx) => {
    const rowY = FTITLE + PAD + rIdx * rowH;
    svg += `<text x="${PAD + 4}" y="${rowY + LROW + maxFrameH / 2 + 4}"`;
    svg += ` font-family="Inter" font-weight="600" font-size="9" fill="${labelFg}"`;
    svg += ` text-anchor="middle" transform="rotate(-90,${PAD + 4},${rowY + LROW + maxFrameH / 2 + 4})"`;
    svg += `>${esc(label)}</text>`;

    frames.forEach(({ svg: fSvg, size, caption }, fIdx) => {
      const fx = PAD + 12 + fIdx * (fw + GAP);
      const fy = rowY + LROW;
      svg += `<rect x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" fill="${bg}"/>`;
      const png = svgToPng(fSvg);
      svg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${fx}" y="${fy}" width="${size.w}" height="${size.h}"/>`;
      svg += `<rect x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" fill="none" stroke="#555" stroke-width="1" rx="2" opacity="0.7"/>`;
      svg += `<text x="${fx + size.w / 2}" y="${rowY + LROW - 5}"`;
      svg += ` font-family="Inter" font-size="9" fill="${labelFg}" text-anchor="middle">${esc(caption)}</text>`;
    });
  });

  svg += '</svg>';
  return svg;
}

function save(filename, stripSvg) {
  const png = svgToPng(stripSvg);
  fs.writeFileSync(path.join(OUT, filename), png);
  console.log(`  ${filename}  ${(png.length / 1024).toFixed(1)} KB`);
}

function framesAt(fIndices, tokens, params = PARAMS) {
  const sz = move.size(params, tokens);
  return fIndices.map((f) => {
    const t = f / FPS;
    return {
      svg:     move.frame(t, CLIP_D, params, tokens),
      size:    sz,
      caption: `f${f} t=${t.toFixed(3)}s`,
    };
  });
}

// ── 01 entrance strips ────────────────────────────────────────────────────────
console.log('01 entrance strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(PARAMS, tokens);
  const frames = Array.from({ length: 12 }, (_, i) => {
    const t = i / 20;
    return {
      svg:     move.frame(t, CLIP_D, PARAMS, tokens),
      size:    sz,
      caption: `f${i} ${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `type-reveal M08 v2 — entrance — ${id}  (feGaussianBlur smear at f0, gone at f1)`,
    [{ label: 'entrance', frames }],
  );
  save(`01-entrance-${id}.png`, strip);
}

// ── 02 neo panel strip (neo only) ─────────────────────────────────────────────
// Shows the neo-specific 8px black outline + hard offset shadow
// 4 key times: t=0 (arrival smear + neo outline), t=0.1s (smear gone, outline visible),
//              t=1.0s (mid-hold), t=1.5s (full hold)
console.log('02 neo panel strip...');
{
  const { tokens } = STYLES.find((s) => s.id === 'neo');
  const sz = move.size(PARAMS, tokens);
  const moments = [
    { f: 0,  label: 'f0 t=0.000s arrival+smear' },
    { f: 1,  label: 'f1 t=0.033s smear gone' },
    { f: 15, label: 'f15 t=0.500s mid-type' },
    { f: 45, label: 'f45 t=1.500s hold' },
  ].map(({ f, label }) => ({
    svg:     move.frame(f / FPS, CLIP_D, PARAMS, tokens),
    size:    sz,
    caption: label,
  }));
  const strip = makeStrip(
    `type-reveal M08 v2 — NEO panel — neo  (8px #111111 stroke + hard offset shadow; panelKind=outline-offset)`,
    [{ label: 'neo panel', frames: moments }],
  );
  save(`02-neo-panel-neo.png`, strip);
}

// ── 03 smear strips ───────────────────────────────────────────────────────────
// f0=arrival (smear present), f1=smear gone next frame
console.log('03 smear strips...');
for (const { id, tokens } of STYLES) {
  const strip = makeStrip(
    `type-reveal M08 v2 — smear — ${id}  (feGaussianBlur at f0=arrival, absent f1)`,
    [{ label: 'smear', frames: framesAt([ARRIVAL_F, ARRIVAL_F + 1, ARRIVAL_F + 2], tokens) }],
  );
  save(`03-smear-${id}.png`, strip);
}

// ── 04 typing strips ──────────────────────────────────────────────────────────
// 8 frames mid-typing showing cursor blink (frames 3–10)
console.log('04 typing strips...');
for (const { id, tokens } of STYLES) {
  const strip = makeStrip(
    `type-reveal M08 v2 — typing — ${id}  (cursor blinks every 6f during typing)`,
    [{ label: 'typing', frames: framesAt([3, 4, 5, 6, 7, 8, 9, 10], tokens) }],
  );
  save(`04-typing-${id}.png`, strip);
}

// ── 05 post-type blink strips ─────────────────────────────────────────────────
// First blink cycle after typing ends (frames 21–26)
console.log('05 post-blink strips...');
for (const { id, tokens } of STYLES) {
  const strip = makeStrip(
    `type-reveal M08 v2 — post-blink — ${id}  (first full blink cycle after typing ends f${POST_BLINK_F})`,
    [{ label: 'post-blink', frames: framesAt([POST_BLINK_F, POST_BLINK_F+1, POST_BLINK_F+2, POST_BLINK_F+3, POST_BLINK_F+4, POST_BLINK_F+5], tokens) }],
  );
  save(`05-post-blink-${id}.png`, strip);
}

// ── 06 cursor fade strips ─────────────────────────────────────────────────────
// Fade sequence (frames FADE_START_F to FADE_END_F)
console.log('06 cursor fade strips...');
for (const { id, tokens } of STYLES) {
  const strip = makeStrip(
    `type-reveal M08 v2 — cursor-fade — ${id}  (f${FADE_START_F}–f${FADE_END_F}: opacity 1→0 over 4f)`,
    [{ label: 'cursor-fade', frames: framesAt([FADE_START_F, FADE_START_F+1, FADE_START_F+2, FADE_START_F+3, FADE_END_F], tokens) }],
  );
  save(`06-cursor-fade-${id}.png`, strip);
}

// ── 07 side-by-side hold ──────────────────────────────────────────────────────
console.log('07 side-by-side hold...');
{
  const tHold = 1.5;
  const frames = STYLES.map(({ id, tokens }) => {
    const sz = move.size(PARAMS, tokens);
    return {
      svg:     move.frame(tHold, CLIP_D, PARAMS, tokens),
      size:    sz,
      caption: id,
    };
  });
  const strip = makeStrip(
    `type-reveal M08 v2 — side-by-side hold t=1.5s  (blue: glass, pink: gradient, neo: 8px outline+shadow)`,
    [{ label: 'all styles', frames }],
    '#4A4F65',
  );
  save('07-hold-all.png', strip);
}

console.log(`\nDone. Strips written to: ${OUT}`);
