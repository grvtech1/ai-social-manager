// Generate review strips for VIBHA-FX-BATCH2 — crayon-write.
// Output: C:/Users/Gaurav/Documents/AI-PopUp-review/VIBHA-FX-BATCH2-nov04/crayon-write/
//
// Strips produced (3 styles unless noted):
//   <style>-contact-grey.png     contact sheet — 5 key frames at 30fps
//   <style>-entrance-grey.png    12-frame entrance strip (frames 0–11)
//   <style>-entrance-real.png    12-frame entrance strip on real face frame
//   <style>-writing-grey.png     writing phase: frames 1–8 (every 3rd frame)
//   <style>-underline-grey.png   underline draw phase: frames 27–34
//   <style>-hold-float-grey.png  shimmer/float hold: 8 frames at 30fps
//   <style>-exit-grey.png        exit phase: 6 frames
//   side-by-side.png             reference on top, ours below (blue style)
//
// Run from worktree root:
//   node --disable-warning=ExperimentalWarning scripts/gen-crayon-write-strips.mjs

import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { move } from '../src/moves/lib/crayon-write.js';
import { cardStyle } from '../src/media/card-style.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { fontPaths } from '../src/media/fonts.js';

const OUT = 'C:/Users/Gaurav/Documents/AI-PopUp-review/VIBHA-FX-BATCH2-nov04/crayon-write';
fs.mkdirSync(OUT, { recursive: true });

const STYLES = [
  { id: 'blue', tokens: styleTokens(cardStyle('blue')) },
  { id: 'pink', tokens: styleTokens(cardStyle('pink')) },
  { id: 'neo',  tokens: styleTokens(cardStyle('neo'))  },
];

const FPS    = 30;
const CLIP_D = 3.0;
const PARAMS = { text: 'PASSWORD' };
const BG     = '#7a7a7a';

// Spec timing constants (mirrors the move)
const WRITE_END_F     = 25;
const UNDERLINE_START = 27;
const UNDERLINE_END   = 34;
const CRAYON_EXIT_F   = Math.round(1.1 * FPS); // 33
const CRAYON_GONE_F   = Math.round(1.4 * FPS); // 42
const HOLD_START_F    = CRAYON_GONE_F + 1;

// Real face frame (for overlay-on-video strips)
const FACE_FRAME_PATH = 'C:/Users/Gaurav/Documents/AI-PopUp-review/196-VOICE-ai-bijli/look/frame-00-at-1.4s.png';
const REF_RAHUX_PATH  = 'C:/Users/Gaurav/Documents/AI-PopUp-work/references/_analysis/inc-motion-rahux.png';

// ── Resvg helpers ─────────────────────────────────────────────────────────────
const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const svgToPng   = (svg) => new Resvg(svg, RESVG_OPTS()).render().asPng();
const pngToBase64 = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Strip layout constants ─────────────────────────────────────────────────────
const GAP    = 8;
const PAD    = 14;
const LROW   = 32;
const BOT    = 18;
const FTITLE = 20;
const FSIZE  = 10;

function makeStrip(title, rows, bg = BG) {
  const maxH  = Math.max(...rows.flatMap((r) => r.frames.map((f) => f.size.h)));
  const maxN  = Math.max(...rows.map((r) => r.frames.length));
  const fw    = Math.max(...rows.flatMap((r) => r.frames.map((f) => f.size.w)));
  const sheetW = maxN * (fw + GAP) - GAP + PAD * 2 + 16;
  const rowH   = LROW + maxH + BOT;
  const sheetH = FTITLE + PAD + rows.length * rowH + PAD;
  const fg     = '#C8CDD8';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
  svg += `<rect width="${sheetW}" height="${sheetH}" fill="${bg}" rx="10"/>`;
  svg += `<text x="${sheetW / 2}" y="${PAD + 10}" font-family="Inter" font-weight="700"`;
  svg += ` font-size="${FSIZE + 1}" fill="${fg}" text-anchor="middle">${esc(title)}</text>`;

  rows.forEach(({ label, frames }, rIdx) => {
    const rowY = FTITLE + PAD + rIdx * rowH;
    // rotated row label on the left
    const lx = PAD + 4;
    const ly = rowY + LROW + maxH / 2;
    svg += `<text x="${lx}" y="${ly}" font-family="Inter" font-weight="600" font-size="9"`;
    svg += ` fill="${fg}" text-anchor="middle" transform="rotate(-90,${lx},${ly})">${esc(label)}</text>`;

    frames.forEach(({ svg: fSvg, size, caption }, fIdx) => {
      const fx = PAD + 16 + fIdx * (fw + GAP);
      const fy = rowY + LROW;
      const png = svgToPng(fSvg);
      svg += `<image href="${pngToBase64(png)}" x="${fx}" y="${fy}" width="${size.w}" height="${size.h}"/>`;
      svg += `<rect x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" fill="none" stroke="#555" stroke-width="1" rx="2" opacity="0.7"/>`;
      svg += `<text x="${fx + size.w / 2}" y="${rowY + LROW - 5}" font-family="Inter"`;
      svg += ` font-size="9" fill="${fg}" text-anchor="middle">${esc(caption)}</text>`;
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

function frameAt(f, tokens, params = PARAMS, d = CLIP_D) {
  const sz  = move.size(params, tokens);
  const t   = f / FPS;
  return { svg: move.frame(t, d, params, tokens), size: sz, caption: `f${f} ${t.toFixed(3)}s` };
}

function framesAt(fList, tokens, params = PARAMS, d = CLIP_D) {
  return fList.map((f) => frameAt(f, tokens, params, d));
}

// ── Contact sheet (5 key frames) ──────────────────────────────────────────────
console.log('Contact sheets...');
for (const { id, tokens } of STYLES) {
  const keyFrames = [
    0,                                    // entrance
    Math.round(WRITE_END_F / 2),          // mid-write (12)
    WRITE_END_F,                          // write complete (25)
    UNDERLINE_END,                        // underline done (34)
    CRAYON_GONE_F + 15,                   // hold/shimmer (57)
  ];
  const rows = [{ label: 'key frames', frames: framesAt(keyFrames, tokens) }];
  const strip = makeStrip(
    `crayon-write — contact sheet — ${id}  |  PASSWORD  |  30fps`,
    rows,
  );
  save(`${id}-contact-grey.png`, strip);
}

// ── 12-frame entrance strip (grey background) ─────────────────────────────────
console.log('Entrance strips (grey)...');
for (const { id, tokens } of STYLES) {
  const fList = Array.from({ length: 12 }, (_, i) => i);
  const rows = [{ label: 'entrance 0–11', frames: framesAt(fList, tokens) }];
  const strip = makeStrip(
    `crayon-write — entrance 12f — ${id}  |  opacity 0→1, writing starts`,
    rows,
  );
  save(`${id}-entrance-grey.png`, strip);
}

// ── 12-frame entrance strip (real face frame background) ─────────────────────
console.log('Entrance strips (real frame)...');
if (fs.existsSync(FACE_FRAME_PATH)) {
  const faceBuf = fs.readFileSync(FACE_FRAME_PATH);
  const faceB64 = pngToBase64(faceBuf);

  for (const { id, tokens } of STYLES) {
    const sz   = move.size(PARAMS, tokens);
    const fList = Array.from({ length: 12 }, (_, i) => i);
    const frames = fList.map((f) => ({
      svg:     move.frame(f / FPS, CLIP_D, PARAMS, tokens),
      size:    sz,
      caption: `f${f}`,
    }));

    // Build a strip with the face frame behind each move frame
    const fw = sz.w;
    const fh = sz.h;
    const sheetW = fList.length * (fw + GAP) - GAP + PAD * 2 + 16;
    const sheetH = FTITLE + PAD + LROW + fh + BOT + PAD;
    const fg = '#C8CDD8';

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetW}" height="${sheetH}">`;
    svg += `<rect width="${sheetW}" height="${sheetH}" fill="${BG}" rx="10"/>`;
    svg += `<text x="${sheetW / 2}" y="${PAD + 10}" font-family="Inter" font-weight="700"`;
    svg += ` font-size="11" fill="${fg}" text-anchor="middle">`;
    svg += esc(`crayon-write — entrance on real frame — ${id}`);
    svg += `</text>`;

    frames.forEach(({ svg: fSvg, size, caption }, fIdx) => {
      const fx = PAD + 16 + fIdx * (fw + GAP);
      const fy = FTITLE + PAD + LROW;
      // face frame behind
      svg += `<image href="${faceB64}" x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" preserveAspectRatio="xMidYMid slice"/>`;
      // move overlay
      const movePng = svgToPng(fSvg);
      svg += `<image href="${pngToBase64(movePng)}" x="${fx}" y="${fy}" width="${size.w}" height="${size.h}"/>`;
      svg += `<rect x="${fx}" y="${fy}" width="${size.w}" height="${size.h}" fill="none" stroke="#555" stroke-width="1" rx="2" opacity="0.7"/>`;
      svg += `<text x="${fx + size.w / 2}" y="${FTITLE + PAD + LROW - 5}"`;
      svg += ` font-family="Inter" font-size="9" fill="${fg}" text-anchor="middle">${esc(caption)}</text>`;
    });
    svg += '</svg>';
    save(`${id}-entrance-real.png`, svgToPng(svg) && svg);
  }
} else {
  console.log('  (no real frame found — skipping real-frame entrance strips)');
}

// ── Writing phase (spec event 1) ──────────────────────────────────────────────
console.log('Writing phase strips...');
for (const { id, tokens } of STYLES) {
  // Every 3rd frame during writing (1,4,7,10,13,16,19,22,25) — 9 frames
  const fList = [1, 4, 7, 10, 13, 16, 19, 22, 25];
  const rows = [{ label: 'writing f1–25', frames: framesAt(fList, tokens) }];
  const strip = makeStrip(
    `crayon-write — WRITING phase — ${id}  |  left-to-right reveal, crayon tip follows edge`,
    rows,
  );
  save(`${id}-writing-grey.png`, strip);
}

// ── Underline draw (spec event 2) ─────────────────────────────────────────────
console.log('Underline strips...');
for (const { id, tokens } of STYLES) {
  const fList = [26, 27, 28, 29, 30, 31, 32, 33, 34];
  const rows = [{ label: 'underline f27–34', frames: framesAt(fList, tokens) }];
  const strip = makeStrip(
    `crayon-write — UNDERLINE draw — ${id}  |  drawn 6%→94% word width, wobble, slope`,
    rows,
  );
  save(`${id}-underline-grey.png`, strip);
}

// ── Hold / shimmer / float (spec event 3 / quality bar 7) ─────────────────────
console.log('Hold/shimmer strips...');
for (const { id, tokens } of STYLES) {
  // 8 frames starting at HOLD_START, 1 frame apart
  const fList = Array.from({ length: 8 }, (_, i) => HOLD_START_F + i);
  const rows = [{ label: 'hold shimmer', frames: framesAt(fList, tokens, PARAMS, 3.5) }];
  const strip = makeStrip(
    `crayon-write — HOLD (shimmer+float) — ${id}  |  never frozen, continuous micro-motion`,
    rows,
  );
  save(`${id}-hold-float-grey.png`, strip);
}

// ── Crayon exit (spec event 4) ────────────────────────────────────────────────
console.log('Exit (crayon) strips...');
for (const { id, tokens } of STYLES) {
  const fList = [CRAYON_EXIT_F, CRAYON_EXIT_F + 2, CRAYON_EXIT_F + 4,
                 CRAYON_EXIT_F + 6, CRAYON_GONE_F, CRAYON_GONE_F + 2];
  const rows = [{ label: 'crayon exit', frames: framesAt(fList, tokens) }];
  const strip = makeStrip(
    `crayon-write — CRAYON EXIT — ${id}  |  slides lower-right, settle easing, gone by f${CRAYON_GONE_F}`,
    rows,
  );
  save(`${id}-exit-grey.png`, strip);
}

// ── Side-by-side: reference rahux vs ours (blue) ──────────────────────────────
console.log('Side-by-side...');
{
  const { tokens } = STYLES[0]; // blue
  const sz = move.size(PARAMS, tokens);

  // Reference image (rahux) on top
  const refExists = fs.existsSync(REF_RAHUX_PATH);
  const refH = 200; // fixed display height for the reference
  const refW = sz.w;

  // Our best 5 frames: mid-write, write-done, underline-done, hold, exit
  const ourFrames = [
    Math.round(WRITE_END_F / 2), WRITE_END_F, UNDERLINE_END,
    HOLD_START_F, CRAYON_EXIT_F,
  ].map((f) => {
    const t = f / FPS;
    const png = svgToPng(move.frame(t, CLIP_D, PARAMS, tokens));
    return { png, f };
  });

  const stripW = ourFrames.length * (sz.w + GAP) - GAP + PAD * 2;
  const refSectionH = refExists ? refH + PAD + 24 : 0;
  const stripH = refSectionH + PAD + 24 + sz.h + PAD;
  const fg = '#C8CDD8';

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${stripW}" height="${stripH}">`;
  svg += `<rect width="${stripW}" height="${stripH}" fill="${BG}" rx="10"/>`;

  // Reference section
  if (refExists) {
    const refBuf = fs.readFileSync(REF_RAHUX_PATH);
    svg += `<text x="${stripW / 2}" y="${PAD + 12}" font-family="Inter" font-weight="700"`;
    svg += ` font-size="11" fill="${fg}" text-anchor="middle">REFERENCE — inc-motion-rahux (static marks only)</text>`;
    svg += `<image href="${pngToBase64(refBuf)}" x="${PAD}" y="${PAD + 20}"`;
    svg += ` width="${stripW - PAD * 2}" height="${refH}" preserveAspectRatio="xMidYMid meet"/>`;
  }

  // Our frames section
  const ourY = refSectionH + PAD;
  svg += `<text x="${stripW / 2}" y="${ourY + 12}" font-family="Inter" font-weight="700"`;
  svg += ` font-size="11" fill="${fg}" text-anchor="middle">OURS — crayon-write  (animated reveal, draw-on underline, shimmer hold)</text>`;

  ourFrames.forEach(({ png, f }, i) => {
    const fx = PAD + i * (sz.w + GAP);
    const fy = ourY + 20;
    svg += `<image href="${pngToBase64(png)}" x="${fx}" y="${fy}" width="${sz.w}" height="${sz.h}"/>`;
    svg += `<rect x="${fx}" y="${fy}" width="${sz.w}" height="${sz.h}" fill="none" stroke="#555" stroke-width="1" rx="2" opacity="0.7"/>`;
    svg += `<text x="${fx + sz.w / 2}" y="${fy - 5}" font-family="Inter" font-size="9"`;
    svg += ` fill="${fg}" text-anchor="middle">f${f} ${(f / FPS).toFixed(3)}s</text>`;
  });

  svg += '</svg>';
  save('side-by-side.png', svg);
}

console.log('Done. Strips written to', OUT);
