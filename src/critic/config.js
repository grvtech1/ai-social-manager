// The critic's limits (config/critic.json): data, each block saying what set it. Read once per process.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config', 'critic.json');
// Every block the checks read. (`story` was missing until 19 Oct 2026, so its limit in critic.json went unread; the
// code's default happened to match it.) Bundle 2 adds firstWord, firstFrameMotion, staticStretch.
export const BLOCKS = Object.freeze(['loudness', 'wordEnds', 'transitions', 'broll', 'story', 'cover', 'firstWord', 'firstFrameMotion', 'staticStretch']);
let cached = null;

/** The limits: { loudness, wordEnds, transitions, broll, story, cover }. A missing block is an empty one (the code's defaults). */
export function criticConfig() {
  if (!cached) {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cached = Object.freeze(Object.fromEntries(BLOCKS.map((b) => [b, Object.freeze({ ...(raw[b] ?? {}) })])));
  }
  return cached;
}
