// The word dictionary for voice runs: a script word (Roman) -> how it is spoken (Hindi letters), kept in voice_words.
// A word is looked up by (key, engine) and then (key, 'any'); the numbers 0 to 100 come from a fixed table. A word
// that is in neither is "unknown": it is asked for once (provider or owner), never guessed.
import { AppError } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { checkVocab } from './vocab-check.js';
import { numberWord } from './numbers-hi.js';

export const MAX_WORD_LENGTH = 40;
export const MAX_DEV_LENGTH = 60;
const CHUNK = 400;
// A letter, a mark of a Hindi letter, a digit, or a symbol that changes what is said (100%, $5, & alone) belongs to the word.
const KEEP = /[\p{L}\p{M}\p{N}%$₹€£+&=@#]/u;
const SOURCE_STATUS = Object.freeze({ seed: 'confirmed', owner: 'confirmed', ai: 'proposed' });

/** "(Mamba)," -> { lead: '(', core: 'Mamba', trail: '),' }: the marks around a word, and the word. */
export function splitWord(word) {
  const chars = [...String(word ?? '')];
  const first = chars.findIndex((c) => KEEP.test(c));
  if (first < 0) return { lead: chars.join(''), core: '', trail: '' };
  const last = chars.findLastIndex((c) => KEEP.test(c));
  return { lead: chars.slice(0, first).join(''), core: chars.slice(first, last + 1).join(''), trail: chars.slice(last + 1).join('') };
}

/** The dictionary key of a script word: lower-case, edge marks removed ('' when nothing is left). */
export const wordKey = (word) => splitWord(word).core.toLowerCase();

/** The words of a script text in order, as written, each with its key; marks alone are no words. */
export const scriptWords = (text) => String(text ?? '').split(/\s+/).map((word) => ({ word, key: wordKey(word) })).filter((w) => w.key);

/** key -> { dev, readings } for the keys that have a row: the engine's own row first, else the 'any' row. */
export function lookupWords(db, keys, engine) {
  const found = new Map();
  const list = [...new Set(keys)];
  for (let i = 0; i < list.length; i += CHUNK) {
    const part = list.slice(i, i + CHUNK);
    const marks = part.map(() => '?').join(', ');
    const hits = db.all(`SELECT rom_key, engine, dev, readings FROM voice_words WHERE rom_key IN (${marks}) AND engine IN (?, 'any')`, ...part, engine);
    for (const r of hits) {
      const had = found.get(r.rom_key);
      if (!had || (had.engine === 'any' && r.engine !== 'any')) found.set(r.rom_key, { dev: r.dev, readings: r.readings, engine: r.engine });
    }
  }
  return found;
}

/**
 * Fill every unit's tokens ({dev, rom}: one per script word, in order, `rom` as written) from the table.
 * Returns { units, unknown, report }. `units` is null while any word is unknown: a unit is never half made.
 * `unknown`: [{ key, word, uses, unitIds, firstLine, tooLong }] once per word (`tooLong`: the key is over the cap, so it can never be saved), in the order they first appear.
 * `report.twoReadings`: [{ key, word }] for words whose row says it can be read two ways (filled, never switched).
 */
export function resolveUnits(db, units, engine) {
  const lists = units.map((u) => scriptWords(u.text));
  const found = lookupWords(db, lists.flat().map((w) => w.key), engine);
  const unknown = new Map();
  const twoReadings = new Map();
  const made = units.map((u, at) => ({
    ...u,
    tokens: lists[at].flatMap(({ word, key }) => {
      const row = found.get(key);
      const dev = numberWord(key) ?? row?.dev; // the fixed table wins over any row for 0 to 100
      if (row?.readings > 1 && !twoReadings.has(key)) twoReadings.set(key, { key, word: splitWord(word).core });
      if (dev) return [{ dev, rom: word }];
      const seen = unknown.get(key) ?? { key, word: splitWord(word).core, uses: 0, unitIds: [], firstLine: at + 1, tooLong: key.length > MAX_WORD_LENGTH };
      if (!seen.unitIds.includes(u.id)) seen.unitIds.push(u.id);
      unknown.set(key, { ...seen, uses: seen.uses + 1 });
      return [];
    }),
  }));
  return { units: unknown.size ? null : made, unknown: [...unknown.values()], report: { twoReadings: [...twoReadings.values()] } };
}

const bad = (code, message, details = null) => new AppError(code, message, { status: 400, details });

/** One row, checked: { key, dev, engine, readings }. Throws a 400 that names the problem. */
function cleanRow({ word, dev, engine = 'any', readings = 1 }) {
  if (String(word ?? '').length > MAX_WORD_LENGTH * 4) throw bad('voice_word_long', `A word is too long (most ${MAX_WORD_LENGTH} letters)`);
  const key = wordKey(word);
  if (!key) throw bad('voice_word_empty', 'There is no word to save');
  if (/\s/.test(key)) throw bad('voice_word_space', `"${key.slice(0, 20)}" is more than one word: save one word at a time`);
  if (key.length > MAX_WORD_LENGTH) throw bad('voice_word_long', `The word "${key.slice(0, 20)}..." is too long (most ${MAX_WORD_LENGTH} letters)`);
  const spoken = String(dev ?? '').trim();
  if (!spoken) throw bad('voice_dev_empty', `How "${key}" should sound is empty`);
  if (spoken.length > MAX_DEV_LENGTH) throw bad('voice_dev_long', `How "${key}" should sound is too long (most ${MAX_DEV_LENGTH} letters)`);
  const { ok, missing } = checkVocab(spoken);
  if (!ok) throw bad('voice_dev_chars', `These letters cannot be used for "${key}": ${missing.join(' ')}. Use Hindi letters.`, { word: key, chars: missing });
  return { key, dev: spoken, engine, readings: Math.max(1, Number(readings) || 1) };
}

/**
 * Every row checked. A bad batch throws ONE 400 that names every bad word: details.bad = [{ word, code, message, chars }]
 * (`chars`: the letters the voice lacks, [] for any other problem). One bad row keeps its own message.
 */
function cleanRows(rows) {
  const clean = [];
  const bads = [];
  for (const row of rows) {
    try {
      clean.push(cleanRow(row));
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      bads.push({ word: String(row.word ?? '').trim().slice(0, MAX_WORD_LENGTH), code: err.code, message: err.message, chars: err.details?.chars ?? [] });
    }
  }
  if (!bads.length) return clean;
  const names = bads.slice(0, 5).map((x) => `"${x.word}"`).join(', ');
  const message = bads.length === 1 ? bads[0].message : `${bads.length} words cannot be saved: ${names}${bads.length > 5 ? ', ...' : ''}. ${bads[0].message}`;
  throw bad(bads[0].code, message, { bad: bads });
}

/**
 * Save words. Every row is checked first; one bad row refuses the whole batch (the 400 names every bad word). 'owner' rows replace an older spelling;
 * 'seed' and 'ai' rows only fill a gap (an earlier spelling is never overwritten by them).
 */
export function saveWords(db, rows, source) {
  const status = SOURCE_STATUS[source];
  if (!status) throw bad('voice_source', `Unknown source "${source}"`);
  const clean = cleanRows(rows);
  const at = nowIso();
  const upsert = source === 'owner'
    ? 'ON CONFLICT(rom_key, engine) DO UPDATE SET dev = excluded.dev, source = excluded.source, status = excluded.status, updated_at = excluded.updated_at'
    : 'ON CONFLICT(rom_key, engine) DO NOTHING';
  db.tx(() => {
    for (const r of clean) {
      db.run(`INSERT INTO voice_words (rom_key, engine, dev, source, status, readings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ${upsert}`,
        r.key, r.engine, r.dev, source, status, r.readings, at, at);
    }
  });
  return clean.length;
}
