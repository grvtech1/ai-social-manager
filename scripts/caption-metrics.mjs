// Writes public/v5/features/edit/capfx/metrics.js from the caption font: how far each letter moves the pen. The moving caption looks place every
// word by itself, in the video and on the player, so both need the same widths; the browser cannot read the font file. libass draws these captions
// without pair kerning, so a width is the sum of the advances (measured: within 1 px). Run again when the font file changes:
//   node scripts/caption-metrics.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import opentype from 'opentype.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const FONT = path.join(ROOT, 'assets', 'fonts', 'Inter_800ExtraBold.ttf');
export const TABLE = path.join(ROOT, 'public', 'v5', 'features', 'edit', 'capfx', 'metrics.js');

/** Latin letters and signs, then the punctuation, money signs and arrows a caption may carry. */
const RANGES = [[0x20, 0x7e], [0xa0, 0x17f], [0x2010, 0x2027], [0x20a0, 0x20bf], [0x2122, 0x2122], [0x2190, 0x2193], [0x2212, 0x2212]];

export function tableSource(file = FONT) {
  const bytes = fs.readFileSync(file);
  const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const { usWinAscent: ascent, usWinDescent: descent, sCapHeight: cap, sxHeight: x } = font.tables.os2;
  const runs = [];
  for (const [from, to] of RANGES) {
    for (let code = from; code <= to; code += 1) {
      const glyph = font.charToGlyph(String.fromCodePoint(code));
      if (!glyph || !glyph.index) continue; // no glyph: the width of the missing-letter box stands for it, as in src/media/fonts.js
      const last = runs.at(-1);
      if (last && last[0] + last[1].length === code) last[1].push(glyph.advanceWidth);
      else runs.push([code, [glyph.advanceWidth]]);
    }
  }
  const rows = runs.map(([from, widths]) => `  [${from}, [${widths.join(', ')}]],`).join('\n');
  return `// Written by scripts/caption-metrics.mjs from assets/fonts/Inter_800ExtraBold.ttf (the caption font, SIL Open Font License). Do not edit by hand.
export const FONT_UNITS = Object.freeze({ em: ${font.unitsPerEm}, ascent: ${ascent}, descent: ${descent}, cap: ${cap}, x: ${x}, missing: ${font.glyphs.get(0).advanceWidth} });
/** [first code point, the advance of it and of each that follows] */
export const ADVANCE_RUNS = Object.freeze([
${rows}
]);
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fs.mkdirSync(path.dirname(TABLE), { recursive: true });
  fs.writeFileSync(TABLE, tableSource());
  console.log(`written: ${path.relative(ROOT, TABLE)}`);
}
