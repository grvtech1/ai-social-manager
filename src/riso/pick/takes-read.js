// Phase 5: Read and validate asr.json (and optionally report.json) from a voice run folder.
// asr.json structure (from ep4-v1):
//   { [unitId]: { text, best_seed, takes: [{ seed, dur, heard, score, words: [{ text, start, end }] }] } }
// report.json structure:
//   { model, revision, voxcpm, seeds, takes: [{ line, seed, file, ok, secs, gen_s }], gpu, ... }
// Returns { ok: true, units } or { ok: false, error }.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

// ── Zod schemas ────────────────────────────────────────────────────────────────

const WordSchema = z.object({
  text: z.string(),
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
}).passthrough();

const TakeSchema = z.object({
  seed: z.number().int(),
  dur: z.number().nonnegative(),
  heard: z.string(),
  score: z.number(),
  words: z.array(WordSchema).default([]),
}).passthrough();

const UnitSchema = z.object({
  text: z.string(),
  best_seed: z.number().int(),
  takes: z.array(TakeSchema).min(1),
}).passthrough();

const AsrSchema = z.record(z.string(), UnitSchema);

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Read and validate asr.json from `runDir`.
 *
 * @param {string} runDir  - directory containing asr.json (e.g. voice-data/ep4-v1)
 * @returns {{ ok: true, units: Record<string, object> } | { ok: false, error: string }}
 */
export function readTakes(runDir) {
  const asrPath = path.join(runDir, 'asr.json');
  if (!fs.existsSync(asrPath)) {
    return { ok: false, error: `asr.json not found in ${path.basename(runDir)}` };
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(asrPath, 'utf8'));
  } catch (err) {
    return { ok: false, error: `asr.json parse error: ${err.message}` };
  }
  const result = AsrSchema.safeParse(raw);
  if (!result.success) {
    const msg = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return { ok: false, error: `asr.json invalid: ${msg}` };
  }
  return { ok: true, units: Object.freeze(result.data) };
}

/**
 * Build a UI-ready takes list from the asr.json units and a picks_vN.json (if present).
 * Returns an array of { unitId, text, bestSeed, takes: [{ seed, heard, score, file }] }.
 *
 * @param {Record<string, object>} units  - asr.json units (from readTakes)
 * @param {string|null}            [picksPath]  - optional path to picks_vN.json
 * @param {Record<string, RegExp[]>} [mustRegexes] - must-hear regexes per unit
 */
export function buildTakesUI(units, picksPath = null, mustRegexes = {}) {
  let picks = {};
  if (picksPath && fs.existsSync(picksPath)) {
    try {
      const p = JSON.parse(fs.readFileSync(picksPath, 'utf8'));
      // picks_v1.json has { picks: [{ id, seed }] }
      for (const item of (p.picks ?? [])) {
        if (item.id) picks[item.id] = item.seed;
      }
    } catch { /* ignore missing / invalid picks */ }
  }

  return Object.freeze(
    Object.entries(units).map(([unitId, unit]) => {
      const pickedSeed = picks[unitId] ?? unit.best_seed;
      const musts = mustRegexes[unitId] ?? [];
      const takesArr = unit.takes.map((take) => {
        const heard = take.heard ?? '';
        const mustOk = musts.every((re) => re.test(heard));
        return Object.freeze({
          seed: take.seed,
          dur: take.dur,
          heard,
          score: take.score,
          mustOk,
          file: `v_${unitId}_s${take.seed}.wav`,
          isPicked: take.seed === pickedSeed,
        });
      });
      const pickedTake = takesArr.find((t) => t.seed === pickedSeed);
      const missing = musts.length > 0 && pickedTake && !pickedTake.mustOk;
      return Object.freeze({
        unitId,
        text: unit.text,
        bestSeed: unit.best_seed,
        pickedSeed,
        missing,
        takes: Object.freeze(takesArr),
      });
    }),
  );
}
