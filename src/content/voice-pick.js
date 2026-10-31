// 29 Oct 2026: smart voice take selection — heard words + fluency (inner pauses from
// silencedetect) instead of the kernel's ASR-score-only default.
// Used from importVoiceCandidates when production.voice.smartPick is ON (off by default;
// OFF = byte-identical behaviour and stored data vs today).
// 31 Oct 2026: pickNarration (Viterbi) and smoothPausesBuffer for the voice flow port.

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
 * Extended silencedetect parse that returns full inner-pause details (positions
 * and durations) needed by pickNarration and smoothPausesBuffer.
 *
 * Returns { count, longest, totalPauseS, pauses: [{s, d}] }.
 * When duration is unknown (totalSeconds <= 0) returns count:null and pauses:[].
 *
 * @param {string} stderr
 * @param {number} totalSeconds
 * @returns {{ count: number|null, longest: number|null, totalPauseS: number, pauses: Array<{s:number,d:number}> }}
 */
export function parseSilencedetectFull(stderr, totalSeconds) {
  if (totalSeconds <= 0) return { count: null, longest: null, totalPauseS: 0, pauses: [] };

  const events = [];
  for (const m of stderr.matchAll(
    /silence_(start|end):\s*([\d.]+)(?:[^\n]*silence_duration:\s*([\d.]+))?/g
  )) {
    events.push({ type: m[1], t: Number(m[2]), dur: m[3] !== undefined ? Number(m[3]) : null });
  }

  const all = [];
  let pendingStart = null;
  for (const ev of events) {
    if (ev.type === 'start') {
      pendingStart = ev.t;
    } else {
      if (pendingStart !== null) {
        const d = ev.dur !== null ? ev.dur : ev.t - pendingStart;
        all.push({ s: pendingStart, d });
        pendingStart = null;
      }
    }
  }

  const trailCutoff = totalSeconds - TRAIL_S;
  const inner = all.filter(p => p.s > LEAD_S && p.s + p.d < trailCutoff);
  const totalPauseS = inner.reduce((t, p) => t + p.d, 0);

  return {
    count:       inner.length,
    longest:     inner.length > 0 ? Math.max(...inner.map(p => p.d)) : 0,
    totalPauseS,
    pauses:      inner,
  };
}

/**
 * Count syllables in Hinglish text (Devanagari + Latin).
 * Formula mirrors pick_build.mjs: vowel matras + independent Devanagari vowels +
 * number of whitespace-separated tokens (each Latin/number token = ~1 syllable).
 *
 * @param {string} text
 * @returns {number}
 */
export function countSyllables(text) {
  const str = String(text ?? '').normalize('NFC');
  if (!str.trim()) return 0;
  // Devanagari vowel marks (matras) U+093E–U+094C and independent vowels U+0905–U+0914.
  const matras = (str.match(/[ा-ौअ-औ]/g) ?? []).length;
  // Each whitespace-separated token contributes 1 (Latin words, numbers, mixed).
  const tokens = str.trim().split(/\s+/).length;
  return matras + tokens;
}

// ── pickNarration (Viterbi) ───────────────────────────────────────────────────

const RATE_TARGET    = 7.8;   // target syllables/second (VoxCPM2 lines cluster ~8.7; aim between)
const JUMP_W         = 1.6;   // jump cost weight between adjacent units
const CHAPTER_JUMP_W = 0.5;   // softer weight across a chapter break (scene boundary)
const LONG_PAUSE_W   = 0.8;   // cost per pause > 0.6 s; cost per excess stop beyond text commas

/**
 * Count "natural" pauses implied by the text (commas, ?, ।, !).
 * @param {string} text
 * @returns {number}
 */
function textCommaCount(text) {
  return (String(text ?? '').match(/[,?।!]/g) ?? []).length;
}

/**
 * Filter to "good takes" for one unit:
 *   1. MUST_HEAR patterns (explicit, from opts.mustHear[unitId]) must all match heard.
 *      If none pass, fall back to all takes and mark the unit needsReview.
 *   2. Auto key-terms (Latin-script tokens from unit text, via keyTermsFor) must match.
 *      If none pass, fall back to all.
 *   3. Near-best ASR score (within 0.03 of best among the above).
 *
 * Returns { cands, needsReview }.
 */
function goodTakes(unit, candidates, mustHearMap) {
  let cands = candidates;
  let needsReview = false;

  // Step 1: explicit MUST_HEAR patterns (per-unit, e.g. Cursor reel u14).
  const mustPatterns = mustHearMap?.[unit.id];
  if (mustPatterns && mustPatterns.length > 0) {
    const passing = cands.filter(c => mustPatterns.every(p => p.test(c.heard ?? '')));
    if (passing.length === 0) {
      needsReview = true;   // all takes fail the explicit check — flag for human review
    } else {
      cands = passing;
    }
  }

  // Step 2: auto key-terms derived from unit text.
  const keys = keyTermsFor(unit.text);
  if (keys.length > 0) {
    const keyed = cands.filter(c => keys.every(k => k.pattern.test(c.heard ?? '')));
    if (keyed.length > 0) cands = keyed;
    // else fall back to all (existing takes cover the term partially)
  }

  // Step 3: near-best ASR score.
  const best = Math.max(...cands.map(c => c.asrScore ?? 0));
  const nearBest = cands.filter(c => (c.asrScore ?? 0) >= best - 0.03);
  if (nearBest.length > 0) cands = nearBest;

  return { cands, needsReview };
}

/**
 * Per-candidate own cost for Viterbi:
 *   |sylPerS - target| + LONG_PAUSE_W × long-pause-count + LONG_PAUSE_W × excess-stops
 *
 * Long-pause-count is approximated from longest (0 or 1; we only have longest, not
 * the full list of pause durations). Excess stops = pauses - textCommas (floored at 0).
 */
function ownCost(cand, commaCount) {
  const rate   = cand.sylPerS ?? RATE_TARGET;
  const pauses = cand.pauses  ?? 0;
  const long   = (cand.longest ?? 0) > 0.6 ? 1 : 0;
  const excess = Math.max(0, pauses - commaCount);
  return Math.abs(rate - RATE_TARGET) + LONG_PAUSE_W * long + LONG_PAUSE_W * excess;
}

/**
 * Pick takes for the WHOLE narration at once using Viterbi.
 *
 * Cost function (from pick_build_v3.py):
 *   own(c) = |rate - target| + LONG_PAUSE_W × pauses > 0.6s + LONG_PAUSE_W × excess stops
 *   transition(prev, c) = jumpW × |rate(c) - rate(prev)|
 *   jumpW = CHAPTER_JUMP_W when unit[i] starts a new scene (chapter break), else JUMP_W.
 *
 * "Good takes" per unit: near-best ASR score + MUST_HEAR filter (falls back to all if
 * none pass, marking that unit needsReview).
 *
 * Manual seeds (opts.manualSeeds[unitId]) bypass Viterbi for that unit.
 *
 * @param {Array<{id:string, text:string, sceneId?:string}>} units
 * @param {Array<Array<{seed:number, asrScore:number, heard:string, sylPerS:number, pauses:number|null, longest:number|null}>>} candidatesByUnit
 * @param {{
 *   mustHear?: Record<string, RegExp[]>,
 *   manualSeeds?: Record<string, number>,
 *   rateTarget?: number,
 * }} [opts]
 * @returns {Array<{seed:number, needsReview:boolean}>}
 */
export function pickNarration(units, candidatesByUnit, opts = {}) {
  if (!Array.isArray(units) || !Array.isArray(candidatesByUnit) || units.length !== candidatesByUnit.length) {
    throw new Error('pickNarration: units and candidatesByUnit must be arrays of equal length');
  }

  const mustHearMap  = opts.mustHear   ?? {};
  const manualSeeds  = opts.manualSeeds ?? {};

  // Build per-unit good-take options for Viterbi.
  const options = units.map((unit, i) => {
    const raw = candidatesByUnit[i];
    if (!raw || raw.length === 0) {
      throw new Error(`pickNarration: no candidates for unit ${unit.id}`);
    }
    const manualSeed = manualSeeds[unit.id];
    if (manualSeed !== undefined && manualSeed !== null) {
      // Manual override bypasses Viterbi for this unit.
      const manual = raw.find(c => c.seed === manualSeed);
      const seed = manual ? manualSeed : raw[0].seed;
      return [{ ...( manual ?? raw[0] ), _manual: true, _needsReview: false }];
    }
    const { cands, needsReview } = goodTakes(unit, raw, mustHearMap);
    return cands.map(c => ({ ...c, _manual: false, _needsReview: needsReview }));
  });

  const n = units.length;
  const commas = units.map(u => textCommaCount(u.text));

  // Viterbi forward pass.
  const dp   = options.map(() => []);  // dp[i][j] = min total cost to reach unit i, take j
  const back = options.map(() => []);  // back[i][j] = prev take index k at unit i-1

  for (let j = 0; j < options[0].length; j++) {
    dp[0][j] = ownCost(options[0][j], commas[0]);
    back[0][j] = null;
  }

  for (let i = 1; i < n; i++) {
    // Chapter break: scene change between unit i-1 and i.
    const isChapter = units[i].sceneId !== units[i - 1].sceneId;
    const w = isChapter ? CHAPTER_JUMP_W : JUMP_W;

    for (let j = 0; j < options[i].length; j++) {
      const cj = options[i][j];
      let minCost = Infinity;
      let minK    = 0;
      for (let k = 0; k < options[i - 1].length; k++) {
        const prevRate = options[i - 1][k].sylPerS ?? RATE_TARGET;
        const currRate = cj.sylPerS ?? RATE_TARGET;
        const total = dp[i - 1][k] + w * Math.abs(currRate - prevRate);
        if (total < minCost) { minCost = total; minK = k; }
      }
      dp[i][j]   = minCost + ownCost(cj, commas[i]);
      back[i][j] = minK;
    }
  }

  // Viterbi backtrack.
  const path = new Array(n);
  path[n - 1] = dp[n - 1].indexOf(Math.min(...dp[n - 1]));
  for (let i = n - 1; i > 0; i--) {
    path[i - 1] = back[i][path[i]];
  }

  return path.map((j, i) => {
    const c = options[i][j];
    return { seed: c.seed, needsReview: Boolean(c._needsReview) };
  });
}

// ── smoothPausesBuffer ────────────────────────────────────────────────────────

// Silence-only edit constants (match pick_build_v3.py).
const PAUSE_CAP = 0.42;  // max duration for "natural" pauses (text's commas/। etc.)
const MID_PAUSE = 0.25;  // max duration for mid-phrase stops (no comma in text)
const FADE_S    = 0.015; // 15 ms fade at each cut point

/**
 * Apply linear fade-out to the last fadeSamples Int16LE samples in buf (mutates a copy).
 * @param {Buffer} buf   — Int16LE PCM samples (mutable copy expected)
 * @param {number} fadeSamples
 */
function applyFadeOut(buf, fadeSamples) {
  const n = buf.length / 2;
  const start = Math.max(0, n - fadeSamples);
  for (let i = start; i < n; i++) {
    const scale = (n - 1 - i) / fadeSamples;
    buf.writeInt16LE(Math.round(buf.readInt16LE(i * 2) * scale), i * 2);
  }
}

/**
 * Apply linear fade-in to the first fadeSamples Int16LE samples in buf (mutates a copy).
 * @param {Buffer} buf
 * @param {number} fadeSamples
 */
function applyFadeIn(buf, fadeSamples) {
  const actual = Math.min(fadeSamples, buf.length / 2);
  for (let i = 0; i < actual; i++) {
    const scale = i / fadeSamples;
    buf.writeInt16LE(Math.round(buf.readInt16LE(i * 2) * scale), i * 2);
  }
}

/**
 * Shorten long pauses in a raw PCM buffer. Silence-only edit — speech samples are
 * never changed. Matches the algorithm in pick_build_v3.py smooth_pauses().
 *
 *   - Keep the `commaCount` longest pauses up to PAUSE_CAP (0.42 s).
 *   - Shorten every other pause longer than MID_PAUSE (0.25 s) to MID_PAUSE.
 *   - Apply 15 ms fades at each cut point.
 *
 * When the pauses list is empty or all pauses are within the limits, returns the
 * original buffer unchanged (no copy).
 *
 * @param {Buffer} pcm          — raw Int16LE PCM (no WAV header)
 * @param {number} sampleRate   — e.g. 48000
 * @param {number} commaCount   — number of natural pauses in the text
 * @param {Array<{s:number, d:number}>} pauses — inner pauses from parseSilencedetectFull
 * @returns {Buffer}
 */
export function smoothPausesBuffer(pcm, sampleRate, commaCount, pauses) {
  if (!pauses || pauses.length === 0) return pcm;

  const fadeSamples = Math.round(FADE_S * sampleRate);

  // Decide the limit for each pause.
  // The commaCount longest pauses are "natural" (kept up to PAUSE_CAP).
  const sorted = [...pauses].sort((a, b) => b.d - a.d);
  const keepSet = new Set(sorted.slice(0, commaCount).map(p => p.s));

  // Work through pauses in time order.
  const inOrder = [...pauses].sort((a, b) => a.s - b.s);

  let anyShorter = false;
  for (const p of inOrder) {
    const limit = keepSet.has(p.s) ? PAUSE_CAP : MID_PAUSE;
    if (p.d > limit) { anyShorter = true; break; }
  }
  if (!anyShorter) return pcm;  // nothing to do — return original unchanged

  const segments = [];
  let cursor = 0;  // next sample index (not byte index) to write

  for (const p of inOrder) {
    const limit = keepSet.has(p.s) ? PAUSE_CAP : MID_PAUSE;
    if (p.d <= limit) continue;  // this pause is already short enough

    const pauseStartSmp = Math.round(p.s * sampleRate);
    const pauseEndSmp   = Math.round((p.s + p.d) * sampleRate);
    const keepSamples   = Math.round(limit * sampleRate);
    const half          = Math.floor(keepSamples / 2);

    // Emit samples from cursor up to the start of the pause.
    if (pauseStartSmp > cursor) {
      segments.push(pcm.subarray(cursor * 2, pauseStartSmp * 2));
    }

    // Left half of the kept silence with fade-out at the cut.
    const leftEnd = pauseStartSmp + half;
    const leftBuf = Buffer.from(pcm.subarray(pauseStartSmp * 2, leftEnd * 2));
    if (leftBuf.length > 0) {
      applyFadeOut(leftBuf, fadeSamples);
      segments.push(leftBuf);
    }

    // Right half with fade-in from the cut.
    const rightStart = pauseEndSmp - (keepSamples - half);
    const rightEnd   = pauseEndSmp;
    if (rightStart < rightEnd) {
      const rightBuf = Buffer.from(pcm.subarray(rightStart * 2, rightEnd * 2));
      applyFadeIn(rightBuf, fadeSamples);
      segments.push(rightBuf);
    }

    cursor = pauseEndSmp;
  }

  // Emit any remaining samples after the last processed pause.
  if (cursor * 2 < pcm.length) {
    segments.push(pcm.subarray(cursor * 2));
  }

  return Buffer.concat(segments);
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
 * Extended version of candidatePauses: returns full inner-pause details
 * (positions and durations) needed by pickNarration and smoothPausesBuffer.
 *
 * Returns { count, longest, totalPauseS, pauses: [{s, d}] }.
 * Used as the default fullPausesDetect / smoothPausesDetect injectable.
 *
 * @param {string} file  absolute path to a candidate WAV
 * @returns {Promise<{count:number|null, longest:number|null, totalPauseS:number, pauses:Array<{s:number,d:number}>}>}
 */
export async function candidateFullPauses(file) {
  const { stderr } = await ffmpeg(
    ['-i', file, '-af', `silencedetect=noise=${NOISE_DB}dB:d=${MIN_SILENCE_S}`, '-f', 'null', '-'],
    { timeoutMs: 30_000 }
  );
  const m = /Duration:\s+(\d+):(\d+):([\d.]+)/.exec(stderr);
  const total = m
    ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    : 0;
  return parseSilencedetectFull(stderr, total);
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
