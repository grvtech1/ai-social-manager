// Per-event review strips for huge-strike (the contact sheet + 12-frame entrance strips come from gen-moves-sheets.mjs).
// Output dir: argv[2], else HUGE_STRIKE_STRIPS_DIR, else <os temp>/huge-strike-strips — never inside the repo.
//
// Strips produced (3 styles each unless noted):
//   01-entrance-{blue,pink,neo}.png   — 12 frames at 20 fps covering reveal entrance (0–0.6 s)
//   02-strike-{blue,pink,neo}.png     — 10 frames covering strike draw + dim (0.55–1.0 s)
//   03-hold-shimmer-{blue,pink,neo}.png — 8 frames showing hold + strike shimmer (1.0–1.4 s)
//   04-replacement-{blue,pink,neo}.png — 8 frames replacement pop + float (0.9–1.4 s)
//   05-exit-{blue,pink,neo}.png        — 9 frames covering exit (hold + 8 exit frames at 30 fps)
//   06-side-by-side.png                — hold frame (t=1.5 s) for all 3 styles side by side
//   07-stress-{blue,pink,neo}.png      — stress: long word + replacement, 4 key moments
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-huge-strike-strips.mjs [outDir]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/huge-strike.js';
import { cardStyle }   from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths }   from '../src/media/fonts.js';

const OUT = process.argv[2] ?? process.env.HUGE_STRIKE_STRIPS_DIR ?? path.join(os.tmpdir(), 'huge-strike-strips');

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const FPS          = 30;
const CLIP_D       = 3.0;
const CLIP_D_LONG  = 4.0;

// Spec timing constants (must match huge-strike.js and test file)
const REVEAL_DUR      = 0.35;
const DEFAULT_AT      = 0.6;
const STRIKE_DUR      = 0.18;
const DIM_DUR         = 0.15;
const REPLACE_DELAY   = 0.15;
const STRIKE_END      = DEFAULT_AT + STRIKE_DUR;        // 0.78 s
const REPLACE_START   = STRIKE_END + REPLACE_DELAY;     // 0.93 s
const EXIT_DUR        = 0.2;

const NORMAL_PARAMS = { text: 'WRONG' };
const REPL_PARAMS   = { text: 'DEFAULT', replacement: 'NAYA' }; // hinglish-ok: on-video myth-bust content
const STRESS_PARAMS = { text: 'VIRAL', replacement: 'ORGANIC', at: 0.5 }; // hinglish-ok: on-video myth-bust content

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
  // Use the widest frame as the uniform slot width so neo cards never overflow.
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
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, filename), png);
  console.log(`  ${filename}  ${(png.length / 1024).toFixed(1)} KB`);
}

// ── 01 entrance strips ────────────────────────────────────────────────────────
// 12 frames at 20fps covering 0–0.55 s (reveal over 0.35 s, entrance settles at ~0.6 s)
console.log('01 entrance strips (reveal 0.35 s, settle easing)...');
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
    `huge-strike — entrance / reveal — ${id}  (12f @20fps: clip grows left→right over 0.35 s, settle easing)`,
    [{ label: 'entrance', frames }],
  );
  save(`01-entrance-${id}.png`, strip);
}

// ── 02 strike strips ──────────────────────────────────────────────────────────
// 10 frames from 0.55 s over ~0.6 s (pre-strike → draw → dim)
console.log('02 strike strips (draw 0.18 s, dim 0.15 s, slope 3°)...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const tStart = 0.55;
  const tEnd   = tStart + 0.6;
  const frames = Array.from({ length: 10 }, (_, i) => {
    const t = tStart + i * (tEnd - tStart) / 9;
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `huge-strike — strike draw + dim — ${id}  (at=0.6 s, draw 0.18 s, dim 0.15 s, slope 3 deg, wobble, shadow line)`,
    [{ label: 'strike→dim', frames }],
  );
  save(`02-strike-${id}.png`, strip);
}

// ── 03 hold / shimmer strips ──────────────────────────────────────────────────
// 8 frames during hold (1.0–1.4 s) showing strike line shimmer
console.log('03 hold/shimmer strips (seeded sine shimmer on strike line)...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const tStart = 1.0;
  const frames = Array.from({ length: 8 }, (_, i) => {
    const t = tStart + i * (0.4 / 7);
    return {
      svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `huge-strike — hold / shimmer — ${id}  (1.5 px seeded shimmer on top of the 2 px hand-drawn wobble, never random)`,
    [{ label: 'shimmer', frames }],
  );
  save(`03-hold-shimmer-${id}.png`, strip);
}

// ── 04 replacement strips ─────────────────────────────────────────────────────
// 8 frames from just before REPLACE_START (0.9 s) over 0.6 s — pop + float
console.log('04 replacement strips (pop easing + 3px float)...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(REPL_PARAMS, tokens);
  const tStart = REPLACE_START - 0.05;
  const tEnd   = tStart + 0.6;
  const frames = Array.from({ length: 8 }, (_, i) => {
    const t = tStart + i * (tEnd - tStart) / 7;
    return {
      svg:     move.frame(t, CLIP_D_LONG, REPL_PARAMS, tokens),
      size:    sz,
      caption: `t=${t.toFixed(3)}s`,
    };
  });
  const strip = makeStrip(
    `huge-strike — replacement pop + float — ${id}  (REPLACE_START=0.93 s, pop scale 0.8→1.0, float 3px)`,
    [{ label: 'replace', frames }],
  );
  save(`04-replacement-${id}.png`, strip);
}

// ── 05 exit strips ────────────────────────────────────────────────────────────
// 9 frames: 1 hold + 8 exit frames at 30fps
console.log('05 exit strips (0.2 s fade + slide-down)...');
const exitStart = CLIP_D - EXIT_DUR;  // 2.8 s
for (const { id, tokens } of STYLES) {
  const sz = move.size(NORMAL_PARAMS, tokens);
  const frames = [
    // 1 hold frame before exit starts
    {
      svg:     move.frame(exitStart - 1 / FPS, CLIP_D, NORMAL_PARAMS, tokens),
      size:    sz,
      caption: `hold t=${(exitStart - 1/FPS).toFixed(3)}s`,
    },
    // 8 exit frames
    ...Array.from({ length: 8 }, (_, i) => {
      const t = exitStart + i / FPS;
      return {
        svg:     move.frame(t, CLIP_D, NORMAL_PARAMS, tokens),
        size:    sz,
        caption: `exit-f${i + 1} t=${t.toFixed(3)}s`,
      };
    }),
  ];
  const strip = makeStrip(
    `huge-strike — exit fade + slide-down — ${id}  (0.2 s, shared cardFrameState helper)`,
    [{ label: 'exit', frames }],
  );
  save(`05-exit-${id}.png`, strip);
}

// ── 06 side-by-side ───────────────────────────────────────────────────────────
// Hold frame (t=1.5 s) for all 3 styles in one row
console.log('06 side-by-side (hold t=1.5 s, text=WRONG)...');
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
    `huge-strike — side-by-side hold t=1.5 s  (text=WRONG, word dimmed 55%, shimmer active)`,
    [{ label: 'all styles', frames }],
    '#4A4F65',
  );
  save('06-side-by-side.png', strip);
}

// ── 07 stress strips ──────────────────────────────────────────────────────────
// VIRAL + replacement ORGANIC, custom at=0.5 — 4 key moments per style
console.log('07 stress strips (VIRAL + replacement ORGANIC, at=0.5)...');
for (const { id, tokens } of STYLES) {
  const sz = move.size(STRESS_PARAMS, tokens);
  const stressAt = STRESS_PARAMS.at;
  const stressStrikeEnd = stressAt + STRIKE_DUR;
  const stressReplStart = stressStrikeEnd + REPLACE_DELAY;
  const moments = [
    { t: 0,                        caption: 't=0 entrance' },
    { t: REVEAL_DUR + 0.05,        caption: `t=${(REVEAL_DUR + 0.05).toFixed(3)}s settled` },
    { t: stressReplStart + 0.1,    caption: `t=${(stressReplStart + 0.1).toFixed(3)}s replace` },
    { t: 1.5,                      caption: 't=1.5s hold+float' },
  ].map(({ t, caption }) => ({
    svg:     move.frame(t, CLIP_D, STRESS_PARAMS, tokens),
    size:    sz,
    caption,
  }));
  const strip = makeStrip(
    `huge-strike — stress — ${id}  (text=VIRAL, replacement=ORGANIC, at=0.5)`,
    [{ label: 'stress', frames: moments }],
  );
  save(`07-stress-${id}.png`, strip);
}

console.log(`\nDone. Strips written to: ${OUT}`);
