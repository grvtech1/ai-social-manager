// IndicF5 vocab guard: every Devanagari character the model synthesises must be in the official
// IndicF5 vocab (voice-argon/v107/vocab.txt, copied to indicf5-vocab.txt). Characters outside the
// vocab produce silence or noise in the generated audio.
// Nukta decomposition: U+0958–U+095F have canonical NFD decompositions into base + U+093C (combining
// nukta), which is the form the vocab holds. All other characters are checked as-is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import unicodedata from 'node:util'; // for normalisation we use String methods directly

const here = path.dirname(fileURLToPath(import.meta.url));
const VOCAB_FILE = path.join(here, 'indicf5-vocab.txt');

/** Lazy-loaded set of characters in the official IndicF5 vocab. */
let _vocab = null;
function vocab() {
  if (!_vocab) {
    const raw = fs.readFileSync(VOCAB_FILE, 'utf8');
    // Each line is one vocab entry; the first line may be a space (the model uses it as a token).
    _vocab = new Set(raw.split('\n').map((l) => l.replace(/\r$/, '')));
  }
  return _vocab;
}

/**
 * Decompose nukta-precomposed Devanagari codepoints (U+0958–U+095F) to base + combining nukta
 * (U+093C), which is how the official vocab stores them. All other characters pass through.
 */
export function decomposeNukta(text) {
  return text
    .split('')
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if (cp >= 0x0958 && cp <= 0x095f) {
        // NFD gives us base + combining nukta for these codepoints.
        return ch.normalize('NFD');
      }
      return ch;
    })
    .join('');
}

/**
 * Check every character of `text` against the IndicF5 vocab (after nukta decomposition).
 * Returns `{ ok: boolean, missing: string[] }`.
 */
export function checkVocab(text) {
  const prepared = decomposeNukta(text);
  const v = vocab();
  const missing = [...new Set(prepared.split('').filter((ch) => ch !== '' && !v.has(ch)))];
  return { ok: missing.length === 0, missing };
}
