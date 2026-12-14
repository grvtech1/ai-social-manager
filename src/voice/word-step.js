// A ZONOS run's spelling step: the dictionary first, then (only for the words it lacks) the current free provider.
// A provider that fails, or answers something that cannot be trusted, stops the run with the word list: never a guess.
import { AppError } from '../core/errors.js';
import { resolveUnits, saveWords } from './dictionary.js';
import { transliterateWords } from './transliterate.js';

/** The run cannot go on until these words are spelled. `words`: [{ key, word, times, firstLine }]; `cause`: why the provider did not do it. */
export class NeedsWordsError extends AppError {
  constructor(unknown, cause = null) {
    super('needs_words', `needs words: ${unknown.length} word${unknown.length === 1 ? '' : 's'} need their Hindi spelling`, { status: 409 });
    this.name = 'NeedsWordsError';
    this.words = unknown.map(({ key, word, uses, firstLine }) => ({ key, word, times: uses, firstLine }));
    this.cause = cause;
  }
}

/** units -> units with tokens ({dev, rom}), or a NeedsWordsError. Words the provider spells are kept as 'ai' rows for the next run. */
export async function spellUnits(db, units, { engine, call }) {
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
