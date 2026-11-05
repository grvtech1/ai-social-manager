// Side-by-side comparison: closest reference entrance strip on top, apple-toggles below.
// Run: node --disable-warning=ExperimentalWarning scripts/gen-at-sidebyside.mjs <reviewDir>
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { fontPaths } from '../src/media/fonts.js';

const REVIEW = process.argv[2];
if (!REVIEW) { console.error('Usage: node gen-at-sidebyside.mjs <reviewDir>'); process.exit(1); }

const RESVG_OPTS = () => ({
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
});
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Use checklist-blue-entrance-grey as the closest reference (multi-item card entrance, grey bg)
const refPath = path.join(REVIEW, 'checklist-blue-entrance-grey.png');
const ourPath = path.join(REVIEW, 'apple-toggles-blue-entrance-grey.png');

if (!fs.existsSync(refPath)) { console.error(`Reference not found: ${refPath}`); process.exit(1); }
if (!fs.existsSync(ourPath)) { console.error(`Ours not found: ${ourPath}`); process.exit(1); }

const refPng = fs.readFileSync(refPath);
const ourPng = fs.readFileSync(ourPath);

// Use Resvg to get PNG dimensions by rendering a probe SVG
function pngDims(buf) {
  // PNG header: width at bytes 16-19, height at 20-23 (big-endian)
  return {
    w: buf.readUInt32BE(16),
    h: buf.readUInt32BE(20),
  };
}

const refDims = pngDims(refPng);
const ourDims = pngDims(ourPng);

const LABEL_H = 32;
const GAP     = 16;
const PAD     = 20;
const BG      = '#1A1F36';
const FG      = '#DDE1EA';
const ACCENT  = '#5B6EF5';

// Scale ours to match ref width if needed (uniform scale)
const scale = refDims.w / ourDims.w;
const ourW2 = Math.round(ourDims.w * scale);
const ourH2 = Math.round(ourDims.h * scale);

const totalW = refDims.w + PAD * 2;
const totalH = LABEL_H + refDims.h + GAP + LABEL_H + ourH2 + PAD * 2;

const refB64 = refPng.toString('base64');
const ourB64 = ourPng.toString('base64');

let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}">`;
svg += `<rect width="${totalW}" height="${totalH}" fill="${BG}" rx="14"/>`;

// Ref row
const refY = PAD;
svg += `<text x="${PAD}" y="${refY + 22}" font-family="Inter" font-weight="700" font-size="16" fill="${ACCENT}">REF checklist entrance (blue-grey, 12f @ 20fps)</text>`;
svg += `<image href="data:image/png;base64,${refB64}" x="${PAD}" y="${refY + LABEL_H}" width="${refDims.w}" height="${refDims.h}"/>`;

// Ours row
const ourY = refY + LABEL_H + refDims.h + GAP;
svg += `<text x="${PAD}" y="${ourY + 22}" font-family="Inter" font-weight="700" font-size="16" fill="${ACCENT}">OURS apple-toggles entrance (blue-grey, 12f @ 20fps)</text>`;
svg += `<image href="data:image/png;base64,${ourB64}" x="${PAD}" y="${ourY + LABEL_H}" width="${ourW2}" height="${ourH2}"/>`;

svg += '</svg>';

const outPng = new Resvg(svg, RESVG_OPTS()).render().asPng();
const outPath = path.join(REVIEW, 'apple-toggles-sidebyside.png');
fs.writeFileSync(outPath, outPng);
console.log(`Wrote ${outPath}  (${totalW}x${totalH})`);
