// Transliterate the narration units: one Devanagari token per spoken word, one Roman token per
// spoken word (the two come from the same token pair, so word-pop captions and model input are
// always in sync). The LLM is given only the script lines; the voice reference clip and its
// transcript are never sent to the AI.
//
// After the LLM call, two invariants are checked:
//   1. Roman tokens match the scene's narration words in order (case-insensitive, ignoring
//      punctuation), so the AI cannot silently change or reorder the script.
//   2. Every character in every Devanagari token is in the official IndicF5 vocab (after nukta
//      decomposition), so the model never silently fails on an unknown character.
import { z } from 'zod';
import { AppError } from '../core/errors.js';
import { checkVocab } from './vocab-check.js';
import { MAX_DEV_LENGTH } from './dictionary.js';

// ── Schema ───────────────────────────────────────────────────────────────────

const tokenSchema = z.object({ dev: z.string().min(1), rom: z.string().min(1) });
const unitSchema = z.object({ id: z.string().min(1), tokens: z.array(tokenSchema).min(1) });
export const TRANSLITERATE_SCHEMA = z.object({ units: z.array(unitSchema).min(1) });
export const TRANSLITERATE_SCHEMA_NAME = 'transliterate_units_v1';

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Strip punctuation and normalise to lower-case for comparison. */
const norm = (s) => s.replace(/[\s.,!?।॥():;'"_-]+/g, '').toLowerCase();

/**
 * The words of a narration string in order: split on whitespace, strip punctuation, lower-case.
 * Empty tokens (from double spaces or leading/trailing punctuation) are removed.
 */
function narrationWords(text) {
  return String(text ?? '')
    .split(/\s+/)
    .map(norm)
    .filter(Boolean);
}

/**
 * Build the user prompt. Only script text goes in; voice reference details never do.
 * Each unit's text is listed so the AI knows exactly what to transliterate.
 */
function buildPrompt(units) {
  const lines = units.map((u) => `Unit ${u.id} (scene ${u.sceneId}): ${u.text}`).join('\n');
  return `Transliterate each unit's narration into per-word token pairs.

For EVERY spoken word produce:
  "dev": the exact Devanagari script word the IndicF5 model must synthesise (standard Hindi/Hinglish
         Devanagari; a Roman brand name like "ChatGPT" stays in Roman in dev too)
  "rom": the EXACT word from the English/Hinglish script, spelling and punctuation preserved

Rules:
- One token per spoken word; do NOT split contractions or merge words.
- Do NOT omit, add, reorder or rephrase any word.
- Numbers in the narration: write them as words in Devanagari (dev) and keep the digit/word in rom.
- Return ONLY valid JSON matching the schema; no commentary.

Units:
${lines}`;
}

// ── Words only (the ZONOS dictionary path) ───────────────────────────────────

export const WORDS_SCHEMA = z.object({ words: z.array(z.object({ rom: z.string().min(1), dev: z.string().min(1) })) });
export const WORDS_SCHEMA_NAME = 'transliterate_words_v1';

/** Only the words the dictionary lacks are listed: no script line, no other word of it, leaves the app. */
function buildWordsPrompt(words) {
  return `Write each word below the way it is spoken, in Hindi letters (Devanagari), for a Hindi voice.

For EVERY word return:
  "rom": the word exactly as listed
  "dev": how it sounds, in Hindi letters (a brand name may stay in Roman letters)

Rules:
- One answer per listed word; do NOT add, drop or repeat words.
- A number in a word (7b, q4): say it the way it is spoken, in Hindi letters.
- Return ONLY valid JSON matching the schema; no commentary.

Words:
${words.map((w) => `Word: ${w}`).join('\n')}`;
}

/**
 * Ask `call` (the app's `structuredCall`) for the spelling of `words` (dictionary keys) and check the answer before it is
 * trusted. An answer with a word nobody asked for, or one word twice, cannot be trusted at all: it throws and nothing is returned.
 * A row that is bad on its own (a letter outside the voice vocab, an empty or over-long spelling, a word left out) is refused
 * alone: the good rows stay good.
 * Returns `{ spelled: [{ word, dev }], refused: [{ word, code }] }`, both in the order asked.
 */
export async function transliterateWords(words, { call }) {
  const asked = [...new Set(words)];
  if (!asked.length) return { spelled: [], refused: [] };
  const result = await call({
    system: 'You are a Hindi/Hinglish transliterator. Return only valid JSON.',
    user: buildWordsPrompt(asked),
    schema: WORDS_SCHEMA,
    schemaName: WORDS_SCHEMA_NAME,
  });
  const seen = new Set();
  const spelled = new Map();
  const refused = new Map();
  for (const { rom, dev } of result.data.words) {
    const key = rom.trim().toLowerCase();
    if (!asked.includes(key)) throw new AppError('transliterate_words_extra', `The answer holds a word nobody asked for: "${key.slice(0, 40)}"`);
    if (seen.has(key)) throw new AppError('transliterate_words_duplicate', `The answer holds "${key}" twice`);
    seen.add(key);
    const code = !checkVocab(dev).ok ? 'transliterate_vocab' : !dev.trim() || dev.trim().length > MAX_DEV_LENGTH ? 'transliterate_words_dev' : null;
    if (code) refused.set(key, code);
    else spelled.set(key, dev.trim());
  }
  return {
    spelled: asked.filter((w) => spelled.has(w)).map((word) => ({ word, dev: spelled.get(word) })),
    refused: asked.filter((w) => !spelled.has(w)).map((word) => ({ word, code: refused.get(word) ?? 'transliterate_words_missing' })),
  };
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Transliterate `units` using the injectable `call` function (the app's `structuredCall`).
 * `call` is called as `call({ system, user, schema, schemaName })` and returns `{ data }`.
 * `voiceRefText` and `voiceRefPath` are accepted for API completeness but NEVER forwarded to
 * the AI — they exist only to enforce the data boundary at the call site.
 *
 * Returns a new array: each unit with `tokens: [{ dev, rom }]` added/replaced.
 * Throws an AppError naming the unit and the problem on any validation failure.
 */
export async function transliterate(units, scenes, { call, voiceRefText: _voiceRefText, voiceRefPath: _voiceRefPath } = {}) {
  if (!units.length) return [];

  // Build a map from sceneId → narration words for fast lookups.
  const sceneWords = new Map(scenes.map((s) => [s.id, narrationWords(s.narration)]));
  // Build a map from unit id → unit (so we can look up sceneId for each LLM-returned unit).
  const unitById = new Map(units.map((u) => [u.id, u]));

  const result = await call({
    system: 'You are a Hindi/Hinglish transliterator. Return only valid JSON.',
    user: buildPrompt(units),
    schema: TRANSLITERATE_SCHEMA,
    schemaName: TRANSLITERATE_SCHEMA_NAME,
  });

  const returned = result.data.units;

  // Validate returned units match the expected set.
  if (returned.length !== units.length) {
    throw new AppError('transliterate_count', `Transliteration returned ${returned.length} units but ${units.length} were sent`);
  }

  // Each sent unit exactly once: a unit sent twice with another left out has the right count but would
  // repeat one line and drop another in the voice.
  const byId = new Map();
  for (const llmUnit of returned) {
    if (!unitById.has(llmUnit.id)) {
      throw new AppError('transliterate_id', `Unit "${llmUnit.id}" was not in the request`);
    }
    if (byId.has(llmUnit.id)) {
      throw new AppError('transliterate_duplicate', `Unit "${llmUnit.id}" came back twice; every unit must come back exactly once`);
    }
    byId.set(llmUnit.id, llmUnit);
  }

  // Back in the script's order, whatever order the AI used: the voice is assembled in this order.
  const out = [];
  for (const orig of units) {
    const llmUnit = byId.get(orig.id);

    // 1. Roman tokens must match this unit's own narration words in order (case-insensitive, no punct).
    // A scene can be split across multiple units; each unit is only responsible for its own slice.
    const romWords = llmUnit.tokens.map((t) => norm(t.rom));
    const expected = narrationWords(orig.text);

    if (romWords.length !== expected.length || romWords.some((w, i) => w !== expected[i])) {
      throw new AppError(
        'transliterate_word_mismatch',
        `Unit ${llmUnit.id}: Roman word mismatch — script has [${expected.join(', ')}] but AI returned [${romWords.join(', ')}]. The AI must not change the script.`,
      );
    }

    // 2. Every Devanagari character must be in the IndicF5 vocab.
    const allDev = llmUnit.tokens.map((t) => t.dev).join(' ');
    const { ok, missing } = checkVocab(allDev);
    if (!ok) {
      throw new AppError(
        'transliterate_vocab',
        `Unit ${llmUnit.id}: Devanagari contains characters not in the IndicF5 vocab: ${missing.join(', ')}`,
      );
    }

    out.push({ ...orig, tokens: llmUnit.tokens.map(({ dev, rom }) => ({ dev, rom })) });
  }

  return out;
}
