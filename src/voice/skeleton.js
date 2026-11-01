// Shared Devanagari/Latin consonant skeleton utilities.
//
// Ported from pick_build.py (Python reference). Used by:
//   src/qc/narration.js    — word-level alignment (skelRatio, skel, roman, normalizeNumbers)
//   src/content/voice-pick.js — good-takes filter (skelMatchRatio)
//
// Design notes:
//   • roman() drops chandrabindu (ँ) from the skeleton — pure vowel nasalisation
//     that ASR commonly omits (e.g. आँख transcribed as आख); anusvara (ं) keeps 'n'.
//   • skelRatio(a, b)       — LCS ratio on already-computed skeleton strings;
//                             fast for the short (2–6 char) word-level case.
//   • skelMatchRatio(h, t)  — Ratcliff/Obershelp ratio on full sentences;
//                             applies normalizeNumbers to both sides first so
//                             तीन ↔ 3 and उनतीस ↔ 29 score the same.

// ── Devanagari consonant map ──────────────────────────────────────────────────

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
const ANUSVARA = 'ं'; // anusvara (nasalises preceding vowel → n)
const CHANDRAB = 'ँ'; // chandrabindu (pure vowel nasalisation — dropped from skeleton)

// ── roman() ───────────────────────────────────────────────────────────────────

/**
 * Devanagari + Latin text → raw phonetic ASCII string (no vowel stripping yet).
 * Non-Devanagari characters (Latin, digits, punctuation) pass through unchanged.
 * Chandrabindu (ँ) is dropped; anusvara (ं) → 'n'.
 *
 * @param {string} text
 * @returns {string}
 */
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

// ── skel() ────────────────────────────────────────────────────────────────────

/**
 * Cross-script consonant skeleton.
 * 1. Romanise via roman().
 * 2. Fold phonetic equivalents (ph→f, x→ks, q→k, w→v, z→j, tion→shn).
 * 3. Strip non-alpha, strip vowels + h + y, collapse repeated chars.
 *
 * Matches pick_build.py skel().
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
  s = s.replace(/c(?!h)/g, 'k');
  s = s.replace(/[^a-z]/g, '');
  s = s.replace(/[aeiouhy]/g, '');
  return s.replace(/(.)\1+/g, '$1');
}

// ── skelRatio() ───────────────────────────────────────────────────────────────

/**
 * LCS ratio on two pre-computed skeleton strings.
 * Matches Python difflib.SequenceMatcher.ratio() for short strings.
 * Used by narration.js for per-word content alignment.
 *
 * @param {string} a  skeleton string
 * @param {string} b  skeleton string
 * @returns {number}  ratio in [0, 1]
 */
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

// ── normalizeNumbers() ────────────────────────────────────────────────────────
// Converts Hindi/Devanagari number words to Arabic digits on both the script and
// heard side before comparison, so उनतीस ↔ 29 and पाँच हज़ार ↔ 5000 are equivalent.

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
 * Strips leading/trailing punctuation from each token before lookup so
 * "थ्री," is treated the same as "थ्री".
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeNumbers(text) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);

  // Pass 1: word-by-word substitution (strip punctuation before lookup)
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
      let version = tok;
      while (scaled[i + 1] === 'POINT') {
        i += 2;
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

// ── skelMatchRatio() (Ratcliff/Obershelp, with number normalisation) ──────────

/**
 * Longest-common-substring within the slice [alo,ahi) × [blo,bhi).
 * Returns {i, j, k} where k is the match length (0 if none).
 * @internal
 */
function _longestMatch(a, b, alo, ahi, blo, bhi) {
  let besti = alo, bestj = blo, bestk = 0;
  const j2len = new Map();
  for (let i = alo; i < ahi; i++) {
    const next = new Map();
    for (let j = blo; j < bhi; j++) {
      if (a[i] !== b[j]) continue;
      const k = (j2len.get(j - 1) ?? 0) + 1;
      next.set(j, k);
      if (k > bestk) { besti = i - k + 1; bestj = j - k + 1; bestk = k; }
    }
    j2len.clear();
    for (const [k, v] of next) j2len.set(k, v);
  }
  return { i: besti, j: bestj, k: bestk };
}

/**
 * All non-adjacent matching blocks (Ratcliff/Obershelp, matches Python difflib).
 * @internal
 * @returns {Array<[number,number,number]>}
 */
function _matchingBlocks(a, b, alo = 0, ahi = a.length, blo = 0, bhi = b.length) {
  const { i, j, k } = _longestMatch(a, b, alo, ahi, blo, bhi);
  if (k === 0) return [];
  const blocks = [];
  if (alo < i && blo < j)         blocks.push(..._matchingBlocks(a, b, alo, i, blo, j));
  blocks.push([i, j, k]);
  if (i + k < ahi && j + k < bhi) blocks.push(..._matchingBlocks(a, b, i + k, ahi, j + k, bhi));
  return blocks;
}

/**
 * Consonant-skeleton similarity score between a heard transcript and a unit's
 * script text. Equivalent to:
 *   difflib.SequenceMatcher(None, skel(heard), skel(text)).ratio()
 *
 * Number normalisation is applied to both sides first so a take that says
 * "तीन"/"do" and one heard as "3"/"2" score the same (u04 fix).
 *
 * heard is capped at 4×text.length+200 chars before processing to guard against
 * DoS from unbounded heard strings (Security L3, Fix 1).
 *
 * Returns a value in [0, 1]; 1.0 = identical consonant skeletons.
 *
 * @param {string} heard  Whisper transcript of the take
 * @param {string} text   the unit's script text (Devanagari or mixed)
 * @returns {number}
 */
export function skelMatchRatio(heard, text) {
  const textStr  = String(text ?? '');
  const maxChars = 4 * textStr.length + 200;
  const a = skel(normalizeNumbers(String(heard ?? '').slice(0, maxChars)));
  const b = skel(normalizeNumbers(textStr));
  if (a.length === 0 && b.length === 0) return 1.0;
  const total = a.length + b.length;
  if (total === 0) return 1.0;
  const M = _matchingBlocks(a, b).reduce((s, [,, k]) => s + k, 0);
  return (2 * M) / total;
}
