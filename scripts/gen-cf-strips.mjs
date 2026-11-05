// Generate review strips for countdown-flip effect.
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/fx-batch-nov05/countdown-flip/ (override with CF_STRIPS_DIR)
//
// Produces per-style (blue / pink / neo):
//   - Contact sheet (3 frames at t=0, mid, hold) on grey bg
//   - 12-frame entrance strip on grey bg
//   - 12-frame entrance strip on a real video frame
//
// Also produces per-event strips named <style>-<event>-grey.png:
//   entrance, hold-float, flip1-phase1, flip1-phase2, hold2, exit
//
// And one side-by-side comparing inc-motion-rahux.png (reference) vs our blue strip.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/countdown-flip.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.CF_STRIPS_DIR || 'C:/Users/Gaurav/Documents/AI-PopUp-review/fx-batch-nov05/countdown-flip';
const REF_STRIP  = 'C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png';
const REAL_FRAME = 'C:/Users/Gaurav/Documents/AI-PopUp-review/196-VOICE-ai-bijli/look/v2/at-17.7s.png';
const GREY = '#7a7a7a';

fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo')) },
];

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});

const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();

const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

// ── Basic renderer ────────────────────────────────────────────────────────────
function frameAt(t, d, params, tokens) {
  return svgToPng(move.frame(t, d, params, tokens));
}

// ── Make a horizontal strip ──────────────────────────────────────────────────
function makeStrip(outFile, params, tokens, frameTimes, d, bgArg, title) {
  const size = move.size(params, tokens);
  const FW = size.w, FH = size.h;
  const GAP = 6, PAD = 12, TOP = 36, BOT = 20;
  const N = frameTimes.length;
  const W = FW * N + GAP * (N - 1) + PAD * 2;
  const H = FH + TOP + BOT + PAD * 2;

  const isBgPng = Buffer.isBuffer(bgArg);
  const bgFill  = isBgPng ? GREY : (bgArg || GREY);
  const textCol = isBgPng ? '#ffffff' : '#111111';
  const borderCol = '#888888';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}">`;
  if (isBgPng) {
    const b64bg = bgArg.toString('base64');
    svg += `<image href="data:image/png;base64,${b64bg}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`;
    svg += `<rect width="${W}" height="${H}" fill="rgba(0,0,0,0.3)"/>`;
  } else {
    svg += `<rect width="${W}" height="${H}" fill="${bgFill}" rx="12"/>`;
  }
  svg += `<text x="${W/2}" y="${PAD+22}" font-family="Inter" font-weight="700" font-size="15" fill="${textCol}" text-anchor="middle">${esc(title)}</text>`;

  for (let i = 0; i < N; i++) {
    const { t, label } = frameTimes[i];
    const png = frameAt(t, d, params, tokens);
    const b64 = png.toString('base64');
    const x = PAD + i * (FW + GAP);
    const y = TOP + PAD;
    svg += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="${bgFill}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${FW}" height="${FH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="none" stroke="${borderCol}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x+FW/2}" y="${y+FH+14}" font-family="Inter" font-size="11" fill="${textCol}" text-anchor="middle">${esc(label)}</text>`;
  }

  svg += '</svg>';
  const out = svgToPng(svg);
  fs.writeFileSync(outFile, out);
  console.log(`  ${path.basename(outFile)}  (${out.length} bytes)`);
  return out;
}

// ── Entrance strip (12 frames at 20 fps) ─────────────────────────────────────
function entranceFrameTimes() {
  return Array.from({ length: 12 }, (_, i) => ({ t: i / 20, label: `f${i}` }));
}

// ── Contact sheet (3 frames) ─────────────────────────────────────────────────
function contactFrameTimes(d) {
  const holdT  = d * 0.4;
  const preExit = d - 0.3;
  return [
    { t: 0,       label: 't=0 entrance' },
    { t: holdT,   label: `t=${holdT.toFixed(2)}s hold` },
    { t: preExit, label: `t=${preExit.toFixed(2)}s pre-exit` },
  ];
}

// ── Event definitions ─────────────────────────────────────────────────────────
const EVT_D    = 5.0;
const EVT_FT1  = 1.0;
const EVT_FT2  = 2.2;
const FLIP_DUR = 9/30;
const FPS      = 30;

// 'entrance' event is served by the 12-frame strip already written as <style>-entrance-grey.png.
// Remaining events cover everything the verifier needs to see.
const EVENTS = {
  'flip1-phase1': Array.from({ length: 5  }, (_, i) => ({ t: EVT_FT1 + i/FPS,                      label: `f${i}` })),
  'flip1-phase2': Array.from({ length: 5  }, (_, i) => ({ t: EVT_FT1 + 5/FPS + i/FPS,              label: `f${5+i}` })),
  'flip2-phase1': Array.from({ length: 5  }, (_, i) => ({ t: EVT_FT2 + i/FPS,                      label: `f${i}` })),
  'flip2-phase2': Array.from({ length: 5  }, (_, i) => ({ t: EVT_FT2 + 5/FPS + i/FPS,              label: `f${5+i}` })),
  'hold-float':   Array.from({ length: 8  }, (_, i) => ({ t: EVT_FT1 + FLIP_DUR + 0.1 + i * 0.1,  label: `h${i}` })),
  'exit':         Array.from({ length: 7  }, (_, i) => ({ t: EVT_D - 0.25 + i * (0.25/6),          label: `e${i}` })),
};
const EVT_PARAMS = { from: 3, flipTimes: [EVT_FT1, EVT_FT2] };

// ── Load real frame PNG ───────────────────────────────────────────────────────
let realFrameBuf = null;
try {
  realFrameBuf = fs.readFileSync(REAL_FRAME);
  console.log(`Real frame loaded (${realFrameBuf.length} bytes)`);
} catch { console.warn(`Real frame not found, using grey bg`); }

// ── Load reference strip ──────────────────────────────────────────────────────
let refBuf = null;
try {
  refBuf = fs.readFileSync(REF_STRIP);
  console.log(`Reference strip loaded`);
} catch { console.warn(`Reference not found`); }

// ── Generate per-style assets ─────────────────────────────────────────────────
const D = 5.0;
const NORMAL = { from: 3 };

for (const { id: styleId, tokens } of STYLES) {
  console.log(`\n--- ${styleId} ---`);

  // Contact sheet on grey
  makeStrip(
    path.join(OUT, `${styleId}-contact-grey.png`),
    NORMAL, tokens, contactFrameTimes(D), D, GREY,
    `countdown-flip ${styleId} — contact (grey)`,
  );

  // 12-frame entrance strip on grey
  makeStrip(
    path.join(OUT, `${styleId}-entrance-grey.png`),
    NORMAL, tokens, entranceFrameTimes(), D, GREY,
    `countdown-flip ${styleId} — 12f entrance (grey)`,
  );

  // 12-frame entrance strip on real video frame
  makeStrip(
    path.join(OUT, `${styleId}-entrance-real.png`),
    NORMAL, tokens, entranceFrameTimes(), D, realFrameBuf || GREY,
    `countdown-flip ${styleId} — 12f entrance (real frame)`,
  );

  // Event strips — all styles for completeness
  for (const [evtName, evtFrames] of Object.entries(EVENTS)) {
    makeStrip(
      path.join(OUT, `${styleId}-${evtName}-grey.png`),
      EVT_PARAMS, tokens, evtFrames, EVT_D, GREY,
      `countdown-flip ${styleId} — ${evtName}`,
    );
  }
}

// ── Side-by-side: reference on top, ours (blue) below ────────────────────────
if (refBuf) {
  const blueTokens = STYLES.find(s => s.id === 'blue').tokens;
  const size = move.size(NORMAL, blueTokens);
  const FW = size.w, FH = size.h;
  const GAP = 6, PAD = 12, TOP = 36, BOT = 20, N = 8;
  const stripW = FW * N + GAP * (N - 1) + PAD * 2;
  const stripH = FH + TOP + BOT + PAD * 2;

  let ourSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${stripW}" height="${stripH}">`;
  ourSvg += `<rect width="${stripW}" height="${stripH}" fill="${GREY}" rx="12"/>`;
  ourSvg += `<text x="${stripW/2}" y="${PAD+22}" font-family="Inter" font-weight="700" font-size="15" fill="#111" text-anchor="middle">OUR countdown-flip blue — 8f entrance (grey)</text>`;
  for (let i = 0; i < N; i++) {
    const t = i / 20;
    const png = frameAt(t, D, NORMAL, blueTokens);
    const b64 = png.toString('base64');
    const x = PAD + i * (FW + GAP);
    const y = TOP + PAD;
    ourSvg += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="${GREY}"/>`;
    ourSvg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${FW}" height="${FH}"/>`;
    ourSvg += `<rect x="${x}" y="${y}" width="${FW}" height="${FH}" fill="none" stroke="#888" stroke-width="1" rx="2"/>`;
    ourSvg += `<text x="${x+FW/2}" y="${y+FH+14}" font-family="Inter" font-size="11" fill="#111" text-anchor="middle">f${i}</text>`;
  }
  ourSvg += '</svg>';
  const ourStripPng = svgToPng(ourSvg);

  const refB64 = refBuf.toString('base64');
  const ourB64 = ourStripPng.toString('base64');
  const REF_H  = 220;
  const LH     = 30;
  const combW  = Math.max(stripW, 900);
  const combH  = LH + REF_H + LH + stripH + LH + 20;

  let cSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${combW}" height="${combH}">`;
  cSvg += `<rect width="${combW}" height="${combH}" fill="#3a3a3a"/>`;
  cSvg += `<text x="${combW/2}" y="22" font-family="Inter" font-weight="700" font-size="16" fill="#fff" text-anchor="middle">Reference (inc-motion-rahux) vs Our countdown-flip</text>`;
  cSvg += `<text x="12" y="${LH*2}" font-family="Inter" font-size="13" font-weight="600" fill="#f0c060">REFERENCE — counter badges (hard-cut swaps, no flip animation, no float)</text>`;
  cSvg += `<image href="data:image/png;base64,${refB64}" x="0" y="${LH*2+4}" width="${combW}" height="${REF_H}" preserveAspectRatio="xMidYMid meet"/>`;
  const ourY = LH*2 + 4 + REF_H + LH;
  cSvg += `<text x="12" y="${ourY - 8}" font-family="Inter" font-size="13" font-weight="600" fill="#60c0f0">OUR — countdown-flip (animated entrance 0.7→1.0 pop, 9-frame split-flap, 2% float, 0.2s fade exit)</text>`;
  cSvg += `<image href="data:image/png;base64,${ourB64}" x="0" y="${ourY}" width="${stripW}" height="${stripH}" preserveAspectRatio="xMinYMin meet"/>`;
  cSvg += '</svg>';

  const combPng = svgToPng(cSvg);
  const combFile = path.join(OUT, 'side-by-side-ref-vs-ours.png');
  fs.writeFileSync(combFile, combPng);
  console.log(`\n  side-by-side-ref-vs-ours.png  (${combPng.length} bytes)`);
}

console.log('\nAll files:');
for (const f of fs.readdirSync(OUT).sort()) {
  const s = fs.statSync(path.join(OUT, f));
  console.log(`  ${f}  ${s.size} bytes`);
}
