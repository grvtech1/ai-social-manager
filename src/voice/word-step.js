// A ZONOS run's spelling step: the dictionary first, then (only for the words it lacks) the current free provider.
// A provider that fails, or answers something that cannot be trusted, stops the run with the word list: never a guess.
import { AppError } from '../core/errors.js';
import { resolveUnits, saveWords } from './dictionary.js';
import { importSeed } from './dictionary-seed.js';
import { segmentUnits } from './segment-units.js';
import { transliterateWords } from './transliterate.js';

/** What the stop-and-ask list shows of an unknown word: { key, word, times, firstLine }. */
const listed = (unknown) => unknown.map(({ key, word, uses, firstLine }) => ({ key, word, times: uses, firstLine }));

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
    const { imported, dropped, invalid } = importSeed(db, seedFile);
    if (imported || dropped.length || invalid.length) log(`Voice dictionary seed: ${imported} new, ${dropped.length} left out (spellings disagree: ${dropped.map((d) => d.key).join(', ')}), ${invalid.length} refused (letters the voice lacks)`);
  } catch (err) {
    log(`Voice dictionary seed not used: ${err.message}`, null, 'warn');
  }
}

/** units -> units with tokens ({dev, rom}), or a NeedsWordsError. Words the provider spells are kept as 'ai' rows for the next run. */
export async function spellUnits(db, units, { engine, call, seedFile = null, log = () => {} }) {
  loadSeed(db, seedFile, log);
  const first = resolveUnits(db, units, engine);
  if (first.units) return first.units;
  try {
    const spelled = await transliterateWords(first.unknown.map((w) => w.key), { call });
    saveWords(db, spelled.map(({ word, dev }) => ({ word, dev, engine })), 'ai');
  } catch (err) {
    throw new NeedsWordsError(first.unknown, err);
  }
  const second = resolveUnits(db, units, engine);
  if (!second.units) throw new NeedsWordsError(second.unknown);
  return second.units;
}
