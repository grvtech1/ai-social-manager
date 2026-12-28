// The loudness of his takes (levels.js), measured once and kept in memory: the plan of his edit is asked for after every cut, and each
// measuring is an FFmpeg run of seconds. A changed file, or another part of it left out, is measured again.
import fs from 'node:fs';
import { takeLevels } from './levels.js';

const MOST = 60; // measured takes kept (a take of a minute is 24 kB)
const kept = new Map(); // key -> the levels, or the promise of them: two askers at once share one run

/** takeLevels(), kept. The levels are shared: nobody may change them. */
export async function keptLevels(file, options = {}, measure = takeLevels) {
  const { size, mtimeMs } = fs.statSync(file, { throwIfNoEntry: false }) ?? {};
  const key = JSON.stringify([file, size, mtimeMs, options.exclude ?? []]);
  const levels = kept.get(key) ?? measure(file, options);
  kept.delete(key);
  kept.set(key, levels); // the newest use stands last
  for (const old of [...kept.keys()].slice(0, -MOST)) kept.delete(old);
  try {
    return await levels;
  } catch (err) {
    kept.delete(key);
    throw err;
  }
}
