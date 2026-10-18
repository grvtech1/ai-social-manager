// The critic's limits (config/critic.json): data, each block saying what set it. Read once per process.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config', 'critic.json');
const BLOCKS = ['loudness', 'wordEnds', 'transitions', 'broll', 'cover'];
let cached = null;

/** The limits: { loudness, wordEnds, transitions, broll, cover }. A missing block is an empty one (the code's defaults). */
export function criticConfig() {
  if (!cached) {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cached = Object.freeze(Object.fromEntries(BLOCKS.map((b) => [b, Object.freeze({ ...(raw[b] ?? {}) })])));
  }
  return cached;
}
