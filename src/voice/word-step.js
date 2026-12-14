// A ZONOS run's spelling step: the dictionary first, then (only for the words it lacks) the current free provider.
// A provider that fails, or answers something that cannot be trusted, stops the run with the word list: never a guess.
import { AppError } from '../core/errors.js';
import { resolveUnits, saveWords } from './dictionary.js';
import { importSeed } from './dictionary-seed.js';
import { segmentUnits } from './segment-units.js';
import { transliterateWords } from './transliterate.js';

/** What the stop-and-ask list shows of an unknown word: { key, word, times, firstLine, tooLong? }. */
const listed = (unknown) => unknown.map(({ key, word, uses, firstLine, tooLong }) => ({ key, word, times: uses, firstLine, ...(tooLong ? { tooLong: true } : {}) }));

/** The run cannot go on until these words are spelled. `words`: the list; `cause`: why the provider did not do it. */
export class NeedsWordsError extends AppError {
  constructor(unknown, cause = null) {
    super('needs_words', `needs words: ${unknown.length} word${unknown.length === 1 ? '' : 's'} need their Hindi spelling`, { status: 409 });
    this.name = 'NeedsWordsError';
    this.words = listed(unknown);
    this.cause = cause;
  }
}

/** The words of this script the dictionary lacks (the list a run would stop on) and those with two readings. Reads only. */
export function pendingWords(db, pkg, engine = 'zonos') {
  const scenes = (pkg?.scenes ?? []).filter((s) => s.narration);
  const { unknown, report } = resolveUnits(db, segmentUnits(scenes), engine);
  return { words: listed(unknown), twoReadings: report.twoReadings };
}

/** The seed file's words go in first (when there is a file); a seed that cannot be read is logged and the run goes on with the table it has. */
function loadSeed(db, seedFile, log) {
  if (!seedFile) return;
  try {
    const { imported, dropped, invalid, thin = [] } = importSeed(db, seedFile);
    if (imported || dropped.length || invalid.length) log(`Voice dictionary seed: ${imported} new, ${dropped.length} left out (spellings disagree: ${dropped.map((d) => d.key).join(', ')}), ${invalid.length} refused (letters the voice lacks), ${thin.length} left out (seen once)`);
  } catch (err) {
    log(`Voice dictionary seed not used: ${err.message}`, null, 'warn');
  }
}

/** Ask the provider for these words (never a too-long one). Good rows are saved as 'ai'; returns the refusals as an Error, or null. */
async function askProvider(db, words, engine, call) {
  if (!words.length) return null;
  const { spelled, refused } = await transliterateWords(words.map((w) => w.key), { call });
  saveWords(db, spelled.map(({ word, dev }) => ({ word, dev, engine })), 'ai');
  return refused.length ? new Error(`The helper's answer was refused for: ${refused.map((r) => `${r.word} (${r.code})`).join(', ')}`) : null;
}

/** units -> units with tokens ({dev, rom}), or a NeedsWordsError. Words the provider spells are kept as 'ai' rows for the next run. */
export async function spellUnits(db, units, { engine, call, seedFile = null, log = () => {} }) {
  loadSeed(db, seedFile, log);
  const first = resolveUnits(db, units, engine);
  if (first.units) return first.units;
  let cause = null;
  try {
    cause = await askProvider(db, first.unknown.filter((w) => !w.tooLong), engine, call);
  } catch (err) {
    throw new NeedsWordsError(first.unknown, err);
  }
  const second = resolveUnits(db, units, engine);
  if (!second.units) throw new NeedsWordsError(second.unknown, cause);
  return second.units;
}
