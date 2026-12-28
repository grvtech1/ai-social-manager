// Bundled fonts (Inter and Noto Sans Devanagari: OFL; Roboto Mono for code: Apache 2.0) and text
// measurement for layout.
// Widths are summed from glyph advances (no shaping), which slightly over-estimates
// Devanagari conjuncts — the safe direction for avoiding clipped text.
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';
import { paths } from '../config.js';

export const FONT_FILES = Object.freeze({
  'latin-400': 'Inter_400Regular.ttf',
  'latin-600': 'Inter_600SemiBold.ttf',
  'latin-700': 'Inter_700Bold.ttf',
  'latin-800': 'Inter_800ExtraBold.ttf',
  'deva-400': 'NotoSansDevanagari_400Regular.ttf',
  'deva-700': 'NotoSansDevanagari_700Bold.ttf',
  'mono-400': 'RobotoMono_400Regular.ttf',
  'mono-700': 'RobotoMono_700Bold.ttf',
  'serif-400i': 'InstrumentSerif_400Italic.ttf',
});

export const FONT_ASSETS = Object.freeze([
  { name: 'Inter', license: 'SIL Open Font License 1.1', file: 'OFL-Inter.txt', attribution: 'Inter by Rasmus Andersson (via @expo-google-fonts/inter)' },
  { name: 'Noto Sans Devanagari', license: 'SIL Open Font License 1.1', file: 'OFL-NotoSansDevanagari.txt', attribution: 'Noto Sans Devanagari by Google (via @expo-google-fonts/noto-sans-devanagari)' },
  { name: 'Roboto Mono', license: 'Apache License 2.0', file: 'LICENSE-RobotoMono-Apache-2.0.txt', attribution: 'Roboto Mono, Copyright 2015 The Roboto Mono Project Authors (github.com/googlefonts/robotomono)' },
  { name: 'Instrument Serif', license: 'SIL Open Font License 1.1', file: 'OFL-InstrumentSerif.txt', attribution: 'Instrument Serif by Nadine Chahine / Instrument (github.com/Instrument/instrument-serif)' },
]);

export function fontPaths() {
  return Object.values(FONT_FILES).map((f) => path.join(paths.fonts, f));
}

const loaded = new Map();
function font(key) {
  if (!loaded.has(key)) {
    const buf = fs.readFileSync(path.join(paths.fonts, FONT_FILES[key]));
    loaded.set(key, opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
  }
  return loaded.get(key);
}

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ]/;
const nearestWeight = (w) => (w >= 750 ? 800 : w >= 650 ? 700 : w >= 550 ? 600 : 400);

export function measure(text, size, weight = 700) {
  const w = nearestWeight(weight);
  let units = 0;
  for (const ch of String(text)) {
    const f = DEVANAGARI.test(ch) ? font(w >= 650 ? 'deva-700' : 'deva-400') : font(`latin-${w}`);
    const glyph = f.charToGlyph(ch);
    units += (glyph?.advanceWidth ?? f.unitsPerEm * 0.6) / f.unitsPerEm;
  }
  return units * size;
}

/**
 * Measure text width using Instrument Serif Italic glyph advances.
 * Used by buildKineticAss to check key-word overflow at serifScale.
 */
export function measureSerif(text, size) {
  const f = font('serif-400i');
  let units = 0;
  for (const ch of String(text)) {
    const glyph = f.charToGlyph(ch);
    units += (glyph?.advanceWidth ?? f.unitsPerEm * 0.6) / f.unitsPerEm;
  }
  return units * size;
}

/** Greedy word wrap. Returns lines plus whether the text could not fit in maxLines. */
export function wrapText(text, { size, weight = 700, maxWidth, maxLines = 99 }) {
  const paragraphs = String(text ?? '').split('\n');
  const lines = [];
  let overflow = false;
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, size, weight) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (measure(word, size, weight) > maxWidth) overflow = true; // single word wider than the box
      line = word;
    }
    lines.push(line);
  }
  if (lines.length > maxLines) overflow = true;
  return { lines: lines.slice(0, maxLines), overflow };
}

/** The lines of a title broken again where they come out most even, so that no short word is left alone: the same words on as many lines. */
export function evenLines(lines, { size, weight = 700 }) {
  const words = lines.join(' ').split(' ');
  const best = (from, left) => {
    if (left === 1) {
      const rest = words.slice(from).join(' ');
      return { lines: [rest], widest: measure(rest, size, weight) };
    }
    return words.slice(from, words.length - left + 1).map((_, k) => {
      const [line, after] = [words.slice(from, from + k + 1).join(' '), best(from + k + 1, left - 1)];
      return { lines: [line, ...after.lines], widest: Math.max(measure(line, size, weight), after.widest) };
    }).reduce((a, b) => (b.widest < a.widest ? b : a));
  };
  return best(0, lines.length).lines;
}

/** Largest font size (stepping down) at which the text fits; reports overflow at minSize. */
export function fitText(text, { maxSize, minSize, weight = 700, maxWidth, maxLines }) {
  for (let size = maxSize; size >= minSize; size -= 2) {
    const r = wrapText(text, { size, weight, maxWidth, maxLines });
    if (!r.overflow) return { size, lines: r.lines, overflow: false };
  }
  const r = wrapText(text, { size: minSize, weight, maxWidth, maxLines });
  return { size: minSize, lines: r.lines, overflow: r.overflow };
}

export function hasDevanagari(text) {
  return DEVANAGARI.test(String(text ?? ''));
}
