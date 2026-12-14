// Imports the seed file (built by scripts/build-voice-seed.mjs, kept in the data folder) into voice_words as 'seed' rows.
// Every spelling is checked against the voice vocab; a key with two spellings and no 80% majority is dropped and listed,
// never picked. A key seen only once is not trusted (one aligned pair can be a slip): it is left out and goes to the provider.
// The numbers 0 to 100 are never seed rows: they always come from the fixed table. Safe to run again: a row that exists (his, the provider's or an earlier seed's) is never overwritten.
import fs from 'node:fs';
import { AppError } from '../core/errors.js';
import { checkVocab } from './vocab-check.js';
import { MAX_DEV_LENGTH, MAX_WORD_LENGTH, saveWords, wordKey } from './dictionary.js';
import { numberWord } from './numbers-hi.js';

export const MAJORITY = 0.8;
export const MIN_SEEN = 2; // a key needs this many aligned observations (all spellings together)
const DANDA = /[।॥]/g;

function readSeed(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new AppError('seed_unreadable', `The seed file could not be read: ${err.message}`);
  }
  let seed;
  try { seed = JSON.parse(text); } catch { throw new AppError('seed_unreadable', 'The seed file is not valid JSON'); }
  if (!Array.isArray(seed?.pairs)) throw new AppError('seed_unreadable', 'The seed file has no list of pairs');
  return seed.pairs;
}

/** One pair -> { row } to keep, { dropped } (spellings disagree), { invalid } (letters the voice lacks), { thin } (seen once), or { number } (the table has it). */
function judge({ rom, devs }) {
  const key = wordKey(rom);
  if (numberWord(key)) return { number: key };
  const counts = new Map();
  for (const [dev, n] of Array.isArray(devs) ? devs : []) {
    const spoken = String(dev).replace(DANDA, '').trim();
    if (spoken && Number.isFinite(n)) counts.set(spoken, (counts.get(spoken) ?? 0) + n);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  if (!key || key.length > MAX_WORD_LENGTH || !ranked.length) return { invalid: { key: key || String(rom), missing: [] } };
  const total = ranked.reduce((s, [, n]) => s + n, 0);
  if (ranked.length > 1 && ranked[0][1] / total < MAJORITY) return { dropped: { key, spellings: ranked.map(([dev, n]) => `${dev} ${n}`) } };
  const [dev] = ranked[0];
  const { ok, missing } = checkVocab(dev);
  if (!ok || dev.length > MAX_DEV_LENGTH) return { invalid: { key, missing } };
  if (total < MIN_SEEN) return { thin: key };
  return { row: { word: key, dev, engine: 'any' } };
}

/** { imported, dropped: [{ key, spellings }], invalid: [{ key, missing }], thin: [key], numbers: [key] }, or { missing: true } when there is no seed file. */
export function importSeed(db, file) {
  const pairs = readSeed(file);
  if (!pairs) return { imported: 0, dropped: [], invalid: [], thin: [], numbers: [], missing: true };
  const judged = pairs.map(judge);
  const before = db.get("SELECT COUNT(*) AS n FROM voice_words WHERE source = 'seed'").n;
  saveWords(db, judged.flatMap((j) => (j.row ? [j.row] : [])), 'seed');
  const after = db.get("SELECT COUNT(*) AS n FROM voice_words WHERE source = 'seed'").n;
  return {
    imported: after - before,
    dropped: judged.flatMap((j) => (j.dropped ? [j.dropped] : [])),
    invalid: judged.flatMap((j) => (j.invalid ? [j.invalid] : [])),
    thin: judged.flatMap((j) => (j.thin ? [j.thin] : [])),
    numbers: judged.flatMap((j) => (j.number ? [j.number] : [])),
  };
}
