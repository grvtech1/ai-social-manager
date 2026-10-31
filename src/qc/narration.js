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

// ── Consonant skeleton (JS port of pick_build.py) ─────────────────────────────

const CONS = new Map(Object.entries({
  'क': 'k',  'ख': 'kh', 'ग': 'g',  'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh','ज': 'j',  'झ': 'jh', 'ञ': 'n',
  'ट': 't',  'ठ': 'th', 'ड': 'd',  'ढ': 'dh', 'ण': 'n',
  'त': 't',  'थ': 'th', 'द': 'd',  'ध': 'dh', 'न': 'n',
  'प': 'p',  'फ': 'ph', 'ब': 'b',  'भ': 'bh', 'म': 'm',
  'य': 'y',  'र': 'r',  'ल': 'l',  'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's',  'ह': 'h',
}));

const NUKTA = new Map(Object.entries({
  'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z',
  'ड': 'r', 'ढ': 'rh', 'फ': 'f', 'य': 'y',
}));

const NUKTA_CH = '़'; // combining nukta
const VIRAMA   = '्'; // halant
const ANUSVARA = 'ं'; // anusvara (ं)
const CHANDRAB = 'ँ'; // chandrabindu (ँ)

/** Devanagari+Latin text → raw Roman-like phonetic string (no vowel stripping). */
export function roman(text) {
  const nfd = String(text ?? '').normalize('NFD');
  const out = [];
  for (let i = 0; i < nfd.length; i++) {
    const ch  = nfd[i];
    const nxt = nfd[i + 1] ?? '';
    if (CONS.has(ch)) {
      out.push(nxt === NUKTA_CH ? (NUKTA.get(ch) ?? CONS.get(ch)) : CONS.get(ch));
    } else if (ch === ANUSVARA) {
      out.push('n');
    } else if (ch === CHANDRAB) {
      // chandrabindu = pure vowel nasalisation; dropping it avoids spurious skeleton
      // differences when ASR transcribes आँख as आख.
    } else if (ch !== NUKTA_CH && ch !== VIRAMA) {
      out.push(ch);
    }
  }
  return out.join('');
}

/** Cross-script consonant skeleton: strips vowels, h, y; collapses runs. */
export function skel(text) {
  let s = roman(text).toLowerCase().replace(/tion/g, 'shn');
  s = s.replace(/ph/g, 'f')
       .replace(/x/g,  'ks')
       .replace(/q/g,  'k')
       .replace(/w/g,  'v')
       .replace(/z/g,  'j');
  s = s.replace(/c(?!h)/g, 'k');
  s = s.replace(/[^a-z]/g, '');
  s = s.replace(/[aeiouhy]/g, '');
  return s.replace(/(.)\1+/g, '$1');
}

/** LCS ratio matching Python difflib.SequenceMatcher.ratio() for skeleton strings. */
export function skelRatio(a, b) {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const m = a.length, n = b.length;
  let prev = new Uint32Array(n + 1);
  let curr = new Uint32Array(n + 1);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1] + 1
        : Math.max(prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }
  return (2 * prev[n]) / (m + n);
}

// ── Number normalisation ──────────────────────────────────────────────────────
// Converts Hindi/Devanagari number words to Arabic digits on both the script and
// heard side before comparison, so उनतीस↔29 and पाँच हज़ार↔5000 are equivalent.

const NUM_WORD = new Map([
  // Devanagari cardinals
  ['एक', '1'], ['दो', '2'], ['तीन', '3'], ['चार', '4'], ['पाँच', '5'], ['पांच', '5'],
  ['छह', '6'], ['सात', '7'], ['आठ', '8'], ['नौ', '9'], ['दस', '10'],
  ['ग्यारह', '11'], ['बारह', '12'], ['तेरह', '13'], ['चौदह', '14'], ['पंद्रह', '15'],
  ['सोलह', '16'], ['सत्रह', '17'], ['अठारह', '18'], ['उन्नीस', '19'],
  ['बीस', '20'], ['इक्कीस', '21'], ['बाईस', '22'], ['तेईस', '23'], ['चौबीस', '24'],
  ['पच्चीस', '25'], ['छब्बीस', '26'], ['सत्ताईस', '27'], ['अट्ठाईस', '28'],
  ['उनतीस', '29'], ['तीस', '30'],
  // Roman number words used in Devanagari text (version strings)
  ['टू', '2'], ['वन', '1'], ['थ्री', '3'], ['फोर', '4'], ['फ़ाइव', '5'],
  // Devanagari digit characters
  ['०', '0'], ['१', '1'], ['२', '2'], ['३', '3'], ['४', '4'],
  ['५', '5'], ['६', '6'], ['७', '7'], ['८', '8'], ['९', '9'],
  // Scale markers (resolved in second pass)
  ['हज़ार', 'HAZAR'], ['हजार', 'HAZAR'], ['hazaar', 'HAZAR'],
  ['लाख', 'LAKH'], ['lakh', 'LAKH'],
  // Decimal-point marker (for version strings)
  ['पॉइंट', 'POINT'], ['पाइंट', 'POINT'], ['point', 'POINT'],
]);

/**
 * Replace Hindi/Devanagari number words with Arabic digits in text.
 * Handles compound numbers (पाँच हज़ार → 5000) and version strings
 * (टू पॉइंट वन पॉइंट थ्री वन थ्री → 2.1.313).
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeNumbers(text) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);

  // Pass 1: word-by-word substitution (strip leading/trailing punctuation before
  // lookup so "थ्री," matches the same as "थ्री" in version-string contexts).
  const mapped = words.map(w => {
    const bare = w.replace(/^[,।॥!?;:'"]+|[,।॥!?;:'"]+$/g, '');
    const norm = NUM_WORD.get(bare) ?? NUM_WORD.get(bare.toLowerCase());
    return norm ?? w;
  });

  // Pass 2: combine scale words (N HAZAR → N*1000, N LAKH → N*lakh)
  const scaled = [];
  for (let i = 0; i < mapped.length; i++) {
    const curr = mapped[i];
    const nxt  = mapped[i + 1];
    if (nxt === 'HAZAR' && /^\d+$/.test(curr)) {
      scaled.push(String(Number(curr) * 1_000));
      i++;
    } else if (nxt === 'LAKH' && /^\d+$/.test(curr)) {
      scaled.push(String(Number(curr) * 100_000));
      i++;
    } else if (curr !== 'HAZAR' && curr !== 'LAKH') {
      scaled.push(curr);
    }
    // bare HAZAR/LAKH without a preceding digit → skip
  }

  // Pass 3: join digit + POINT + digit[…] chains into version/decimal tokens
  const joined = [];
  let i = 0;
  while (i < scaled.length) {
    const tok  = scaled[i];
    const next = scaled[i + 1];
    if (/^\d+$/.test(tok) && next === 'POINT') {
      // Start a decimal/version chain
      let version = tok;
      while (scaled[i + 1] === 'POINT') {
        i += 2; // step over POINT to the next segment
        // Collect consecutive digit tokens that form this segment (e.g. 3 1 3 → 313)
        let seg = scaled[i] ?? '';
        while (/^\d+$/.test(scaled[i + 1] ?? '')) {
          i++;
          seg += scaled[i];
        }
        version += '.' + seg;
      }
      joined.push(version);
      i++;
    } else if (tok === 'POINT') {
      joined.push('.');
      i++;
    } else {
      joined.push(tok);
      i++;
    }
  }

  return joined.join(' ');
}

// ── Human-readable romanisation (for warning messages) ───────────────────────
// Produces 'chala ke' style output by mapping Devanagari consonants + matras.

const MATRA = new Map([
  ['ा', 'a'],  // ā (AA)
  ['ि', 'i'],  // i
  ['ी', 'i'],  // ī
  ['ु', 'u'],  // u
  ['ू', 'u'],  // ū
  ['े', 'e'],  // e
  ['ै', 'ai'], // ai
  ['ो', 'o'],  // o
  ['ौ', 'au'], // au
  ['ृ', 'ri'], // ṛ
]);

/** Devanagari word → human-readable Roman string (e.g. चला → chala, के → ke). */
function displayRoman(word) {
  const nfd = String(word ?? '').normalize('NFD');
  const out = [];
  let i = 0;
  while (i < nfd.length) {
    const ch = nfd[i];
    if (CONS.has(ch)) {
      // Determine consonant (handle nukta)
      let cons;
      if (nfd[i + 1] === NUKTA_CH) {
        cons = NUKTA.get(ch) ?? CONS.get(ch);
        i += 2; // skip nukta
      } else {
        cons = CONS.get(ch);
        i++;
      }
      // Determine following vowel
      const after = nfd[i] ?? '';
      if (after === VIRAMA) {
        out.push(cons);
        i++;
      } else if (MATRA.has(after)) {
        out.push(cons + MATRA.get(after));
        i++;
      } else {
        out.push(cons + 'a'); // inherent vowel
      }
    } else if (ch === ANUSVARA || ch === CHANDRAB) {
      out.push('n');
      i++;
    } else if (ch === NUKTA_CH || ch === VIRAMA) {
      i++; // consumed above or stray
    } else if (MATRA.has(ch)) {
      i++; // stray matra
    } else {
      out.push(ch.toLowerCase()); // Latin chars, digits, spaces
      i++;
    }
  }
  return out.join('');
}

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
// Threshold: a word pair is a "match" if skelRatio > this value.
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
    const heardToks  = normHeard.split(/\s+/);
    const closeWord  = heardToks.find(w => w.toUpperCase().includes(abbrev)) ?? '?';
    failures.push(`expected '${abbrev}' — heard '${closeWord}'`);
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
    // Build expected phrase: romanise the deleted script word + following script
    // function word (one level of context, e.g. "chala ke" for "चला" + "के").
    const expected = dels.map((w, di) => {
      const roman_ = displayRoman(w);
      // Find the original position of this deleted word in scriptToks to get context
      const origIdx = scriptToks.indexOf(w);
      const nextTok = origIdx >= 0 ? (scriptToks[origIdx + 1] ?? '') : '';
      const context = isFunctionWord(nextTok) && nextTok ? ' ' + displayRoman(nextTok) : '';
      return roman_ + context;
    });
    const heardPhrase = ins.map(w => displayRoman(w)).join(' ');
    const heardPart   = heardPhrase ? ` — heard '${heardPhrase}'` : '';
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
