// Generate review strips for select-resize move.
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/VIBHA-FX-BATCH1-nov04/select-resize/
// Run from: C:/Users/Gaurav/Documents/ai-social-manager/.worktrees/fx-select-resize
//
// Produces per-style (blue, pink, neo):
//   <style>-contact-grey.png       — 3-frame contact sheet on #7a7a7a
//   <style>-contact-facebg.png     — 3-frame contact sheet on real video frame
//   <style>-entrance-grey.png      — 12-frame entrance strip on #7a7a7a
//   <style>-entrance-facebg.png    — 12-frame entrance strip on real video frame
//
// Per spec'd event (all on #7a7a7a):
//   <style>-drag-grey.png          — cursor grabs handle (frames 0-11 at 30fps, 0.0-0.367s)
//   <style>-scale-grey.png         — number scaling 55%->100% (frames 8-28 of 30fps clip)
//   <style>-hold-grey.png          — cursor drift + handle pulse in hold period
//   <style>-boxfade-grey.png       — box fill opacity fading t=0.9-1.2s
//   <style>-exit-grey.png          — exit animation last 0.2s
//
// Side-by-side: side-by-side-blue.png (reference on top, ours below)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

// Use file:// URLs for dynamic imports on Windows
const toFileUrl = (p) => `file:///${p.replace(/\\/g, '/')}`;

const { move } = await import(toFileUrl(path.join(ROOT, 'src/moves/lib/select-resize.js')));
const { cardStyle } = await import(toFileUrl(path.join(ROOT, 'src/media/card-style.js')));
const { styleTokens } = await import(toFileUrl(path.join(ROOT, 'src/moves/shared/motion.js')));
const { fontPaths } = await import(toFileUrl(path.join(ROOT, 'src/media/fonts.js')));

const OUT_DIR = 'C:/Users/Gaurav/Documents/AI-PopUp-review/VIBHA-FX-BATCH1-nov04/select-resize';
fs.mkdirSync(OUT_DIR, { recursive: true });

const FACE_FRAME = 'C:/Users/Gaurav/Documents/AI-PopUp-review/146-THUMB-A-70-websites-khatre-mein-cover-1080x1920.png';
const REF_RAHUX  = 'C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png';
const REF_TURBAN = 'C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-turban.png';

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const CLIP_DUR = 2.5;
const CLIP_DUR_LONG = 3.5;
const FPS_30 = 30;

// Normal params
const P = { text: '50' };  // hinglish-ok: on-video number hook

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});

function svgToPng(svg) {
  return new Resvg(svg, RESVG_OPTS()).render().asPng();
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Load an image file as a base64 data URI. Returns null if not found. */
function loadImageB64(filePath, mimeType = 'image/png') {
  try {
    const buf = fs.readFileSync(filePath);
    return `data:${mimeType};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Build a contact sheet: N frames side by side on a background.
 * bgColor = CSS colour string OR a base64 data URI for an image (1080x1920 canvas frame).
 */
function makeContactSheet(params, tokens, times, labels, bgSpec, filename, title) {
  const d = CLIP_DUR_LONG;
  const size = move.size(params, tokens);
  const GAP = 20, TOP_H = 44, BOT_H = 26, PAD = 20;
  const frameW = size.w, frameH = size.h;
  const cols = times.length;
  const sheetW = frameW * cols + GAP * (cols - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map(t => svgToPng(move.frame(t, d, params, tokens)));

  // Background: either a colour rect or an image crop centred on card zone top
  const isBgImage = bgSpec && bgSpec.startsWith('data:');
  let bgEl;
  if (isBgImage) {
    // Use a portion of the 1080x1920 canvas as bg — crop to card zone
    // Show at the same scale as the original (sheetW may differ)
    bgEl = `<image href="${bgSpec}" x="0" y="0" width="${sheetW}" height="${sheetH}" preserveAspectRatio="xMidYMid slice"/>`;
  } else {
    bgEl = `<rect width="${sheetW}" height="${sheetH}" fill="${bgSpec}" rx="14"/>`;
  }

  const labelColor = isBgImage ? '#FFFFFF' : '#111111';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += bgEl;
  // Semi-transparent label bar
  svg += `<rect x="0" y="0" width="${sheetW}" height="${TOP_H}" fill="rgba(0,0,0,0.5)" rx="14"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 20}" font-family="Inter" font-weight="800" font-size="18" fill="#FFFFFF" text-anchor="middle">${esc(title)}</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="1.5" rx="3"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 20}" font-family="Inter" font-weight="500" font-size="13" fill="${isBgImage ? '#FFF' : '#333'}" text-anchor="middle">${esc(labels[i])}</text>`;
  });

  svg += '</svg>';
  const sheet = svgToPng(svg);
  const outPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(outPath, sheet);
  console.log(`  ${filename}  ${sheet.length} bytes`);
  return outPath;
}

/**
 * Build a 12-frame entrance strip.
 */
function makeEntranceStrip(params, tokens, bgSpec, filename, title) {
  const FRAMES = 12, EFPS = 20;
  const d = CLIP_DUR;
  const times = Array.from({ length: FRAMES }, (_, i) => i / EFPS);
  const size = move.size(params, tokens);
  const GAP = 6, TOP_H = 36, BOT_H = 20, PAD = 12;
  const frameW = size.w, frameH = size.h;
  const sheetW = frameW * FRAMES + GAP * (FRAMES - 1) + PAD * 2;
  const sheetH = frameH + TOP_H + BOT_H + PAD * 2;

  const pngs = times.map(t => svgToPng(move.frame(t, d, params, tokens)));

  const isBgImage = bgSpec && bgSpec.startsWith('data:');
  let bgEl;
  if (isBgImage) {
    bgEl = `<image href="${bgSpec}" x="0" y="0" width="${sheetW}" height="${sheetH}" preserveAspectRatio="xMidYMid slice"/>`;
  } else {
    bgEl = `<rect width="${sheetW}" height="${sheetH}" fill="${bgSpec}" rx="12"/>`;
  }

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += bgEl;
  svg += `<rect x="0" y="0" width="${sheetW}" height="${TOP_H}" fill="rgba(0,0,0,0.6)" rx="12"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 18}" font-family="Inter" font-weight="700" font-size="15" fill="#FFFFFF" text-anchor="middle">${esc(title)} (12f @ 20fps)</text>`;

  pngs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const y = TOP_H + PAD;
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="${isBgImage ? 'none' : bgSpec}"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${y}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${y}" width="${frameW}" height="${frameH}" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1" rx="2"/>`;
    svg += `<text x="${x + frameW / 2}" y="${y + frameH + 14}" font-family="Inter" font-weight="400" font-size="10" fill="rgba(255,255,255,0.8)" text-anchor="middle">f${i}</text>`;
  });

  svg += '</svg>';
  const strip = svgToPng(svg);
  const outPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(outPath, strip);
  console.log(`  ${filename}  ${strip.length} bytes`);
  return outPath;
}

/**
 * Build an event strip: N frames showing a specific animation phase on grey.
 */
function makeEventStrip(params, tokens, times, labels, filename, title) {
  const BG = '#7a7a7a';
  return makeContactSheet(params, tokens, times, labels, BG, filename, title);
}

// ── Load background image (best effort) ──────────────────────────────────────
const faceFrameB64 = loadImageB64(FACE_FRAME);
const GREY = '#7a7a7a';

// ── Generate per-style sheets ─────────────────────────────────────────────────
console.log('Generating select-resize review strips...');

for (const { id: styleId, tokens } of STYLES) {
  const d = CLIP_DUR_LONG;

  // ── 3-frame contact sheet on grey ──────────────────────────────────────────
  makeContactSheet(
    P, tokens,
    [0.0, d * 0.35, d * 0.80],
    ['t=0s (entrance)', `t=${(d*0.35).toFixed(2)}s (scale)`, `t=${(d*0.80).toFixed(2)}s (hold)`],
    GREY,
    `${styleId}-contact-grey.png`,
    `select-resize ${styleId} — contact sheet (grey)`,
  );

  // ── 3-frame contact sheet on face background ────────────────────────────────
  if (faceFrameB64) {
    makeContactSheet(
      P, tokens,
      [0.0, d * 0.35, d * 0.80],
      ['t=0s (entrance)', `t=${(d*0.35).toFixed(2)}s (scale)`, `t=${(d*0.80).toFixed(2)}s (hold)`],
      faceFrameB64,
      `${styleId}-contact-facebg.png`,
      `select-resize ${styleId} — contact sheet (face bg)`,
    );
  }

  // ── 12-frame entrance strip on grey ────────────────────────────────────────
  makeEntranceStrip(
    P, tokens, GREY,
    `${styleId}-entrance-grey.png`,
    `select-resize ${styleId} entrance`,
  );

  // ── 12-frame entrance strip on face background ──────────────────────────────
  if (faceFrameB64) {
    makeEntranceStrip(
      P, tokens, faceFrameB64,
      `${styleId}-entrance-facebg.png`,
      `select-resize ${styleId} entrance (face bg)`,
    );
  }

  // ── Event strip: drag — cursor from rest to grabbing handle (t 0.0–0.367s) ─
  {
    const tDrag = Array.from({ length: 11 }, (_, i) => i / FPS_30);
    const lDrag = tDrag.map((t, i) => `f${i} t=${t.toFixed(2)}s`);
    makeEventStrip(P, tokens, tDrag, lDrag,
      `${styleId}-drag-grey.png`,
      `select-resize ${styleId} — DRAG phase (frames 0-10)`);
  }

  // ── Event strip: scale — number scaling 55%→100% (frames 8-28 at 30fps) ───
  {
    const scaleStart = 8 / FPS_30;
    const scaleEnd   = 28 / FPS_30;
    const tScale = Array.from({ length: 11 }, (_, i) =>
      scaleStart + i * (scaleEnd - scaleStart) / 10);
    const lScale = tScale.map((t, i) => `s${i} ${(t*FPS_30).toFixed(0)}f`);
    makeEventStrip(P, tokens, tScale, lScale,
      `${styleId}-scale-grey.png`,
      `select-resize ${styleId} — SCALE phase (frames 8-28)`);
  }

  // ── Event strip: hold — cursor drift + handle pulse (after frame 28) ────────
  {
    const holdStart = 28 / FPS_30 + 0.05;
    const tHold = Array.from({ length: 9 }, (_, i) => holdStart + i * 0.1);
    const lHold = tHold.map((t, i) => `h${i} t=${t.toFixed(2)}s`);
    makeEventStrip(P, tokens, tHold, lHold,
      `${styleId}-hold-grey.png`,
      `select-resize ${styleId} — HOLD micro-motion`);
  }

  // ── Event strip: boxfade — box fill opacity t=0.9-1.2s ──────────────────────
  {
    const tBox = Array.from({ length: 7 }, (_, i) => 0.9 + i * 0.05);
    const lBox = tBox.map(t => `t=${t.toFixed(2)}s`);
    makeEventStrip(P, tokens, tBox, lBox,
      `${styleId}-boxfade-grey.png`,
      `select-resize ${styleId} — BOX FILL FADE (t 0.9-1.2s)`);
  }

  // ── Event strip: exit — last 0.2s of clip ──────────────────────────────────
  {
    const exitStart = CLIP_DUR - 0.2 - 0.05;
    const tExit = Array.from({ length: 8 }, (_, i) => exitStart + i * 0.04);
    const lExit = tExit.map(t => `t=${t.toFixed(2)}s`);
    makeEventStrip(P, tokens, tExit, lExit,
      `${styleId}-exit-grey.png`,
      `select-resize ${styleId} — EXIT animation`);
  }
}

// ── Side-by-side: reference strip on top, ours below ─────────────────────────
// Reference: inc-motion-rahux.png (cursor travelling to a button)
// Ours:      blue scale phase strip
console.log('\nGenerating side-by-side comparison...');

const refRahuxB64  = loadImageB64(REF_RAHUX);
const refTurbanB64 = loadImageB64(REF_TURBAN);

for (const { id: styleId, tokens } of STYLES) {
  if (!refRahuxB64 && !refTurbanB64) {
    console.log('  Reference images not found — skipping side-by-side');
    break;
  }

  // Build our strip at same scale timing as the references
  const d = CLIP_DUR;
  const scaleStart = 8 / FPS_30;
  const scaleEnd   = 28 / FPS_30;
  const tOurs = Array.from({ length: 8 }, (_, i) =>
    scaleStart + i * (scaleEnd - scaleStart) / 7);
  const lOurs = tOurs.map((t, i) => `ours f${Math.round(t * FPS_30)}`);
  const size = move.size(P, tokens);
  const pngsOurs = tOurs.map(t => svgToPng(move.frame(t, d, P, tokens)));

  // Sheet dimensions
  const cols = tOurs.length;
  const GAP = 8, PAD = 16, ROW_GAP = 24, LABEL_H = 32, TOP_H = 48;
  const frameW = size.w, frameH = size.h;
  const sheetW = frameW * cols + GAP * (cols - 1) + PAD * 2;

  // Try to pick a ref — rahux has cursor travelling to button (closest to our effect)
  const refB64 = refRahuxB64 ?? refTurbanB64;
  const refLabel = refRahuxB64 ? 'REF: inc-motion-rahux (cursor-to-button)' : 'REF: inc-motion-turban (cursor-click)';

  // Load reference image for size inspection
  // We'll embed the reference image resized to sheetW
  const refRowH = Math.round(sheetW * 0.4); // keep ref at ~40% height of sheet width (tall strip)
  const ourRowH = frameH + LABEL_H;
  const totalH  = TOP_H + refRowH + ROW_GAP + ourRowH + PAD;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${totalH}">`;
  svg += `<rect width="${sheetW}" height="${totalH}" fill="#222222" rx="12"/>`;
  svg += `<text x="${sheetW/2}" y="${PAD + 20}" font-family="Inter" font-weight="800" font-size="18" fill="#FFFFFF" text-anchor="middle">Side-by-side: Reference vs select-resize ${styleId}</text>`;

  // Reference row
  if (refB64) {
    svg += `<image href="${refB64}" x="${PAD}" y="${TOP_H}" width="${sheetW - PAD*2}" height="${refRowH}" preserveAspectRatio="xMidYMid meet"/>`;
    svg += `<rect x="${PAD}" y="${TOP_H}" width="${sheetW - PAD*2}" height="${refRowH}" fill="none" stroke="#FF4444" stroke-width="2" rx="4"/>`;
    svg += `<text x="${PAD + 8}" y="${TOP_H + 20}" font-family="Inter" font-weight="700" font-size="14" fill="#FF4444">${esc(refLabel)}</text>`;
  }

  // Our strip row
  const ourY = TOP_H + refRowH + ROW_GAP;
  pngsOurs.forEach((png, i) => {
    const x = PAD + i * (frameW + GAP);
    const b64 = png.toString('base64');
    svg += `<rect x="${x}" y="${ourY}" width="${frameW}" height="${frameH}" fill="#333333"/>`;
    svg += `<image href="data:image/png;base64,${b64}" x="${x}" y="${ourY}" width="${frameW}" height="${frameH}"/>`;
    svg += `<rect x="${x}" y="${ourY}" width="${frameW}" height="${frameH}" fill="none" stroke="#44FF88" stroke-width="1.5" rx="2"/>`;
    svg += `<text x="${x + frameW/2}" y="${ourY + frameH + 18}" font-family="Inter" font-weight="400" font-size="11" fill="#AAFFCC" text-anchor="middle">${esc(lOurs[i])}</text>`;
  });
  svg += `<text x="${PAD + 8}" y="${ourY + 18}" font-family="Inter" font-weight="700" font-size="14" fill="#44FF88">OURS: select-resize ${styleId} (scale phase)</text>`;

  svg += '</svg>';
  const sbsSheet = svgToPng(svg);
  const sbsPath = path.join(OUT_DIR, `side-by-side-${styleId}.png`);
  fs.writeFileSync(sbsPath, sbsSheet);
  console.log(`  side-by-side-${styleId}.png  ${sbsSheet.length} bytes`);
}

console.log(`\nAll strips written to: ${OUT_DIR}`);
