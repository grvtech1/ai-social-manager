// QC check: for each narration unit actually used in the render, compare the
// selected take's Whisper-heard text against the unit's script text.
// Uses the cross-script consonant skeleton (JS port of pick_build.py's skel())
// and key-term checking from voice-pick.js.
// Only runs when IndicF5 / VoxCPM2 voice candidates exist for the render.
// Never returns 'fail' — he decides what to do with warnings.
import { parseJson } from '../core/util.js';
import { keyTermsFor } from '../content/voice-pick.js';

// ── Consonant skeleton ────────────────────────────────────────────────────────
// JS port of pick_build.py roman() + skel() (Cursor reel, 30 Oct 2026).
// Works on mixed Devanagari / Latin / Roman-Hinglish text; produces a compact
// consonant key that can be compared across scripts.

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

const NUKTA_CH  = '़'; // ़  combining nukta
const VIRAMA    = '्'; // ्  halant / virama
const ANUSVARA  = 'ं'; // ं  anusvara (nasal m/n)
const CHANDRAB  = 'ँ'; // ँ  chandrabindu

/** Devanagari+Latin mixed text → raw Roman-like phonetic string (no vowel stripping). */
export function roman(text) {
  const nfd = String(text ?? '').normalize('NFD');
  const out = [];
  for (let i = 0; i < nfd.length; i++) {
    const ch  = nfd[i];
    const nxt = nfd[i + 1] ?? '';
    if (CONS.has(ch)) {
      out.push(nxt === NUKTA_CH ? (NUKTA.get(ch) ?? CONS.get(ch)) : CONS.get(ch));
    } else if (ch === ANUSVARA || ch === CHANDRAB) {
      out.push('n');
    } else if (ch !== NUKTA_CH && ch !== VIRAMA) {
      out.push(ch);       // vowels, matras, Latin chars — pass through
    }
  }
  return out.join('');
}

/**
 * Cross-script consonant skeleton: produces a compact string usable for fuzzy
 * matching of the same text written in Devanagari vs Latin (Hinglish/English).
 * Matches Python's pick_build.py skel() exactly (verified against the Cursor reel).
 *
 * @param {string} text
 * @returns {string}
 */
export function skel(text) {
  let s = roman(text).toLowerCase().replace(/tion/g, 'shn');
  s = s.replace(/ph/g, 'f')
       .replace(/x/g,  'ks')
       .replace(/q/g,  'k')
       .replace(/w/g,  'v')
       .replace(/z/g,  'j');
  s = s.replace(/c(?!h)/g, 'k');   // 'c' not before 'h' → 'k'
  s = s.replace(/[^a-z]/g, '');    // strip digits, punctuation, non-Latin
  s = s.replace(/[aeiouhy]/g, ''); // strip vowels + h + y
  return s.replace(/(.)\1+/g, '$1'); // collapse runs of the same consonant
}

// ── LCS ratio (matches Python difflib.SequenceMatcher.ratio()) ───────────────

/**
 * Longest-common-subsequence ratio: 2 * |LCS| / (|a| + |b|).
 * For the short skeleton strings used in narration QC this equals Python's
 * difflib.SequenceMatcher ratio (verified numerically on Cursor-reel data).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} [0, 1]
 */
export function skelRatio(a, b) {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const m = a.length, n = b.length;
  // Rolling two-row DP to keep memory at O(n)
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

// ── Check ─────────────────────────────────────────────────────────────────────

/** Skeleton score below this → suspect mismatch; matches compare_units.py with margin. */
const MATCH_WARN_THRESHOLD = 0.96;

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
 * For the render's selected narration take per unit: compare what Whisper heard
 * against the unit's script text using consonant skeleton matching + Latin key
 * term checking.
 *
 * Skipped (pass with note) when:
 *   – no narrationAssetId on the version (uploaded / imported voice)
 *   – asset not found or has no candidate data
 *   – individual units where the heard field is absent
 *
 * Never returns 'fail' — always 'pass' or 'warn'.
 *
 * @param {object} db
 * @param {object} version   — { package: { voice: { narrationAssetId }, scenes } }
 * @param {object} _render   — present for symmetry with other check signatures
 * @returns {{ id, group, label, status, detail, fix }}
 */
export function narrationMatchesScriptCheck(db, version, _render) {
  const pkg               = version.package;
  const narrationAssetId  = pkg.voice?.narrationAssetId;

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

  const selections = meta.voiceSelections;    // [{unitId, candidateId}] or absent
  const selMap = new Map((selections ?? []).map(s => [s.unitId, s.candidateId]));

  const failures = [];
  const skipped  = [];

  for (const unit of candidateSet.units) {
    // Resolve the selected candidate: voiceSelections → defaultSeed → first candidate.
    const selectedId = selMap.get(unit.id)
      ?? unit.candidates.find(c => c.seed === unit.defaultSeed)?.id
      ?? unit.candidates[0]?.id;

    const candidate = unit.candidates.find(c => c.id === selectedId);

    if (!candidate || typeof candidate.heard !== 'string') {
      skipped.push(unit.id);
      continue;
    }

    const heard = candidate.heard;

    // 1. Latin key terms from the script text: each must appear as a whole word.
    const keys        = keyTermsFor(unit.text);
    const missingKeys = keys.filter(k => !k.pattern.test(heard));
    if (missingKeys.length > 0) {
      const term = missingKeys[0].text;
      failures.push(`${unit.id}: expected '${term}' — heard '${heard.slice(0, 70)}'`);
      continue;
    }

    // 2. Cross-script skeleton similarity: catch wrong Devanagari phrases.
    const score = skelRatio(skel(heard), skel(unit.text));
    if (score < MATCH_WARN_THRESHOLD) {
      failures.push(`${unit.id}: heard '${heard.slice(0, 70)}'`);
    }
  }

  if (skipped.length > 0 && failures.length === 0) {
    return mkCheck('pass',
      `Narration heard matches script for all checked units (${skipped.length} unit(s) without heard text skipped).`);
  }

  if (failures.length === 0) {
    return mkCheck('pass', 'Narration heard matches script for all checked units.');
  }

  const skipNote = skipped.length > 0
    ? `; ${skipped.length} unit(s) without heard text skipped`
    : '';
  return mkCheck('warn', failures.join('; ') + skipNote);
}
