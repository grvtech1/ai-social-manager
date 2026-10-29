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

// Maximum concurrent ffmpeg silencedetect calls (Bug #6: cap at 3 per unit).
const PAUSES_CONCURRENCY = 3;

/**
 * Simple concurrency limiter. Returns a wrapper that ensures at most
 * `maxConcurrent` tasks from any one batch run at the same time.
 * @param {number} maxConcurrent
 * @returns {<T>(fn: () => Promise<T>) => Promise<T>}
 */
function makeLimiter(maxConcurrent) {
  let running = 0;
  const queue = [];
  function next() {
    if (running < maxConcurrent && queue.length > 0) {
      running++;
      const { fn, resolve, reject } = queue.shift();
      fn().then(
        v => { running--; resolve(v); next(); },
        e => { running--; reject(e);  next(); },
      );
    }
  }
  return fn => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

/** Shared limiter for candidatePauses calls within one import run. */
export const pausesLimiter = makeLimiter(PAUSES_CONCURRENCY);

/**
 * Parse raw ffmpeg silencedetect stderr into inner-pause facts.
 * Exported for unit testing without running ffmpeg.
 *
 * Bug #2 fix (29 Oct 2026): uses sequential event parsing (start → end pairs)
 * instead of parallel array indexing.  A leading silence that has no preceding
 * silence_start (ffmpeg emits only silence_end) is correctly skipped; all
 * duration values are computed as end - start (not taken from silence_duration).
 *
 * Bug #3 fix (29 Oct 2026): when totalSeconds <= 0 (Duration line absent from
 * stderr), returns { count: null, longest: null } so callers can distinguish
 * "measured zero pauses" from "unknown / unmeasured".
 *
 * @param {string} stderr
 * @param {number} totalSeconds  — total audio duration (0 means unknown)
 * @returns {{ count: number|null, longest: number|null }}
 */
export function parseSilencedetect(stderr, totalSeconds) {
  // Unknown duration → cannot determine inner/outer boundary; report as null.
  if (totalSeconds <= 0) return { count: null, longest: null };

  // Collect events in document order.  For silence_end lines, also capture the
  // annotated silence_duration (preferred over end-start to avoid floating-point
  // subtraction errors such as 4.10-3.50=0.5999999...).
  const events = [];
  for (const m of stderr.matchAll(
    /silence_(start|end):\s*([\d.]+)(?:[^\n]*silence_duration:\s*([\d.]+))?/g
  )) {
    events.push({ type: m[1], t: Number(m[2]), dur: m[3] !== undefined ? Number(m[3]) : null });
  }

  // Pair consecutive start→end blocks.  A silence_end without a preceding
  // silence_start means the audio began mid-silence (leading silence) — skip it.
  // When a silence_duration annotation is present on the end line, prefer it for
  // precision; otherwise fall back to computing end - start.
  const pauses = [];
  let pendingStart = null;
  for (const ev of events) {
    if (ev.type === 'start') {
      pendingStart = ev.t;
    } else {                        // 'end'
      if (pendingStart !== null) {
        const d = ev.dur !== null ? ev.dur : ev.t - pendingStart;
        pauses.push({ s: pendingStart, d });
        pendingStart = null;
      }
      // else: orphan end (leading silence) — ignored
    }
  }

  // Keep only "inner" pauses: start far enough from the beginning and end far
  // enough from the end.
  const trailCutoff = totalSeconds - TRAIL_S;
  const inner = pauses.filter(p => p.s > LEAD_S && p.s + p.d < trailCutoff);

  return {
    count:   inner.length,
    longest: inner.length > 0 ? Math.max(...inner.map(p => p.d)) : 0,
  };
}

/**
 * Run ffmpeg silencedetect on a candidate WAV and return inner pause facts.
 *
 * IMPORTANT: Requires an active job context — this function calls the app's
 * `ffmpeg()` helper which calls `assertJobActive()`.  Always call it from
 * within a running job, never from a top-level module initialisation path.
 *
 * When the Duration line is absent from stderr (corrupt or empty file),
 * returns { count: null, longest: null } so the caller can treat the result
 * as "unknown" and sort the candidate below measured ones.
 *
 * @param {string} file  absolute path to a candidate WAV
 * @returns {Promise<{count:number|null, longest:number|null}>}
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
 * If manualSeed is provided but no candidate has that seed, returns
 * { seed: null } so the caller can keep the existing defaultSeed unchanged.
 *
 * Candidates with null pauses/longest (unknown, Duration absent from stderr)
 * are sorted after candidates with measured values, even if their pauses would
 * otherwise be equal to zero.
 *
 * @param {{ id: string, text: string }} unit
 * @param {Array<{seed:number, asrScore:number, heard:string, pauses:number|null, longest:number|null}>} candidates
 *   - pauses:  count of inner pauses (null = unknown / unmeasured)
 *   - longest: seconds of the longest inner pause (null = unknown)
 * @param {{ manualSeed?: number }} [opts]
 * @returns {{ seed: number|null, reason: string }}
 */
export function pickTake(unit, candidates, opts = {}) {
  if (!candidates || !candidates.length) {
    throw new Error(`pickTake: no candidates for unit ${unit?.id}`);
  }

  // Manual override: a hand-reviewed choice always wins.
  if (opts.manualSeed !== undefined && opts.manualSeed !== null) {
    const manual = candidates.find(c => c.seed === opts.manualSeed);
    if (manual) return { seed: manual.seed, reason: 'manual override' };
    // Bug #5 fix: not found → return null so the caller keeps its existing seed.
    return {
      seed:   null,
      reason: `manual seed ${opts.manualSeed} not in candidates; kept existing default`,
    };
  }

  // Natural pauses implied by the text (excluding terminal punctuation): commas and ।/?
  const bodyText = String(unit.text ?? '').slice(0, -1);
  const expected = (bodyText.match(/[,।?]/g) ?? []).length;

  // Key terms that Whisper must reproduce.
  const keys = keyTermsFor(unit.text);

  const best = Math.max(...candidates.map(c => c.asrScore));

  // Annotate each candidate with derived metrics (no mutation of the originals).
  // Bug #3 fix: treat null pauses as Infinity so unknown candidates sort last.
  const ranked = candidates.map(c => {
    const missing  = keys.filter(k => !k.pattern.test(c.heard ?? '')).map(k => k.text);
    const pauseVal = c.pauses  == null ? Infinity : c.pauses;
    const longVal  = c.longest == null ? Infinity : c.longest;
    const excess   = pauseVal === Infinity ? Infinity : Math.max(0, pauseVal - expected);
    const nearBest = c.asrScore >= best - 0.03 ? 1 : 0;
    return { ...c, missing, excess, nearBest, _longVal: longVal };
  });

  const sorted = [...ranked].sort((a, b) =>
    a.missing.length - b.missing.length     // fewest missing key terms first
    || (b.nearBest - a.nearBest)            // near-best score first
    || a.excess - b.excess                  // fewest excess pauses first (Inf sorts last)
    || a._longVal - b._longVal              // shortest longest pause first (Inf sorts last)
    || b.asrScore - a.asrScore              // highest score first
  );

  const pick = sorted[0];

  // Build a human-readable Hinglish/English reason for the decision log.
  const reasons = [];
  if (keys.length > 0 && pick.missing.length === 0 && sorted.some(c => c.missing.length > 0)) {
    reasons.push('heard all key terms');
  }
  const worstExcess  = Math.max(...sorted.map(r => r.excess));
  const worstLongest = Math.max(...sorted.map(r => r._longVal));
  if (pick.excess < worstExcess) {
    reasons.push(`${pick.excess} excess pause${pick.excess !== 1 ? 's' : ''}`);
  } else if (pick._longVal < worstLongest) {
    const display = pick._longVal === Infinity ? '∞' : pick._longVal.toFixed(2);
    reasons.push(`shorter pauses (${display}s longest)`);
  } else {
    reasons.push(`score ${pick.asrScore.toFixed(2)}`);
  }

  return { seed: pick.seed, reason: reasons.join('; ') };
}
