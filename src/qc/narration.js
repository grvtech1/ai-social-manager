// QC check: for each narration unit actually used in the render, compare the
// selected take's Whisper-heard text against the unit's script text.
//
// Three-pass check (word-level, no single global ratio):
//   1. Latin key terms from script — must appear as whole tokens in heard.
//   2. Devanagari abbreviation sequences (एस वी सी) — reconstructed Latin
//      form (SVC) must appear as a whole word; ASVC does NOT count as SVC.
//   3. Content word alignment — script and heard tokenised, numbers normalised,
//      function words filtered, fuzzy LCS diff; only genuine substitutions warned.
//
// Never returns 'fail'. Skipped silently for uploaded/imported voice (no asset).
import { parseJson } from '../core/util.js';
import { keyTermsFor } from '../content/voice-pick.js';
import { roman, skel, skelRatio, normalizeNumbers } from '../voice/skeleton.js';

// Re-export for backward compatibility with tests that import from narration.js.
export { roman, skel, skelRatio, normalizeNumbers };

// ── Devanagari letter-name → Latin letter map ─────────────────────────────────
// Detects sequences like "एस वी सी" and reconstructs "SVC".

const DEV_LETTER = new Map([
  ['ए',    'A'], ['बी',     'B'], ['सी',   'C'], ['डी',   'D'],
  ['एफ',   'F'], ['जी',     'G'], ['एच',   'H'], ['आई',   'I'],
  ['जे',   'J'], ['एल',     'L'], ['एम',   'M'], ['एन',   'N'],
  ['ओ',    'O'], ['पी',     'P'], ['क्यू', 'Q'], ['आर',   'R'],
  ['एस',   'S'], ['टी',     'T'], ['यू',   'U'], ['वी',   'V'],
  ['डब्ल्यू', 'W'], ['एक्स', 'X'], ['वाई',  'Y'], ['ज़ेड', 'Z'],
  // 'के' (K) deliberately omitted — too ambiguous with the function word ke
]);

/**
 * Find consecutive 2+ Devanagari letter-name tokens and return them as
 * [{abbrev, tokens, start, end}] (end is exclusive).
 */
function findAbbrevSeqs(tokens) {
  const seqs = [];
  let i = 0;
  while (i < tokens.length) {
    if (DEV_LETTER.has(tokens[i])) {
      const start = i;
      const seqTokens = [];
      let abbrev = '';
      while (i < tokens.length && DEV_LETTER.has(tokens[i])) {
        abbrev    += DEV_LETTER.get(tokens[i]);
        seqTokens.push(tokens[i]);
        i++;
      }
      if (abbrev.length >= 2) seqs.push({ abbrev, tokens: seqTokens, start, end: i });
    } else {
      i++;
    }
  }
  return seqs;
}

// ── Word-level content alignment ──────────────────────────────────────────────
// Threshold: a word pair is a "match" if skelRatio >= this value.
// 0.5 is generous enough for ज़्यादातर/जातर (0.857) and ऑफ़िशियल/official (0.667)
// but strict enough to flag चला/लाकर (0.400) as a substitution.
const WORD_MATCH = 0.5;

/** True if this word is a function word (skel ≤ 1 char). */
function isFunctionWord(word) {
  return skel(word).length <= 1;
}

/**
 * Fuzzy LCS diff on two content-word lists (by skeleton similarity).
 * Returns [{type:'M'|'D'|'I', sIdx?, hIdx?}].
 * M = matched, D = deleted from script (unmatched), I = inserted in heard.
 */
function fuzzyDiff(scriptWords, heardWords) {
  const m = scriptWords.length, n = heardWords.length;
  // dp[i][j] = LCS match count for scriptWords[0..i-1] vs heardWords[0..j-1]
  const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (skelRatio(skel(scriptWords[i - 1]), skel(heardWords[j - 1])) >= WORD_MATCH) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }
  // Traceback
  const ops = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    if (
      i > 0 && j > 0 &&
      skelRatio(skel(scriptWords[i - 1]), skel(heardWords[j - 1])) >= WORD_MATCH &&
      dp[i][j] === dp[i - 1][j - 1] + 1
    ) {
      ops.unshift({ type: 'M', sIdx: i - 1, hIdx: j - 1 });
      i--; j--;
    } else if (j > 0 && dp[i][j] === dp[i][j - 1]) {
      ops.unshift({ type: 'I', hIdx: j - 1 });
      j--;
    } else {
      ops.unshift({ type: 'D', sIdx: i - 1 });
      i--;
    }
  }
  return ops;
}

// ── Check ─────────────────────────────────────────────────────────────────────

const mkCheck = (status, detail) => ({
  id:     'narration.matches_script',
  group:  'Voice',
  label:  'Narration heard matches script',
  status,
  detail,
  fix:    status === 'warn'
    ? 'Listen to the flagged unit(s) and re-pick a take if the wrong words were spoken.'
    : null,
});

/**
 * Run the three-pass check for one unit: key terms, abbreviation sequences,
 * and word-level content alignment.
 *
 * Returns an array of human-readable failure strings (empty = pass).
 */
function checkUnit(scriptText, heardText) {
  const failures = [];
  const normScript = normalizeNumbers(scriptText);
  const normHeard  = normalizeNumbers(heardText);

  // ── Pass 1: Latin key terms (exact whole-word) ────────────────────────────
  const keys = keyTermsFor(scriptText);
  const keyTermSkels = new Set(); // skels of failed key terms, to avoid double-reporting in pass 3
  for (const { text: term, pattern } of keys) {
    if (!pattern.test(heardText)) {
      failures.push(`expected '${term}' — not heard`);
      keyTermSkels.add(skel(term));
    }
  }

  // ── Pass 2: Devanagari abbreviation sequences ─────────────────────────────
  const scriptToks = normScript.split(/\s+/).filter(Boolean);
  const abbrevSeqs = findAbbrevSeqs(scriptToks);
  for (const { abbrev, tokens: seqToks } of abbrevSeqs) {
    // Accept: Latin form as whole word in heard
    if (new RegExp(`\\b${abbrev}\\b`, 'i').test(normHeard)) continue;
    // Accept: concatenated Devanagari form as a whole word in heard
    const devConcat = seqToks.join('');
    if (normHeard.split(/\s+/).includes(devConcat)) continue;
    // Neither found — find the closest heard word that contains the abbreviation
    const heardToks = normHeard.split(/\s+/);
    const closeWord = heardToks.find(w => w.toUpperCase().includes(abbrev));
    failures.push(closeWord
      ? `expected '${abbrev}' — heard '${closeWord}'`
      : `expected '${abbrev}' — not heard`);
  }

  // ── Pass 3: Word-level content alignment ─────────────────────────────────
  // Exclude content words already flagged by key terms (avoids double-reporting)
  const scriptContentWords = scriptToks.filter(w => !isFunctionWord(w) && !keyTermSkels.has(skel(w)));
  const heardContentWords  = normHeard.split(/\s+/).filter(w => w && !isFunctionWord(w) && !keyTermSkels.has(skel(w)));

  const ops = fuzzyDiff(scriptContentWords, heardContentWords);

  // Find D (deleted script words) and their neighboring I (inserted heard words)
  // by grouping consecutive D+I runs.
  const groupedFailures = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].type === 'D') {
      const dels = [];
      const ins  = [];
      while (k < ops.length && ops[k].type === 'D') dels.push(scriptContentWords[ops[k++].sIdx]);
      while (k < ops.length && ops[k].type === 'I') ins.push(heardContentWords[ops[k++].hIdx]);
      // Only report if at least one deletion
      if (dels.length > 0) groupedFailures.push({ dels, ins });
    } else {
      k++;
    }
  }

  for (const { dels, ins } of groupedFailures) {
    // Show original words exactly as they appear in the script/heard text.
    // Include the following function word as one level of context (e.g. "चला के").
    const expected = dels.map(w => {
      const origIdx = scriptToks.indexOf(w);
      const nextTok = origIdx >= 0 ? (scriptToks[origIdx + 1] ?? '') : '';
      const context = isFunctionWord(nextTok) && nextTok ? ' ' + nextTok : '';
      return w + context;
    });
    const heardPhrase = ins.join(' ');
    const heardPart   = heardPhrase ? ` — heard '${heardPhrase}'` : ' — not heard';
    failures.push(`expected '${expected.join(`', '`)}'${heardPart}`);
  }

  return failures;
}

/**
 * QC check: compares the selected take's Whisper-heard text against the unit's
 * script text using three passes (key terms, abbreviation sequences, word
 * alignment). Never returns 'fail'.
 */
export function narrationMatchesScriptCheck(db, version, _render) {
  const pkg              = version.package;
  const narrationAssetId = pkg.voice?.narrationAssetId;

  if (!narrationAssetId) {
    return mkCheck('pass',
      'No preserved voice run for this render: check applies only to IndicF5 / VoxCPM2 candidates.');
  }

  const row = db.get(
    "SELECT meta_json FROM assets WHERE id = ? AND kind = 'voice_narration'",
    narrationAssetId,
  );
  if (!row) {
    return mkCheck('pass', 'Voice narration asset not found in the database: check skipped.');
  }

  const meta         = parseJson(row.meta_json, {});
  const candidateSet = meta.voiceCandidates;
  if (!candidateSet?.units?.length) {
    return mkCheck('pass',
      'No candidate data in this narration asset: check skipped (imported or uploaded voice).');
  }

  const selections = meta.voiceSelections ?? [];
  const selMap     = new Map(selections.map(s => [s.unitId, s.candidateId]));

  const unitFailures = [];
  const skipped      = [];

  for (const unit of candidateSet.units) {
    const selectedId = selMap.get(unit.id)
      ?? unit.candidates.find(c => c.seed === unit.defaultSeed)?.id
      ?? unit.candidates[0]?.id;
    const candidate = unit.candidates.find(c => c.id === selectedId);

    if (!candidate || typeof candidate.heard !== 'string') {
      skipped.push(unit.id);
      continue;
    }

    const failures = checkUnit(unit.text, candidate.heard);
    if (failures.length > 0) {
      unitFailures.push(`${unit.id}: ${failures.join('; ')}`);
    }
  }

  if (skipped.length > 0 && unitFailures.length === 0) {
    return mkCheck('pass',
      `Narration heard matches script for all checked units (${skipped.length} unit(s) without heard text skipped).`);
  }
  if (unitFailures.length === 0) {
    return mkCheck('pass', 'Narration heard matches script for all checked units.');
  }

  const skipNote = skipped.length > 0 ? `; ${skipped.length} unit(s) without heard text skipped` : '';
  return mkCheck('warn', unitFailures.join('; ') + skipNote);
}
