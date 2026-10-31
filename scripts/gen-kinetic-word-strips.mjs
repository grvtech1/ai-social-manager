// Generate visual review strips for M11 kinetic-word.
// Outputs to C:/Users/Gaurav/Documents/AI-PopUp-review/192-FX-BATCH-3/kinetic-word/
// Run from the worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-kinetic-word-strips.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/kinetic-word.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/192-FX-BATCH-3/kinetic-word';
fs.mkdirSync(OUT, { recursive: true });

// Real face frame source (from R2 reference reel)
const FACE_FRAME_PATH = 'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/frames/r2/f0004.jpg';

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

// ── Params ────────────────────────────────────────────────────────────────────
// hinglish-ok: these are the reference words from R2-03 beat sequence
// Word timings are contiguous (no gap): each word starts exactly when the previous ends.
// This matches real beat-sync usage where the director places words edge-to-edge, with
// the 3f blur-out exit cutting hard to the next word's entrance on the same frame.
const PARAMS = {
  words: [
    { text: 'HAR',     isAccent: false },
    { text: 'SHABD',   isAccent: true  },
    { text: 'BEAT',    isAccent: false },
    { text: 'PE',      isAccent: true  },
    { text: 'NAACHTA', isAccent: false },
  ],
  wordTimes: [
    { start: 0.0, duration: 0.5 },
    { start: 0.5, duration: 0.5 },
    { start: 1.0, duration: 0.5 },
    { start: 1.5, duration: 0.5 },
    { start: 2.0, duration: 0.5 },
  ],
};
const CLIP_DUR = 2.7;
const FPS = 30;
const ENTRANCE_S = 8 / FPS;
const EXIT_S = 3 / FPS;

// ── Render helpers ────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo:  { mode: 'original' },
  font:   { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});

function svgToPng(svg) {
  return new Resvg(svg, RESVG_OPTS()).render().asPng();
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Load and scale the face frame to 1080×1920 using resvg embedded image
let faceFrameB64 = null;
try {
  const raw = fs.readFileSync(FACE_FRAME_PATH);
  faceFrameB64 = raw.toString('base64');
} catch {
  console.warn('  WARNING: face frame not found, using solid dark bg for video-frame variants');
}

/**
 * Build a PNG of the kinetic-word SVG composited over either:
 *   - a solid bgColor rect (when useVideoFrame=false)
 *   - the face frame image (when useVideoFrame=true)
 *
 * When useVideoFrame=true, the kinetic-word's own full-canvas background rect is stripped
 * so the face frame (including the presenter / avatar at y≈1400) shows through.
 * Only the word element(s) and the ticker chip are composited over the video.
 */
function renderFrame(t, d, params, tokens, bgColor = '#7a7a7a', useVideoFrame = false) {
  const svg = move.frame(t, d, params, tokens);
  const { w, h } = move.size(params, tokens);

  // Build a composite SVG: bg + kinetic-word frame on top
  if (useVideoFrame && faceFrameB64) {
    // Strip the full-canvas dark background rect from the kinetic-word SVG so the
    // presenter video (face frame at y≈1400) shows through behind the word and ticker.
    const svgOverlay = svg.replace(/<rect\s+width="1080"\s+height="1920"\s+fill="[^"]*"[^/]*\/>/g, '');
    const comp = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}">`
      + `<image href="data:image/jpeg;base64,${faceFrameB64}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>`
      + svgOverlay.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
      + `</svg>`;
    return svgToPng(comp);
  }

  // Solid colour composite
  const comp = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`
    + `<rect width="${w}" height="${h}" fill="${bgColor}"/>`
    + svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
    + `</svg>`;
  return svgToPng(comp);
}

// ── Contact sheet (3 frames: entrance, hold, exit) ────────────────────────────
function makeContactSheet(styleId, tokens, suffix, useVideoFrame) {
  const wt = PARAMS.wordTimes[1]; // word 1 = SHABD (accent)
  const times = [
    PARAMS.wordTimes[0].start,                          // entrance start
    wt.start + ENTRANCE_S + 0.08,                       // mid-hold (SHABD visible)
    wt.start + wt.duration - EXIT_S / 2,                // mid-blur exit
  ];
  const labels = ['entrance start', 'hold (SHABD)', 'blur exit'];

  const { w, h } = move.size(PARAMS, tokens);
  const GAP = 20, TOP_H = 48, BOT_H = 28, PAD = 20;
  const sheetW = w * 3 + GAP * 2 + PAD * 2;
  const sheetH = h + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map((t) => renderFrame(t, CLIP_DUR, PARAMS, tokens, '#7a7a7a', useVideoFrame));

  const bgFill = useVideoFrame ? '#1a1a1a' : '#7a7a7a';
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgFill}" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 30}" font-family="Inter" font-weight="800" font-size="22" fill="#FFFFFF" text-anchor="middle">kinetic-word — ${esc(styleId)} ${esc(suffix)}</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (w + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#AAAAAA" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + w / 2}" y="${y + h + 22}" font-family="Inter" font-weight="500" font-size="14" fill="#DDDDDD" text-anchor="middle">${esc(labels[i])}</text>`;
  });
  svg += '</svg>';

  const out = svgToPng(svg);
  const filename = `kinetic-word-${styleId}-contact-${suffix}.png`;
  fs.writeFileSync(path.join(OUT, filename), out);
  console.log(`  ${filename}  ${out.length} bytes`);
}

// ── 12-frame entrance strip ──────────────────────────────────────────────────
function makeEntranceStrip(styleId, tokens, suffix, useVideoFrame) {
  const FRAMES = 12;
  const STRIP_FPS = 20;
  const times = Array.from({ length: FRAMES }, (_, i) => i / STRIP_FPS);

  const { w, h } = move.size(PARAMS, tokens);
  const GAP = 6, TOP_H = 36, BOT_H = 20, PAD = 12;
  const sheetW = w * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = h + TOP_H + BOT_H + PAD * 2;

  const bgColor = '#7a7a7a';
  const pngs = times.map((t) => renderFrame(t, CLIP_DUR, PARAMS, tokens, bgColor, useVideoFrame));

  const labelColor = useVideoFrame ? '#FFFFFF' : '#111111';
  const borderColor = useVideoFrame ? '#888888' : '#AAAAAA';
  const bg = useVideoFrame ? '#1a1a1a' : bgColor;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bg}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">kinetic-word entrance — ${esc(styleId)} ${esc(suffix)} (12f @ 20fps)</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (w + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bg}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + w / 2}" y="${y + h + 14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">f${i}</text>`;
  });
  svg += '</svg>';

  const out = svgToPng(svg);
  const filename = `kinetic-word-${styleId}-entrance-${suffix}.png`;
  fs.writeFileSync(path.join(OUT, filename), out);
  console.log(`  ${filename}  ${out.length} bytes`);
}

// ── Event strip: <style>-<event>-grey.png ────────────────────────────────────
// Each strip shows 6 frames around the spec'd event moment.
function makeEventStrip(styleId, tokens, event, eventTimes) {
  const { w, h } = move.size(PARAMS, tokens);
  const FRAMES = eventTimes.length;
  const GAP = 6, TOP_H = 38, BOT_H = 20, PAD = 12;
  const sheetW = w * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = h + TOP_H + BOT_H + PAD * 2;

  const pngs = eventTimes.map((t) => renderFrame(t, CLIP_DUR, PARAMS, tokens, '#7a7a7a', false));

  const bgColor = '#7a7a7a';
  const labelColor = '#111111';
  const borderColor = '#AAAAAA';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bgColor}" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 22}" font-family="Inter" font-weight="700" font-size="17" fill="${labelColor}" text-anchor="middle">kinetic-word ${esc(styleId)} — ${esc(event)} event</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (w + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${bgColor}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${borderColor}" stroke-width="1" rx="2"/>`;
    const label = `t=${eventTimes[i].toFixed(3)}`;
    svg += `<text x="${x + w / 2}" y="${y + h + 14}" font-family="Inter" font-weight="400" font-size="11" fill="${labelColor}" text-anchor="middle">${esc(label)}</text>`;
  });
  svg += '</svg>';

  const out = svgToPng(svg);
  const filename = `kinetic-word-${styleId}-${event}-grey.png`;
  fs.writeFileSync(path.join(OUT, filename), out);
  console.log(`  ${filename}  ${out.length} bytes`);
}

// ── Side-by-side reference vs ours ───────────────────────────────────────────
function makeSideBySide(tokens) {
  // Load reference strip (e04_strip.jpg)
  const refPath = 'C:/Users/Gaurav/Documents/AI-PopUp-review/178-EFFECTS-CATALOGUE/e04_strip.jpg';
  let refB64 = null;
  let refPngW = 1080, refPngH = 200;
  try {
    const refRaw = fs.readFileSync(refPath);
    refB64 = refRaw.toString('base64');
    // Parse width/height from the JPEG (resvg can render it back)
    // We render it through a known-size SVG to get width/height right.
    // Use 5 ref frames at 1080px wide total → each ~216px; keep aspect ratio.
    // The strip image itself: read its natural dimensions via resvg.
    const rsvg = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="5400" height="1920"><image href="data:image/jpeg;base64,${refB64}" x="0" y="0" width="5400" height="1920" preserveAspectRatio="xMidYMid meet"/></svg>`,
      RESVG_OPTS(),
    );
    // Use the strip as a 5400x1920 row to match our 5-frame strip
    refPngW = 5 * 1080;
    refPngH = 1920;
  } catch {
    console.warn('  WARNING: reference strip not found — side-by-side will be ours only');
  }

  // Our 5-word strip at timing matching the reference: one mid-hold frame per word
  const { w, h } = move.size(PARAMS, tokens);
  const ourTimes = PARAMS.wordTimes.map((wt) => wt.start + ENTRANCE_S + 0.08);
  const ourPngs  = ourTimes.map((t) => renderFrame(t, CLIP_DUR, PARAMS, tokens, '#0F0F0F', false));

  const FRAME_W = w;
  const FRAME_H = h;
  const GAP = 4;
  const LABEL_H = 40;
  const PAD = 16;
  const SECTION_GAP = 24;

  const rowW = FRAME_W * 5 + GAP * 4;
  const totalW = rowW + PAD * 2;
  const refRowH = Math.round(rowW * (1920 / (5 * 1080)));  // reference is 1080×1920 per frame
  const ourRowH = FRAME_H;
  const totalH = LABEL_H + refRowH + SECTION_GAP + LABEL_H + ourRowH + PAD * 2;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${totalW}" height="${totalH}">`;
  svg += `<rect width="${totalW}" height="${totalH}" fill="#1A1A1A"/>`;

  // Reference row label
  svg += `<text x="${PAD}" y="${PAD + 26}" font-family="Inter" font-weight="800" font-size="20" fill="#FFFFFF">R2-03 Reference (e04_strip.jpg) — F06 long hold, F07 equal sizes, no blur exit</text>`;

  // Reference strip image (stretched to fit row)
  if (refB64) {
    svg += `<image href="data:image/jpeg;base64,${refB64}" x="${PAD}" y="${PAD + LABEL_H}" width="${rowW}" height="${refRowH}" preserveAspectRatio="xMidYMid meet"/>`;
  } else {
    svg += `<rect x="${PAD}" y="${PAD + LABEL_H}" width="${rowW}" height="${refRowH}" fill="#333333"/>`;
    svg += `<text x="${PAD + rowW / 2}" y="${PAD + LABEL_H + refRowH / 2}" font-family="Inter" font-size="16" fill="#888888" text-anchor="middle">reference strip not available</text>`;
  }

  // Our row label
  const ourLabelY = PAD + LABEL_H + refRowH + SECTION_GAP;
  svg += `<text x="${PAD}" y="${ourLabelY + 26}" font-family="Inter" font-weight="800" font-size="20" fill="#FF6B2B">Our M11 kinetic-word — 8f Settle entrance, 160/128px accent/function, 3f blur exit</text>`;

  // Our 5 frames side by side at mid-hold
  ourPngs.forEach((png, i) => {
    const x = PAD + i * (FRAME_W + GAP);
    const y = ourLabelY + LABEL_H;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${FRAME_W}" height="${FRAME_H}"/>`;
    const wordText = PARAMS.words[i].text;
    svg += `<rect x="${x}" y="${y}" width="${FRAME_W}" height="${FRAME_H}" fill="none" stroke="${PARAMS.words[i].isAccent ? '#FF6B2B' : '#888888'}" stroke-width="2"/>`;
    svg += `<text x="${x + FRAME_W / 2}" y="${y + 20}" font-family="Inter" font-weight="700" font-size="14" fill="${PARAMS.words[i].isAccent ? '#FF6B2B' : '#FFFFFF'}" text-anchor="middle">${esc(wordText)}</text>`;
  });

  svg += '</svg>';

  const out = svgToPng(svg);
  const filename = 'kinetic-word-side-by-side.png';
  fs.writeFileSync(path.join(OUT, filename), out);
  console.log(`  ${filename}  ${out.length} bytes`);
  return path.join(OUT, filename);
}

// ── Main ──────────────────────────────────────────────────────────────────────
console.log(`\nGenerating kinetic-word strips → ${OUT}\n`);

for (const { id: styleId, tokens } of STYLES) {
  console.log(`\n── ${styleId} ──`);

  // Contact sheets
  console.log('  contact sheets...');
  makeContactSheet(styleId, tokens, 'grey', false);
  makeContactSheet(styleId, tokens, 'video', true);

  // Entrance strips
  console.log('  entrance strips...');
  makeEntranceStrip(styleId, tokens, 'grey', false);
  makeEntranceStrip(styleId, tokens, 'video', true);

  // Event strips (grey only — per spec)
  console.log('  event strips...');

  // EVENT 1: hold (word at mid-hold, no blur)
  const holdTimes = PARAMS.wordTimes.map((wt) => {
    const holdMid = wt.start + ENTRANCE_S + (wt.duration - ENTRANCE_S - EXIT_S) / 2;
    return holdMid;
  });
  makeEventStrip(styleId, tokens, 'hold', holdTimes);

  // EVENT 2: advance — blur-exit of word 0 cutting hard to entrance of word 1.
  // With contiguous word timings (w1.start = w0.start + w0.duration), the cut lands
  // on the FIRST FRAME of word 1's entrance (opacity=0 → immediately ramps up).
  // Frame selection deliberately avoids t=w1.start exactly (where opacity=0 looks fully
  // dark) and instead shows the last blur frame of word 0 followed by the first
  // non-zero opacity frame of word 1, demonstrating the beat-sync hard-cut spec.
  const w0 = PARAMS.wordTimes[0];
  const w1 = PARAMS.wordTimes[1];
  const advExitStart = w0.start + w0.duration - EXIT_S;
  const advanceTimes = [
    w0.start + ENTRANCE_S + 0.03,          // word 0 settled (hold, no blur)
    advExitStart,                           // blur exit starts on word 0
    advExitStart + EXIT_S * 0.5,           // mid-blur-exit (word 0, stdDev≈4)
    w0.start + w0.duration - 1 / FPS,      // last frame of word 0 (max blur)
    w1.start + 1 / FPS,                    // first visible frame of word 1 (opacity ~0.13)
    w1.start + ENTRANCE_S * 0.5,           // midway through word 1 entrance
  ];
  makeEventStrip(styleId, tokens, 'advance', advanceTimes);

  // EVENT 3: exit (blur-out frames for word 0)
  const exitStart = w0.start + w0.duration - EXIT_S;
  const exitTimes = [
    exitStart - 0.02,                            // just before exit starts (no blur)
    exitStart,                                    // exit start
    exitStart + EXIT_S * 0.25,                   // 25% through exit
    exitStart + EXIT_S * 0.5,                    // mid-exit
    exitStart + EXIT_S * 0.75,                   // 75% through exit
    w0.start + w0.duration - 1 / FPS,            // one frame before word ends
  ];
  makeEventStrip(styleId, tokens, 'exit', exitTimes);
}

// Side-by-side (use blue tokens for consistency with reference)
console.log('\n── side-by-side ──');
const sideBySidePath = makeSideBySide(STYLES[0].tokens);

console.log('\nDone.');
console.log(`Output: ${OUT}`);
console.log(`Side-by-side: ${sideBySidePath}`);
