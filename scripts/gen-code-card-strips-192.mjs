// Generate review strips for FX BATCH-3 — code-card (M07).
// Output: <home>/Documents/AI-PopUp-review/192-FX-BATCH-3/code-card/
//
// Files produced (grey bg = #7a7a7a so neo black outline is inspectable):
//   {blue,pink,neo}-contact-grey.png       3-frame contact sheet (t=0.3, 1.5, 2.85 s)
//   {blue,pink,neo}-entrance-grey.png      12f @ 20fps covering entrance 0–0.55s
//   {blue,pink,neo}-cursor-grey.png        9f @ 30fps covering cursor-blink phase
//   {blue,pink,neo}-exit-grey.png          9f covering exit window (d-0.3s → d)
//   {blue,pink,neo}-security-contact-grey.png  3-frame contact with security scan
//   {blue,pink,neo}-security-grey.png          12f strip of glass-travel + pulse phase
//   side-by-side.png                       all 3 styles at hold (t=1.8s) on grey bg
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-code-card-strips-192.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/code-card.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/192-FX-BATCH-3/code-card`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

// ── Params ────────────────────────────────────────────────────────────────────
// Normal: 6 lines matching move.defaults (content density test)
const NORMAL = {
  lines: [
    'const limit = params.limit ?? 10;',
    'const rows  = store.getAll();',
    'const active = rows.filter(r =>',
    '  r.enabled === true',
    ');',
    'return active.slice(0, limit);',
  ],
  language: 'javascript',
};

// Security scan: 3 lines, flagged line index=1
const SECURITY = {
  lines: ['const pwd = "admin123";', 'db.query(userInput);', 'eval(userCode);'],
  language: 'javascript',
  highlightLine: 1,
};

// ── Spec constants (30 fps, must match code-card.js) ─────────────────────────
const FPS30          = 30;
const ENTRANCE_DUR   = 10 / FPS30;          // 0.333 s
const LINE_ANIM_S    = 8  / FPS30;          // 0.267 s
const SLOT_S         = 20 / FPS30;          // 0.667 s
const CURSOR_BLINK_S = 12 / FPS30;          // 0.400 s
const MAG_GLASS_S    = 18 / FPS30;          // 0.600 s
const HIGHLIGHT_S    = 12 / FPS30;          // 0.400 s
const PULSE_TOTAL_S  = 12 / FPS30;          // 0.400 s
const EXIT_DUR       = 0.2;

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n2  = (v) => Math.round(v * 100) / 100;

const BG_GREY = '#7a7a7a';   // grey so neo outline reads clearly

// ── Generic contact sheet (3 frames at fixed times) ──────────────────────────
function makeContact(styleId, tokens, params, d, times, title, filename) {
  const size = move.size(params, tokens);
  const GAP = 20; const TOP_H = 44; const BOT_H = 26; const PAD = 20;
  const sheetW = size.w * 3 + GAP * 2 + PAD * 2;
  const sheetH = size.h + TOP_H + BOT_H + PAD * 2;
  const pngs = times.map((t) => svgToPng(move.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG_GREY}" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="20" fill="#111111" text-anchor="middle">${esc(title)}</text>`;
  pngs.forEach((png, i) => {
    const x = PAD + i * (size.w + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="${BG_GREY}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${size.w}" height="${size.h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="none" stroke="#555" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + size.w / 2}" y="${y + size.h + 20}" font-family="Inter" font-size="13" fill="#111111" text-anchor="middle">t=${n2(times[i])}s</text>`;
  });
  svg += '</svg>';
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, svgToPng(svg));
  console.log(`  ${filename}`);
}

// ── Generic entrance/phase strip ──────────────────────────────────────────────
function makeStrip(styleId, tokens, params, d, times, labels, title, filename) {
  const size   = move.size(params, tokens);
  const N      = times.length;
  const GAP    = 6;  const TOP_H = 36;  const BOT_H = 18;  const PAD = 12;
  const sheetW = size.w * N + GAP * (N - 1) + PAD * 2;
  const sheetH = size.h + TOP_H + BOT_H + PAD * 2;
  const pngs   = times.map((t) => svgToPng(move.frame(t, d, params, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG_GREY}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="16" fill="#111111" text-anchor="middle">${esc(title)}</text>`;
  pngs.forEach((png, i) => {
    const x  = PAD + i * (size.w + GAP);
    const y  = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="${BG_GREY}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${size.w}" height="${size.h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" fill="none" stroke="#666" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + size.w / 2}" y="${y + size.h + 14}" font-family="Inter" font-size="11" fill="#111111" text-anchor="middle">${esc(labels[i] ?? '')}</text>`;
  });
  svg += '</svg>';
  const outPath = path.join(OUT, filename);
  fs.writeFileSync(outPath, svgToPng(svg));
  console.log(`  ${filename}`);
}

// ── Per-style strip generators ────────────────────────────────────────────────
for (const { id: styleId, tokens } of STYLES) {
  // 1. Contact sheet: t=0.3s (mid-entrance), t=1.5s (hold, lines visible), t=2.85s (hold)
  {
    const d = 3.2;
    makeContact(styleId, tokens, NORMAL, d,
      [0.3, 1.5, 2.85],
      `code-card ${styleId} — normal (contact)`,
      `${styleId}-contact-grey.png`,
    );
  }

  // 2. Entrance strip: 12f @ 20fps (0–0.55s) — shows card pop-in and first line sliding
  {
    const FPS20 = 20;
    const d     = 3.0;
    const times  = Array.from({ length: 12 }, (_, i) => i / FPS20);
    const labels = times.map((t) => `f${Math.round(t * FPS20)}`);
    makeStrip(styleId, tokens, NORMAL, d, times, labels,
      `code-card ${styleId} — entrance (12f @ 20fps)`,
      `${styleId}-entrance-grey.png`,
    );
  }

  // 3. Cursor strip: 9f covering first-line cursor blink phase
  //    Cursor starts after: ENTRANCE_DUR + LINE_ANIM_S
  {
    const cursorStart = ENTRANCE_DUR + LINE_ANIM_S;  // ~0.6s
    const d    = 4.0;
    const N    = 9;
    const step = CURSOR_BLINK_S / (N - 1);
    const times  = Array.from({ length: N }, (_, i) => n2(cursorStart + i * step));
    const labels = times.map((t) => `${n2(t)}s`);
    makeStrip(styleId, tokens, NORMAL, d, times, labels,
      `code-card ${styleId} — cursor blink (9 frames)`,
      `${styleId}-cursor-grey.png`,
    );
  }

  // 4. Exit strip: 9f covering exit window
  {
    const d      = 3.0;
    const N      = 9;
    const step   = EXIT_DUR / (N - 1);
    const times  = Array.from({ length: N }, (_, i) => n2(d - EXIT_DUR + i * step));
    const labels = times.map((t) => `${n2(t)}s`);
    makeStrip(styleId, tokens, NORMAL, d, times, labels,
      `code-card ${styleId} — exit (9 frames)`,
      `${styleId}-exit-grey.png`,
    );
  }

  // 5. Security contact sheet: shows highlight rect, glass, and pulse phases
  {
    const line1Start = ENTRANCE_DUR + 1 * SLOT_S;   // line-1 enters (0-indexed: flagged line)
    const rectDone   = line1Start + LINE_ANIM_S + HIGHLIGHT_S + 0.05;
    const glassDone  = line1Start + LINE_ANIM_S + MAG_GLASS_S + 0.05;
    const pulseMid   = glassDone + PULSE_TOTAL_S * 0.5;
    const d = pulseMid + 1.0;
    makeContact(styleId, tokens, SECURITY, d,
      [n2(rectDone), n2(glassDone), n2(pulseMid)],
      `code-card ${styleId} — security scan (contact)`,
      `${styleId}-security-contact-grey.png`,
    );
  }

  // 6. Security strip: 12f spanning glass travel start → pulse end
  {
    const line1Start  = ENTRANCE_DUR + 1 * SLOT_S;
    const glassStart  = line1Start + LINE_ANIM_S;
    const pulseEnd    = glassStart + MAG_GLASS_S + PULSE_TOTAL_S;
    const totalSpan   = MAG_GLASS_S + PULSE_TOTAL_S;
    const d           = pulseEnd + 0.5;
    const N           = 12;
    const step        = totalSpan / (N - 1);
    const times  = Array.from({ length: N }, (_, i) => n2(glassStart + i * step));
    const labels = times.map((t) => `${n2(t)}s`);
    makeStrip(styleId, tokens, SECURITY, d, times, labels,
      `code-card ${styleId} — security glass+pulse (12f)`,
      `${styleId}-security-grey.png`,
    );
  }
}

// ── Side-by-side: all 3 styles at hold (t=1.8s) ──────────────────────────────
{
  const t = 1.8;
  const d = 4.0;
  const GAP = 24; const TOP_H = 48; const BOT_H = 28; const PAD = 20;
  const sizes   = STYLES.map(({ tokens }) => move.size(NORMAL, tokens));
  const maxW    = Math.max(...sizes.map((s) => s.w));
  const maxH    = Math.max(...sizes.map((s) => s.h));
  const sheetW  = maxW * 3 + GAP * 2 + PAD * 2;
  const sheetH  = maxH + TOP_H + BOT_H + PAD * 2;
  const pngs    = STYLES.map(({ tokens }) => svgToPng(move.frame(t, d, NORMAL, tokens)));

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG_GREY}" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 30}" font-family="Inter" font-weight="800" font-size="22" fill="#111111" text-anchor="middle">code-card — side-by-side (t=${t}s, 6-line normal params)</text>`;
  STYLES.forEach(({ id: sid }, i) => {
    const sz  = sizes[i];
    const x   = PAD + i * (maxW + GAP);
    const y   = TOP_H + PAD;
    const b64 = pngs[i].toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${sz.w}" height="${sz.h}" fill="${BG_GREY}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${sz.w}" height="${sz.h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${sz.w}" height="${sz.h}" fill="none" stroke="#555" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + sz.w / 2}" y="${y + sz.h + 22}" font-family="Inter" font-weight="600" font-size="15" fill="#111111" text-anchor="middle">${esc(sid)}</text>`;
  });
  svg += '</svg>';
  const outPath = path.join(OUT, 'side-by-side.png');
  fs.writeFileSync(outPath, svgToPng(svg));
  console.log('  side-by-side.png');
}

console.log(`\nDone. All strips in ${OUT}`);
