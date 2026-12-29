// Generate final review strips for FX BATCH-1 (count-up v3, progress-chip v4, chapter-dots v2).
// Output: <home>/Documents/AI-PopUp-review/179-FX-BATCH-1/final/
// Background: grey #7a7a7a for all frames; each frame labelled with its time.
// Deletes the 6 stale copies that existed before the M05/M06/M10 fixes.
//
// Per-move output (3 styles × 3 moves = 9 files + 3 count-up variant files = 12 total):
//   cu-{style}.png    — count-up:       entrance, counting, landing-bounce, hold-1.5s,
//                        pulse-center-2.0s, pulse-after-2.2s, exit;
//                        + variant row: 2,40,000 and ₹6,911 at hold
//   pc-{style}.png    — progress-chip:  slot-change row (entrance→hold→exit) +
//                        final-5/5 row with gold flash + 5-particle burst over 12f
//   cd-{style}.png    — chapter-dots:   advance 2→3 row (several labelled stagger frames) +
//                        final-dot burst row
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-final-strips.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as countUp }      from '../src/moves/lib/count-up.js';
import { move as progressChip } from '../src/moves/lib/progress-chip.js';
import { move as chapterDots }  from '../src/moves/lib/chapter-dots.js';
import { cardStyle }    from '../src/media/card-style.js';
import { styleTokens }  from '../src/moves/shared/motion.js';
import { fontPaths }    from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/179-FX-BATCH-1/final`;
fs.mkdirSync(OUT, { recursive: true });

// ── Delete stale copies from pre-fix runs ─────────────────────────────────────
const STALE = [
  'count-up-blue-contact.png', 'count-up-side-by-side.png',
  'progress-chip-blue-contact.png', 'progress-chip-side-by-side.png',
  'chapter-dots-blue-contact.png', 'chapter-dots-side-by-side.png',
];
for (const f of STALE) {
  const p = path.join(OUT, f);
  if (fs.existsSync(p)) { fs.unlinkSync(p); console.log(`  deleted stale: ${f}`); }
}

// ── Styles ────────────────────────────────────────────────────────────────────
const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];
const BG = '#7a7a7a';

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Layout helpers ─────────────────────────────────────────────────────────────
const GAP   = 10;  // between frames
const PAD   = 14;  // sheet padding
const LROW  = 38;  // label row height above frames
const LCOL  = 28;  // row-label column width (left)
const BOT   = 22;  // bottom padding
const FTITLE = 20; // title row height

// Build a strip SVG: bg, title, then one or more rows of frames (each with a label row above).
// rows: Array<{ label: string, frames: Array<{ svg: string, size: {w,h}, caption: string }> }>
function makeStrip(title, rows) {
  // Compute dimensions.
  const maxFrameH = Math.max(...rows.flatMap((r) => r.frames.map((f) => f.size.h)));
  const maxCols   = Math.max(...rows.map((r) => r.frames.length));
  const sheetW    = LCOL + maxCols * (rows[0].frames[0].size.w + GAP) - GAP + PAD * 2;
  const rowH      = LROW + maxFrameH + BOT;
  const sheetH    = FTITLE + PAD + rows.length * rowH + PAD;

  const labelFg = '#111111';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG}" rx="12"/>`;
  // Title
  svg += `<text x="${sheetW / 2}" y="${PAD + 14}" font-family="Inter" font-weight="800" font-size="13"`;
  svg += ` fill="${labelFg}" text-anchor="middle">${esc(title)}</text>`;

  rows.forEach(({ label, frames }, rIdx) => {
    const rowY = FTITLE + PAD + rIdx * rowH;
    // Row label (rotated, left side)
    svg += `<text x="${PAD + 10}" y="${rowY + LROW + maxFrameH / 2 + 5}"`;
    svg += ` font-family="Inter" font-weight="600" font-size="10" fill="${labelFg}"`;
    svg += ` text-anchor="middle" transform="rotate(-90,${PAD + 10},${rowY + LROW + maxFrameH / 2 + 5})"`;
    svg += `>${esc(label)}</text>`;

    frames.forEach(({ svg: frameSvg, size, caption }, fIdx) => {
      const fx = PAD + LCOL + fIdx * (size.w + GAP);
      const fy = rowY + LROW;
      // Background tile
      svg += `<rect x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" fill="${BG}"/>`;
      // Frame image
      const png = svgToPng(frameSvg);
      svg += `<image href="data:image/png;base64,${png.toString('base64')}" x="${fx}" y="${fy}" width="${size.w}" height="${size.h}"/>`;
      // Border
      svg += `<rect x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" fill="none"`;
      svg += ` stroke="#888" stroke-width="1" rx="3" opacity="0.6"/>`;
      // Caption below
      svg += `<text x="${fx + size.w / 2}" y="${rowY + LROW - 5}"`;
      svg += ` font-family="Inter" font-size="9" fill="${labelFg}" text-anchor="middle">${esc(caption)}</text>`;
    });
  });

  svg += '</svg>';
  return svg;
}

function save(filename, stripSvg) {
  const png = svgToPng(stripSvg);
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, png);
  console.log(`  ${filename}  ${(png.length / 1024).toFixed(1)} KB`);
}

// ─────────────────────────────────────────────────────────────────────────────
// COUNT-UP v3
// ─────────────────────────────────────────────────────────────────────────────
{
  const FPS          = 30;
  const CLIP_D       = 3.0;
  const COUNT_START  = 8  / FPS;  // 0.267s
  const ENTRANCE_DUR = 10 / FPS;  // 0.333s
  const EXIT_DUR     = 0.2;
  const BOUNCE_DUR   = 4  / FPS;  // 0.133s

  // countEndTime mirrors count-up.js
  const countEnd = (d) => COUNT_START + (d - COUNT_START - EXIT_DUR) * 0.3;
  const CE = countEnd(CLIP_D);  // ≈ 1.027s

  // 7 key moments
  const mainMoments = [
    { t: 0,          label: 't=0\nentrance' },
    { t: 0.5,        label: 't=0.5s\ncounting' },
    { t: CE,         label: `t=${CE.toFixed(2)}s\nbounce` },
    { t: 1.5,        label: 't=1.5s\nhold' },
    { t: 2.0,        label: 't=2.0s\npulse ↓' },
    { t: 2.2,        label: 't=2.2s\nrecovery' },
    { t: CLIP_D - 0.1, label: `t=${(CLIP_D-0.1).toFixed(1)}s\nexit` },
  ];

  // Variant params
  const variantMoments = [
    { t: 1.5, label: 't=1.5s hold' },
    { t: 2.0, label: 't=2.0s pulse' },
  ];
  const variantRows = [
    { label: '40,000', params: { to: 40000 } },
    { label: '2,40,000', params: { to: 240000 } },
    { label: '₹6,911', params: { to: 6911, unit: '₹' } },
  ];

  for (const { id, tokens } of STYLES) {
    const sz = countUp.size({ to: 40000 }, tokens);

    // Row 1: main 40,000 timeline
    const mainFrames = mainMoments.map(({ t, label }) => ({
      svg:     countUp.frame(t, CLIP_D, { to: 40000 }, tokens),
      size:    sz,
      caption: label,
    }));

    // Row 2-4: variants at hold + pulse
    const varRows = variantRows.map(({ label, params }) => {
      const szV = countUp.size(params, tokens);
      return {
        label,
        frames: variantMoments.map(({ t, label: cap }) => ({
          svg:     countUp.frame(t, CLIP_D, params, tokens),
          size:    szV,
          caption: cap,
        })),
      };
    });

    const stripSvg = makeStrip(
      `count-up v3 — ${id} | CLIP_D=${CLIP_D}s  grey #7a7a7a`,
      [
        { label: '40,000', frames: mainFrames },
        ...varRows,
      ],
    );
    save(`cu-${id}.png`, stripSvg);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PROGRESS-CHIP v4
// ─────────────────────────────────────────────────────────────────────────────
{
  const FPS          = 30;
  const CLIP_D       = 3.0;
  const ENTRANCE_DUR = 10 / FPS;  // 0.333s
  const GOLD_DUR     = 8  / FPS;  // 0.267s
  const PARTICLE_DUR = 12 / FPS;  // 0.400s
  const EXIT_DUR     = 8  / FPS;  // 0.267s

  const goldStart    = ENTRANCE_DUR;              // 0.333s
  const goldMid      = ENTRANCE_DUR + GOLD_DUR / 2; // 0.467s
  const pStart       = ENTRANCE_DUR;              // 0.333s
  const exitMid      = CLIP_D - EXIT_DUR / 2;    // ≈ 2.867s

  // 12 burst frames: i=0..11 at pStart + i/30
  const burstFrames = (params, tokens, sz) =>
    Array.from({ length: 12 }, (_, i) => {
      const t = pStart + i / FPS;
      return {
        svg:     progressChip.frame(t, CLIP_D, params, tokens),
        size:    sz,
        caption: `f${i+1} t=${t.toFixed(3)}s`,
      };
    });

  for (const { id, tokens } of STYLES) {
    // Slot-change 2→3 (current=3, total=5)
    const p3   = { current: 3, total: 5, label: 'Step' };
    const sz3  = progressChip.size(p3, tokens);
    const slotFrames = [
      { t: 0,           caption: 't=0 entrance' },
      { t: ENTRANCE_DUR / 2, caption: `t=${(ENTRANCE_DUR/2).toFixed(3)}s mid-in` },
      { t: ENTRANCE_DUR, caption: `t=${ENTRANCE_DUR.toFixed(3)}s slot in` },
      { t: 1.0,         caption: 't=1.0s hold' },
      { t: exitMid,     caption: `t=${exitMid.toFixed(3)}s exit` },
    ].map(({ t, caption }) => ({
      svg:     progressChip.frame(t, CLIP_D, p3, tokens),
      size:    sz3,
      caption,
    }));

    // Final 5/5 (gold flash + 5-particle burst)
    const p5  = { current: 5, total: 5, label: 'Step' };
    const sz5 = progressChip.size(p5, tokens);
    const goldFrames = [
      { t: 0,        caption: 't=0 entrance' },
      { t: goldStart, caption: `t=${goldStart.toFixed(3)}s gold↑` },
      { t: goldMid,  caption: `t=${goldMid.toFixed(3)}s gold mid` },
    ].map(({ t, caption }) => ({
      svg:     progressChip.frame(t, CLIP_D, p5, tokens),
      size:    sz5,
      caption,
    }));
    const burst12 = burstFrames(p5, tokens, sz5);
    const postFrames = [
      { t: 1.5,     caption: 't=1.5s hold' },
      { t: exitMid, caption: `t=${exitMid.toFixed(3)}s exit` },
    ].map(({ t, caption }) => ({
      svg:     progressChip.frame(t, CLIP_D, p5, tokens),
      size:    sz5,
      caption,
    }));

    const finalRow = { label: '5/5 gold+burst', frames: [...goldFrames, ...burst12, ...postFrames] };

    const stripSvg = makeStrip(
      `progress-chip v4 — ${id} | particles from chip edge, 40–60px outside outline`,
      [
        { label: 'slot 3/5', frames: slotFrames },
        finalRow,
      ],
    );
    save(`pc-${id}.png`, stripSvg);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CHAPTER-DOTS v2
// ─────────────────────────────────────────────────────────────────────────────
{
  const FPS            = 30;
  const CLIP_D         = 3.0;
  const ENTRANCE_DUR   = 10 / FPS;  // 0.333s
  const SETTLE_DUR     = 10 / FPS;  // 0.333s  (prev dot shrink)
  const ADVANCE_STAG   = 2  / FPS;  // 0.067s  (new dot starts 2f after prev starts shrinking)
  const SPARK_DELAY    = 12 / FPS;  // 0.400s
  const SPARK_FADE     = 8  / FPS;  // 0.267s
  const EXIT_DUR       = 0.2;

  // v2 advance timing: prev shrink starts at ENTRANCE_DUR; new dot at ENTRANCE_DUR + ADVANCE_STAG
  const prevShrinkStart = ENTRANCE_DUR;
  const expandStart     = ENTRANCE_DUR + ADVANCE_STAG;
  const expandMid       = expandStart + ENTRANCE_DUR / 2;
  const expandEnd       = expandStart + ENTRANCE_DUR;
  const exitMid         = CLIP_D - EXIT_DUR / 2;

  // v2 spark timing: sparkStart = expandEnd + SPARK_DELAY
  const sparkStart  = expandEnd + SPARK_DELAY;
  const sparkMid    = sparkStart + SPARK_FADE / 2;
  const sparkEnd    = sparkStart + SPARK_FADE;

  for (const { id, tokens } of STYLES) {
    const p3  = { current: 3, total: 5 };
    const sz3 = chapterDots.size(p3, tokens);

    // Advance 2→3: 8 frames — card entrance first, then stagger after it settles (v2)
    const advanceMoments = [
      { t: 0,                    caption: 't=0 card entrance' },
      { t: ENTRANCE_DUR / 2,     caption: `t=${(ENTRANCE_DUR/2).toFixed(3)}s mid-entrance` },
      { t: prevShrinkStart,      caption: `t=${prevShrinkStart.toFixed(3)}s prev shrinks` },
      { t: expandStart,          caption: `t=${expandStart.toFixed(3)}s new starts` },
      { t: expandMid,            caption: `t=${expandMid.toFixed(3)}s mid-expand` },
      { t: expandEnd,            caption: `t=${expandEnd.toFixed(3)}s settled` },
      { t: 1.5,                  caption: 't=1.5s hold' },
      { t: exitMid,              caption: `t=${exitMid.toFixed(3)}s exit` },
    ].map(({ t, caption }) => ({
      svg:     chapterDots.frame(t, CLIP_D, p3, tokens),
      size:    sz3,
      caption,
    }));

    // Final dot burst (current=5, total=5)
    const p5  = { current: 5, total: 5 };
    const sz5 = chapterDots.size(p5, tokens);
    const burstMoments = [
      { t: 0,           caption: 't=0 entrance' },
      { t: expandStart + ENTRANCE_DUR / 2, caption: `t=${(expandStart+ENTRANCE_DUR/2).toFixed(3)}s expanding` },
      { t: sparkStart,  caption: `t=${sparkStart.toFixed(3)}s spark↑` },
      { t: sparkMid,    caption: `t=${sparkMid.toFixed(3)}s mid-spark` },
      { t: sparkEnd,    caption: `t=${sparkEnd.toFixed(3)}s spark↓` },
      { t: 2.0,         caption: 't=2.0s hold' },
      { t: exitMid,     caption: `t=${exitMid.toFixed(3)}s exit` },
    ].map(({ t, caption }) => ({
      svg:     chapterDots.frame(t, CLIP_D, p5, tokens),
      size:    sz5,
      caption,
    }));

    const stripSvg = makeStrip(
      `chapter-dots v2 — ${id} | advance after card settles + 8px spark outside card`,
      [
        { label: 'advance 3/5', frames: advanceMoments },
        { label: 'final 5/5',   frames: burstMoments },
      ],
    );
    save(`cd-${id}.png`, stripSvg);
  }
}

console.log('\nDone. Files written to:', OUT);
