// 29 Oct 2026: smart voice take selection — heard words + fluency (inner pauses from
// silencedetect) instead of the kernel's ASR-score-only default.
// Used from importVoiceCandidates when production.voice.smartPick is ON (off by default;
// OFF = byte-identical behaviour and stored data vs today).

import { ffmpeg } from '../media/ffmpeg.js';

// Silencedetect params matching pick_build.mjs (breach v3, 25 Oct 2026):
// -38 dB noise threshold, 0.22 s minimum silence duration.
const NOISE_DB = -38;
const MIN_SILENCE_S = 0.22;
// A silence is "inner" when it starts after this many seconds (not lead)
// and ends more than TRAIL_S before the file end (not tail).
const LEAD_S = 0.35;
const TRAIL_S = 0.45;

/**
 * Parse raw ffmpeg silencedetect stderr into inner-pause facts.
 * Exported for unit testing without running ffmpeg.
 *
 * @param {string} stderr
 * @param {number} totalSeconds  — total audio duration in seconds
 * @returns {{ count: number, longest: number }}
 */
export function parseSilencedetect(stderr, totalSeconds) {
  const starts = [...stderr.matchAll(/silence_start:\s*([\d.]+)/g)].map(m => Number(m[1]));
  const lens   = [...stderr.matchAll(/silence_duration:\s*([\d.]+)/g)].map(m => Number(m[1]));
  const inner = starts
    .map((s, i) => ({ s, d: lens[i] ?? 0 }))
    .filter(p => p.s > LEAD_S && p.s + p.d < totalSeconds - TRAIL_S);
  return {
    count:   inner.length,
    longest: inner.length > 0 ? Math.max(...inner.map(p => p.d)) : 0,
  };
}

/**
 * Run ffmpeg silencedetect on a candidate WAV and return inner pause facts.
 * Requires an active job context (uses the app's ffmpeg helper).
 *
 * @param {string} file  absolute path to a candidate WAV
 * @returns {Promise<{count:number, longest:number}>}
 */
export async function candidatePauses(file) {
  const { stderr } = await ffmpeg(
    ['-i', file, '-af', `silencedetect=noise=${NOISE_DB}dB:d=${MIN_SILENCE_S}`, '-f', 'null', '-'],
    { timeoutMs: 30_000 }
  );
  const m = /Duration:\s+(\d+):(\d+):([\d.]+)/.exec(stderr);
  const total = m
    ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    : 0;
  return parseSilencedetect(stderr, total);
}

/**
 * Derive key terms from the unit's script text that Whisper must reproduce.
 * Extracts Latin-script tokens: English words, abbreviations (PHP, AI), and
 * alphanumeric tokens (2FA, v2). Devanagari-only texts return an empty list.
 * The pattern for each term is case-insensitive with word boundary anchors.
 *
 * @param {string} text
 * @returns {Array<{text:string, pattern:RegExp}>}
 */
export function keyTermsFor(text) {
  const str = String(text ?? '');
  const terms = [];
  const seen = new Set();
  // Match Latin-script tokens of length ≥ 2 that contain at least one letter.
  // Covers: "PHP", "AI", "2FA", "v2", "update"; excludes bare numbers ("10", "2012").
  for (const m of str.matchAll(/\b([A-Za-z0-9]{2,})\b/g)) {
    const t = m[1];
    if (!/[A-Za-z]/.test(t)) continue;         // skip purely numeric
    const key = t.toUpperCase();
    if (seen.has(key)) continue;                // deduplicate
    seen.add(key);
    terms.push({
      text:    t,
      pattern: new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
    });
  }
  return terms;
}

/**
 * Pick the best take for one narration unit.
 *
 * Sort order (matches pick_build.mjs, breach v3, 25–28 Oct 2026):
 *   1. Fewest missing key terms (Latin-script terms from unit text not heard)
 *   2. Near-best ASR score first (score >= best - 0.03)
 *   3. Fewest excess inner pauses (pauses beyond the text's own punctuation)
 *   4. Shortest longest inner pause
 *   5. Highest ASR score
 *
 * A manual choice (opts.manualSeed) always wins before any of the above.
 *
 * @param {{ id: string, text: string }} unit
 * @param {Array<{seed:number, asrScore:number, heard:string, pauses:number, longest:number}>} candidates
 *   - pauses:  count of inner pauses (from candidatePauses / stored in fixture)
 *   - longest: seconds of the longest inner pause
 * @param {{ manualSeed?: number }} [opts]
 * @returns {{ seed: number, reason: string }}
 */
export function pickTake(unit, candidates, opts = {}) {
  if (!candidates || !candidates.length) {
    throw new Error(`pickTake: no candidates for unit ${unit?.id}`);
  }

  // Manual override: a hand-reviewed choice always wins.
  if (opts.manualSeed !== undefined && opts.manualSeed !== null) {
    const manual = candidates.find(c => c.seed === opts.manualSeed);
    if (manual) return { seed: manual.seed, reason: 'manual override' };
  }

  // Natural pauses implied by the text (excluding terminal punctuation): commas and ।/?
  const bodyText = String(unit.text ?? '').slice(0, -1);
  const expected = (bodyText.match(/[,।?]/g) ?? []).length;

  // Key terms that Whisper must reproduce.
  const keys = keyTermsFor(unit.text);

  const best = Math.max(...candidates.map(c => c.asrScore));

  // Annotate each candidate with derived metrics (no mutation of the originals).
  const ranked = candidates.map(c => {
    const missing  = keys.filter(k => !k.pattern.test(c.heard ?? '')).map(k => k.text);
    const excess   = Math.max(0, c.pauses - expected);
    const nearBest = c.asrScore >= best - 0.03 ? 1 : 0;
    return { ...c, missing, excess, nearBest };
  });

  const sorted = [...ranked].sort((a, b) =>
    a.missing.length - b.missing.length     // fewest missing key terms first
    || (b.nearBest - a.nearBest)            // near-best score first
    || a.excess - b.excess                  // fewest excess pauses first
    || a.longest - b.longest               // shortest longest pause first
    || b.asrScore - a.asrScore              // highest score first
  );

  const pick = sorted[0];

  // Build a human-readable Hinglish/English reason for the decision log.
  const reasons = [];
  if (keys.length > 0 && pick.missing.length === 0 && sorted.some(c => c.missing.length > 0)) {
    reasons.push('heard all key terms');
  }
  const worstExcess = Math.max(...sorted.map(r => r.excess));
  const worstLongest = Math.max(...sorted.map(r => r.longest));
  if (pick.excess < worstExcess) {
    reasons.push(`${pick.excess} excess pause${pick.excess !== 1 ? 's' : ''}`);
  } else if (pick.longest < worstLongest) {
    reasons.push(`shorter pauses (${pick.longest.toFixed(2)}s longest)`);
  } else {
    reasons.push(`score ${pick.asrScore.toFixed(2)}`);
  }

  return { seed: pick.seed, reason: reasons.join('; ') };
}
