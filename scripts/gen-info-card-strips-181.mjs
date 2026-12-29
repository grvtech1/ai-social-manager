// Generate review strips for FX BATCH-2 — info-card (M04).
// Output: <home>/Documents/AI-PopUp-review/181-FX-BATCH-2/info-card/final/
//
// Strips produced (3 styles each unless noted):
//   01-entrance-{blue,pink,neo}.png     12f @ 20fps covering 0–0.55s card entrance
//   02-header-{blue,pink,neo}.png       8f covering header appears at ENTRANCE_DUR=0.4s
//   03-body-{blue,pink,neo}.png         9f covering body animation 0.533s–0.833s (9/30 dur)
//   04-icon-{blue,pink,neo}.png         6f covering icon slide-in at 0.633s
//   05-hold-all.png                     hold frame (t=1.5s) for all 3 styles side-by-side
//   06-stress-{blue,pink,neo}.png       stress params (3 long bullets)
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-info-card-strips-181.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/info-card.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/181-FX-BATCH-2/info-card/final`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const FPS   = 30;
const CLIP_D = 3.0;

// Spec constants (M04 v2 values — fixed from hacked v1)
const ENTRANCE_DUR    = 12 / FPS;  // 0.400 s — card slides in
const HEADER_START_S  = ENTRANCE_DUR;            // 0.400 s
const BODY_STAGGER_S  = 4 / FPS;                 // 4f
const BODY_START_S    = HEADER_START_S + BODY_STAGGER_S; // 0.533 s
const BODY_DUR_S      = 9 / FPS;                 // 0.300 s
const ICON_START_S    = BODY_START_S + 3 / FPS;  // 0.633 s

const NORMAL_PARAMS = {
  headline: 'ChatGPT',
  bullets: ['Ek AI chatbot hai', 'OpenAI ne banaya'],
};
const STRESS_PARAMS = {
  headline: 'Kubernetes',
  bullets: [
    'Container orchestration platform hai',
    'Google ne open-source kiya 2014 mein',
    'Production mein pods aur services manage karta hai',
  ],
};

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

// ── 01 entrance strips ────────────────────────────────────────────────────────
// 12 frames at 20fps covering 0–0.55 s (card entrance is 12/30 = 0.4 s)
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
    `info-card M04 v2 — entrance — ${id}  (12/30=0.4s card slides in; header starts AT 0.4s)`,
    [{ label: 'entrance', frames }],
  );
  save(`01-entrance-${id}.png`, strip);
}

// ── 02 header animation strips ────────────────────────────────────────────────
// 8 frames covering HEADER_START_S (0.4s) through 0.65s
// Demonstrates: header appears AFTER card, not at f3
console.log('02 header animation strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const tStart = HEADER_START_S - 1 / FPS;  // 1 frame before header (should be blank)
  const tEnd   = HEADER_START_S + 8 / FPS;   // 8 frames into header animation
  const frames = Array.from({ length: 8 }, (_, i) => {
    const t = tStart + i * (tEnd - tStart) / 7;
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `info-card M04 v2 — header — ${id}  (HEADER_START=ENTRANCE_DUR=0.400s; 6f Snap)`,
    [{ label: 'header', frames }],
  );
  save(`02-header-${id}.png`, strip);
}

// ── 03 body animation strips ──────────────────────────────────────────────────
// 9+2 frames from BODY_START_S through BODY_START_S + BODY_DUR_S + 1f
// Demonstrates: 9/30 = 0.3s body animation (not 5/30 hack)
console.log('03 body animation strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const tStart = BODY_START_S - 1 / FPS;
  const tEnd   = BODY_START_S + BODY_DUR_S + 2 / FPS;
  const frames = Array.from({ length: 10 }, (_, i) => {
    const t = tStart + i * (tEnd - tStart) / 9;
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `info-card M04 v2 — body — ${id}  (BODY_START=16/30=0.533s; BODY_DUR=9/30=0.300s Snap)`,
    [{ label: 'body', frames }],
  );
  save(`03-body-${id}.png`, strip);
}

// ── 04 icon animation strips ──────────────────────────────────────────────────
// 6 frames covering ICON_START_S (0.633s) through icon settled
console.log('04 icon animation strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const tStart = ICON_START_S - 1 / FPS;
  const tEnd   = ICON_START_S + 7 / FPS;
  const frames = Array.from({ length: 6 }, (_, i) => {
    const t = tStart + i * (tEnd - tStart) / 5;
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `info-card M04 v2 — icon — ${id}  (ICON_START=19/30=0.633s)`,
    [{ label: 'icon', frames }],
  );
  save(`04-icon-${id}.png`, strip);
}

// ── 05 side-by-side hold ──────────────────────────────────────────────────────
console.log('05 side-by-side hold...');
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
    `info-card M04 v2 — side-by-side hold t=1.5s  (headline=ChatGPT, 2 bullets)`,
    [{ label: 'all styles', frames }],
    '#4A4F65',
  );
  save('05-hold-all.png', strip);
}

// ── 06 stress strips ──────────────────────────────────────────────────────────
console.log('06 stress strips...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(STRESS_PARAMS, tokens);
  const moments = [
    { t: 0,                        caption: 't=0s entrance' },
    { t: HEADER_START_S,           caption: `t=${HEADER_START_S.toFixed(3)}s header` },
    { t: BODY_START_S,             caption: `t=${BODY_START_S.toFixed(3)}s body` },
    { t: ICON_START_S,             caption: `t=${ICON_START_S.toFixed(3)}s icon` },
    { t: 1.5,                      caption: 't=1.5s hold' },
  ].map(({ t, caption }) => ({
    svg:     move.frame(t, CLIP_D, STRESS_PARAMS, tokens),
    size:    sz,
    caption,
  }));
  const strip = makeStrip(
    `info-card M04 v2 — stress — ${id}  (headline=Kubernetes, 3 long bullets)`,
    [{ label: 'stress', frames: moments }],
  );
  save(`06-stress-${id}.png`, strip);
}

console.log(`\nDone. Strips written to: ${OUT}`);
