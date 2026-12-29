// M11 kinetic-word review output → AI-PopUp-review/192-FX-BATCH-3/kinetic-word/
// Generates:
//   1. contact-<style>-<variant>.png  — 3-frame contact sheet (t=0, mid, exit)
//   2. entrance-<style>.png           — 12-frame entrance strip (5-direction cycle, f0-f11)
//   3. direction-cycle.png            — all 5 directions side-by-side at mid-entrance
//   4. flaw-fix-F06.png               — F06: SVG changes before word window ends (blur vs hard-hold)
//   5. flaw-fix-F07.png               — F07: accent (160px) vs function (128px) size comparison
// Run: node --disable-warning=ExperimentalWarning scripts/gen-kinetic-word-review.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move as kineticWord } from '../src/moves/lib/kinetic-word.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';
import { REVIEW_DIR } from './owner-paths.mjs';

const OUT = `${REVIEW_DIR}/192-FX-BATCH-3/kinetic-word`;
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

// ── resvg helper ──────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Scale full-screen 1080×1920 frames down to thumbnails for composite sheets.
const THUMB_SCALE = 0.25; // 270×480 px
const THUMB_W = Math.round(1080 * THUMB_SCALE);
const THUMB_H = Math.round(1920 * THUMB_SCALE);

/** Scale a single rendered frame PNG to thumbnail size by embedding in an SVG + re-rendering. */
function scalePng(png, srcW, srcH, dstW, dstH) {
  const b64 = png.toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dstW}" height="${dstH}">`
    + `<image href="data:image/png;base64,${b64}" width="${dstW}" height="${dstH}"/>`
    + `</svg>`;
  return svgToPng(svg);
}

// ── params ────────────────────────────────────────────────────────────────────
const P_NORMAL = {
  words:     [
    { text: 'HAR',  isAccent: false }, // hinglish-ok: demo beat sequence for review
    { text: 'BEAT', isAccent: true  },
    { text: 'EK',   isAccent: false }, // hinglish-ok: demo beat sequence for review
  ],
  wordTimes: [
    { start: 0.0, duration: 0.5 },
    { start: 0.6, duration: 0.5 },
    { start: 1.2, duration: 0.5 },
  ],
};

const P_STRESS = {
  words:     [
    { text: 'SIRF',   isAccent: false }, // hinglish-ok: stress-test beat sequence
    { text: '40',     isAccent: true  },
    { text: 'HAZAAR', isAccent: false }, // hinglish-ok: stress-test beat sequence
    { text: 'RUPAY',  isAccent: true  },
  ],
  wordTimes: [
    { start: 0.0, duration: 0.28 },
    { start: 0.35, duration: 0.28 },
    { start: 0.7,  duration: 0.28 },
    { start: 1.05, duration: 0.28 },
  ],
};

// Full 5-direction demo (one word per direction to cycle through all 5)
const P_DIRECTIONS = {
  words:     [
    { text: 'BOTTOM', isAccent: false },
    { text: 'RIGHT',  isAccent: true  },
    { text: 'SCALE',  isAccent: false },
    { text: 'LEFT',   isAccent: true  },
    { text: 'TOP',    isAccent: false },
  ],
  wordTimes: [
    { start: 0.0,  duration: 0.6 },
    { start: 0.7,  duration: 0.6 },
    { start: 1.4,  duration: 0.6 },
    { start: 2.1,  duration: 0.6 },
    { start: 2.8,  duration: 0.6 },
  ],
};

// ── 1. Contact sheets (3-frame thumbnails, normal + stress, 3 styles) ─────────
function makeContactSheet(m, params, tokens, styleId, variant) {
  const CLIP_DUR = params.wordTimes[params.wordTimes.length - 1].start
    + params.wordTimes[params.wordTimes.length - 1].duration;
  const times = [0.05, CLIP_DUR * 0.45, CLIP_DUR - 0.06];
  const labels = [`t=${times[0].toFixed(2)}s`, `t=${times[1].toFixed(2)}s`, `t=${times[2].toFixed(2)}s (exit)`];
  const size = m.size(params, tokens);

  const GAP = 12;
  const TOP_H = 40;
  const BOT_H = 22;
  const PAD = 16;
  const sheetW = THUMB_W * 3 + GAP * 2 + PAD * 2;
  const sheetH = THUMB_H + TOP_H + BOT_H + PAD * 2;

  const thumbs = times.map((t) => {
    const raw = svgToPng(m.frame(t, CLIP_DUR, params, tokens));
    return scalePng(raw, size.w, size.h, THUMB_W, THUMB_H);
  });

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 26}" font-family="Inter" font-weight="800" font-size="18" fill="#1A1F36" text-anchor="middle">kinetic-word — ${styleId} ${variant}</text>`;

  thumbs.forEach((png, i) => {
    const x = PAD + i * (THUMB_W + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="none" stroke="#9BA3B4" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + THUMB_W / 2}" y="${y + THUMB_H + 16}" font-family="Inter" font-weight="500" font-size="12" fill="#5A6070" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  const filename = `contact-${styleId}-${variant}.png`;
  fs.writeFileSync(path.join(OUT, filename), sheet);
  console.log(`  ${filename}  ${sheet.length} bytes`);
}

// ── 2. Entrance strip (12 frames, 0..0.55s at 20fps, normal params) ───────────
function makeEntranceStrip(m, params, tokens, styleId) {
  const FPS = 20;
  const FRAMES = 12;
  const CLIP_DUR = params.wordTimes[params.wordTimes.length - 1].start
    + params.wordTimes[params.wordTimes.length - 1].duration;
  const times = Array.from({ length: FRAMES }, (_, i) => i / FPS);
  const size = m.size(params, tokens);

  const GAP = 5;
  const TOP_H = 34;
  const BOT_H = 18;
  const PAD = 10;
  const sheetW = THUMB_W * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = THUMB_H + TOP_H + BOT_H + PAD * 2;
  const BG = '#1A1F36';

  const thumbs = times.map((t) => {
    const raw = svgToPng(m.frame(t, CLIP_DUR, params, tokens));
    return scalePng(raw, size.w, size.h, THUMB_W, THUMB_H);
  });

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="15" fill="#DDE1EA" text-anchor="middle">kinetic-word entrance — ${styleId} (12f @ 20fps)</text>`;

  thumbs.forEach((png, i) => {
    const x = PAD + i * (THUMB_W + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="#0F0F0F"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="none" stroke="#3A4060" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + THUMB_W / 2}" y="${y + THUMB_H + 13}" font-family="Inter" font-size="10" fill="#DDE1EA" text-anchor="middle">f${i}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  const filename = `entrance-${styleId}.png`;
  fs.writeFileSync(path.join(OUT, filename), strip);
  console.log(`  ${filename}  ${strip.length} bytes`);
}

// ── 3. Direction-cycle comparison (5 words, each at frame-5 entrance) ────────
// Sample at frame 5 (t = wt.start + 5/30) — matches coordinator-approved visible-travel
// test spec: entK=0.625, linear opacity=0.625 (word is clearly visible) and 37.5% of
// initial 120px offset remains → all 4 translate directions show 45px travel, scale=0.8125.
function makeDirectionCycle(m, tokens) {
  const CLIP_DUR = P_DIRECTIONS.wordTimes[P_DIRECTIONS.wordTimes.length - 1].start
    + P_DIRECTIONS.wordTimes[P_DIRECTIONS.wordTimes.length - 1].duration;
  const FPS_30 = 30;
  // Sample each word at frame 5: entK=5/8=0.625, opacity=0.625 ≥ 0.5 (visible)
  const times = P_DIRECTIONS.wordTimes.map((wt) => wt.start + 5 / FPS_30);
  const labels = ['from-bottom', 'from-right', 'scale-in', 'from-left', 'from-top'];
  const size = m.size(P_DIRECTIONS, tokens);

  const N = 5;
  const GAP = 12;
  const TOP_H = 40;
  const BOT_H = 22;
  const PAD = 16;
  const sheetW = THUMB_W * N + GAP * (N - 1) + PAD * 2;
  const sheetH = THUMB_H + TOP_H + BOT_H + PAD * 2;

  const thumbs = times.map((t) => {
    const raw = svgToPng(m.frame(t, CLIP_DUR, P_DIRECTIONS, tokens));
    return scalePng(raw, size.w, size.h, THUMB_W, THUMB_H);
  });

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 26}" font-family="Inter" font-weight="800" font-size="18" fill="#1A1F36" text-anchor="middle">kinetic-word — 5-direction cycle (frame 5 / entK=0.625 visible travel)</text>`;

  thumbs.forEach((png, i) => {
    const x = PAD + i * (THUMB_W + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="none" stroke="#9BA3B4" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + THUMB_W / 2}" y="${y + THUMB_H + 16}" font-family="Inter" font-weight="600" font-size="11" fill="#3A4060" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, 'direction-cycle.png'), sheet);
  console.log(`  direction-cycle.png  ${sheet.length} bytes`);
}

// ── 4. Flaw fix F06: blur-exit vs hard-hold (last 3 frames of word 0 window) ──
function makeFlawFixF06(m, tokens) {
  // Word 0 window: start=0.0, duration=0.5  EXIT_S = 3/30 ≈ 0.1s
  const wt0 = P_NORMAL.wordTimes[0];
  const CLIP_DUR = 1.7;
  const EXIT_S = 3 / 30;
  // 3 frames sampling: hold phase vs early-exit vs end-exit
  const holdT  = wt0.start + wt0.duration - EXIT_S - 0.02;  // just before blur starts
  const midExit = wt0.start + wt0.duration - EXIT_S / 2;     // mid-exit
  const endExit  = wt0.start + wt0.duration - 0.01;          // near word-window end
  const times = [holdT, midExit, endExit];
  const labels = ['hold (no blur)', 'mid-exit blur', 'end-exit blur (F06 fix)'];
  const size = m.size(P_NORMAL, tokens);

  const N = 3;
  const GAP = 12;
  const TOP_H = 44;
  const BOT_H = 24;
  const PAD = 16;
  const sheetW = THUMB_W * N + GAP * (N - 1) + PAD * 2;
  const sheetH = THUMB_H + TOP_H + BOT_H + PAD * 2;

  const thumbs = times.map((t) => {
    const raw = svgToPng(m.frame(t, CLIP_DUR, P_NORMAL, tokens));
    return scalePng(raw, size.w, size.h, THUMB_W, THUMB_H);
  });

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="17" fill="#1A1F36" text-anchor="middle">F06 fix: blur-exit vs hard-hold (R2-03 had no blur)</text>`;

  thumbs.forEach((png, i) => {
    const x = PAD + i * (THUMB_W + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    const accent = i === 2 ? '#27AE60' : (i === 0 ? '#9BA3B4' : '#E67E22');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="none" stroke="${accent}" stroke-width="2" rx="3"/>`;
    svg += `<text x="${x + THUMB_W / 2}" y="${y + THUMB_H + 17}" font-family="Inter" font-weight="${i === 2 ? '700' : '400'}" font-size="11" fill="${i === 2 ? '#1A7A3C' : '#5A6070'}" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, 'flaw-fix-F06.png'), sheet);
  console.log(`  flaw-fix-F06.png  ${sheet.length} bytes`);
}

// ── 5. Flaw fix F07: accent 160px vs function 128px ──────────────────────────
function makeFlawFixF07(m, tokens) {
  // Show word 0 (function, 128px white) and word 1 (accent, 160px orange) at hold
  const CLIP_DUR = 1.7;
  const ENTRANCE_S = 8 / 30;
  const t0hold = P_NORMAL.wordTimes[0].start + ENTRANCE_S + 0.1;  // word 0 hold
  const t1hold = P_NORMAL.wordTimes[1].start + ENTRANCE_S + 0.1;  // word 1 hold
  const times = [t0hold, t1hold];
  const labels = ['function word (128px white)', 'accent word (160px orange — F07 fix)'];
  const size = m.size(P_NORMAL, tokens);

  const N = 2;
  const GAP = 14;
  const TOP_H = 44;
  const BOT_H = 24;
  const PAD = 16;
  const sheetW = THUMB_W * N + GAP + PAD * 2;
  const sheetH = THUMB_H + TOP_H + BOT_H + PAD * 2;

  const thumbs = times.map((t) => {
    const raw = svgToPng(m.frame(t, CLIP_DUR, P_NORMAL, tokens));
    return scalePng(raw, size.w, size.h, THUMB_W, THUMB_H);
  });

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="#DDE1EA" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 28}" font-family="Inter" font-weight="800" font-size="17" fill="#1A1F36" text-anchor="middle">F07 fix: accent 160px vs function 128px (R2-03 used equal sizes)</text>`;

  thumbs.forEach((png, i) => {
    const x = PAD + i * (THUMB_W + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    const accent = i === 1 ? '#27AE60' : '#9BA3B4';
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${THUMB_W}" height="${THUMB_H}" fill="none" stroke="${accent}" stroke-width="2" rx="3"/>`;
    svg += `<text x="${x + THUMB_W / 2}" y="${y + THUMB_H + 17}" font-family="Inter" font-weight="${i === 1 ? '700' : '400'}" font-size="11" fill="${i === 1 ? '#1A7A3C' : '#5A6070'}" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  fs.writeFileSync(path.join(OUT, 'flaw-fix-F07.png'), sheet);
  console.log(`  flaw-fix-F07.png  ${sheet.length} bytes`);
}

// ── main ──────────────────────────────────────────────────────────────────────
console.log(`\nM11 kinetic-word review → ${OUT}\n`);

console.log('Contact sheets (3 styles × 2 variants)...');
for (const { id: styleId, tokens } of STYLES) {
  makeContactSheet(kineticWord, P_NORMAL,  tokens, styleId, 'normal');
  makeContactSheet(kineticWord, P_STRESS,  tokens, styleId, 'stress');
}

console.log('\nEntrance strips (3 styles)...');
const blueTokens = STYLES[0].tokens;
for (const { id: styleId, tokens } of STYLES) {
  makeEntranceStrip(kineticWord, P_NORMAL, tokens, styleId);
}

console.log('\nDirection cycle (5 directions)...');
makeDirectionCycle(kineticWord, blueTokens);

console.log('\nFlaw fix sheets...');
makeFlawFixF06(kineticWord, blueTokens);
makeFlawFixF07(kineticWord, blueTokens);

console.log('\nAll done.');
