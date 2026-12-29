// Generate review strips for FX BATCH-2 — comment-cta (M02).
// Output: <home>/Documents/AI-PopUp-review/181-FX-BATCH-2/comment-cta/
//
// Strips produced (3 styles each unless noted):
//   01-entrance-{blue,pink,neo}.png  — 12 frames at 20 fps covering the 10f stamp entrance
//   02-secondary-{blue,pink,neo}.png — 8 frames covering secondary-line slide-up
//   03-shimmer-{blue,pink,neo}.png   — 8 frames around the 1.8 s shimmer window
//   04-exit-{blue,pink,neo}.png      — 8 frames covering the 8f stamp-down exit
//   05-side-by-side.png              — hold frame (t=1.5 s) for all 3 styles side by side
//   06-stress-{blue,pink,neo}.png    — stress params (keyword='EKS', ctaLine='GitHub link niche hai')
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-comment-cta-strips-181.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/comment-cta.js';
import { cardStyle }   from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths }   from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/181-FX-BATCH-2/comment-cta/final`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const FPS          = 30;
const CLIP_D           = 5.0;     // long enough to include full shimmer sweep
const ENTRANCE_DUR     = 10 / FPS;   // 0.333 s
const EXIT_DUR         = 8  / FPS;   // 0.267 s
const SECONDARY_DELAY  = 5 / FPS;    // STAGGER.section = 5/30 ≈ 0.167 s (fixed from 0.15)
const SECONDARY_SETTLE = 12 / FPS;
const SHIMMER_START    = 2.0;        // spec: starts at 2.0 s (fixed from 1.8)
const NORMAL_PARAMS = { keyword: 'SKILLS' };
const STRESS_PARAMS = { keyword: 'EKS', ctaLine: 'GitHub link niche hai' };

const BG = '#7a7a7a';

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Layout constants ──────────────────────────────────────────────────────────
const GAP   = 8;
const PAD   = 12;
const LROW  = 32;
const BOT   = 18;
const FTITLE = 18;

function makeStrip(title, rows, bg = BG) {
  const maxFrameH = Math.max(...rows.flatMap((r) => r.frames.map((f) => f.size.h)));
  const maxCols   = Math.max(...rows.map((r) => r.frames.length));
  // Use the widest frame as the uniform slot width so neo cards (860+18=878px) never
  // overflow the composite canvas. Using only the first frame's width (fw=860) left
  // the neo panel's 18px hard-offset shadow and trailing glyph clipped in the SBS sheet.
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

// ── 01 entrance strips ────────────────────────────────────────────────────────
// 12 frames at 20fps → covers 0–0.55 s (stamp entrance is 0.333 s)
console.log('01 entrance strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const frames = Array.from({ length: 12 }, (_, i) => {
    const t = i / 20;
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `f${i} ${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `comment-cta M02 — entrance — ${id}  (10f stamp: scale 1.4→0.92→1.0, rot 6°→0°)`,
    [{ label: 'entrance', frames }],
  );
  save(`01-entrance-${id}.png`, strip);
}

// ── 02 secondary line strips ──────────────────────────────────────────────────
// 8 frames covering ENTRANCE_DUR to ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + 0.1 s
console.log('02 secondary line strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const tStart = ENTRANCE_DUR;
  const tEnd   = ENTRANCE_DUR + SECONDARY_DELAY + SECONDARY_SETTLE + 0.1;
  const frames = Array.from({ length: 8 }, (_, i) => {
    const t = tStart + i * (tEnd - tStart) / 7;
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `comment-cta M02 v2 — secondary CTA line — ${id}  (12f settle, delay 5f/STAGGER.section ≈ 0.167s)`,
    [{ label: 'secondary', frames }],
  );
  save(`02-secondary-${id}.png`, strip);
}

// ── 03 shimmer strips ─────────────────────────────────────────────────────────
// 8 frames from SHIMMER_START over 1.5 s period
console.log('03 shimmer strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const frames = Array.from({ length: 8 }, (_, i) => {
    const t = SHIMMER_START + i * (1.2 / 7);  // period 1.2 s (2.0→3.2 s)
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `comment-cta M02 v2 — shimmer sweep — ${id}  (period 1.2 s, starts 2.0 s; userSpaceOnUse gradient)`,
    [{ label: 'shimmer', frames }],
  );
  save(`03-shimmer-${id}.png`, strip);
}

// ── 04 exit strips ─────────────────────────────────────────────────────────────
// 8 frames: 1 hold frame + 8 exit frames (one per exit frame at 30fps)
// Frame 1 = hold (scale 1.0), frame 2 = exit frame 2 (scale 1.1 peak), frames 3-8 = collapse
console.log('04 exit strips...');
const exitStart = CLIP_D - EXIT_DUR;
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const frames = [
    // 1 hold frame before exit starts
    {
      svg:     move.frame(exitStart - 1 / FPS, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `hold t=${(exitStart - 1/FPS).toFixed(3)}s`,
    },
    // 8 exit frames: f0=exitStart, f1=exitStart+1/30, ... f7=exitStart+7/30
    ...Array.from({ length: 8 }, (_, i) => {
      const t = exitStart + i / FPS;
      return {
        svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
        size:    sz,
        caption: `exit-f${i+1} t=${t.toFixed(3)}s`,
      };
    }),
  ];
  const strip = makeStrip(
    `comment-cta M02 — exit stamp-down — ${id}  (scale 1.0→1.1→0, 8f — f2 peak ≥1.08×f1)`,
    [{ label: 'exit 8f', frames }],
  );
  save(`04-exit-${id}.png`, strip);
}

// ── 05 side-by-side ───────────────────────────────────────────────────────────
// Hold frame (t=1.5 s) for all 3 styles in one row
console.log('05 side-by-side...');
{
  const tHold = 1.5;
  const frames = STYLES.map(({ id, tokens }) => {
    const sz = move.size(NORMAL_PARAMS, tokens);
    return {
      svg:     move.frame(tHold, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: id,
    };
  });
  const strip = makeStrip(
    `comment-cta M02 — side-by-side hold t=1.5 s  (keyword=SKILLS, secondary font 34 px, body 88 px, accent 96 px)`,
    [{ label: 'all styles', frames }],
    '#4A4F65',
  );
  save('05-side-by-side.png', strip);
}

// ── 06 stress strips ─────────────────────────────────────────────────────────
// keyword='EKS', ctaLine='GitHub link niche hai' — 4 key moments per style
console.log('06 stress strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(STRESS_PARAMS, tokens);
  const moments = [
    { t: 0,       caption: 't=0 entrance' },
    { t: ENTRANCE_DUR + 0.05, caption: `t=${(ENTRANCE_DUR+0.05).toFixed(3)}s settled` },
    { t: 1.5,     caption: 't=1.5s hold' },
    { t: CLIP_D - EXIT_DUR + 2 / FPS, caption: 'exit-f2 peak' },
  ].map(({ t, caption }) => ({
    svg:     move.frame(t, CLIP_D, STRESS_PARAMS, tokens),
    size:    sz,
    caption,
  }));
  const strip = makeStrip(
    `comment-cta M02 — stress — ${id}  (keyword=EKS, ctaLine='GitHub link niche hai')`,
    [{ label: 'stress', frames: moments }],
  );
  save(`06-stress-${id}.png`, strip);
}

console.log(`\nDone. Strips written to: ${OUT}`);
