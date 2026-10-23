// Privacy scanning for screen recordings: find, mask and track private content in OCR output.
// Pure module — no filesystem or network access. Raw OCR text is used here and then dropped;
// only masked labels leave this module.
import crypto from 'node:crypto';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Chat-list section headers recognised by the OCR engine
const CHAT_HEADER_RE = /^(recents?|chats?|history|today|yesterday|previous\s+(?:7|30)\s+days?)$/i;

// OTP context keywords on the same line or the line immediately before a digit run
// "code" too: "Your Instagram code is 482913" (security review, 24 Oct). An error code also gets blurred: harmless.
const OTP_KEYWORD_RE = /\b(otp|one[- ]time|passcode|pin|code|verification|confirm(?:ation)?)\b/i;

// Bank/account keywords — a digit run near these is a bank account number
const BANK_KEYWORD_RE = /\b(a\/c|account|acct|ifsc)\b/i;

// Minimum lengths / thresholds
const PHONE_DIGITS_MIN = 8;
const PHONE_DIGITS_MAX = 13;
const OTP_MIN = 4;
const OTP_MAX = 8;
const CARD_MIN = 13;
const CARD_MAX = 19;
const AADHAAR_DIGITS = 12;
const SECRET_GENERIC_MIN = 24; // generic mixed-case+digit token
const RANDOM_PATH_MIN = 24;    // URL path segment considered random

// Blur padding coefficients (spec §A)
const VPAD_RATIO = 0.35;
const HPAD_RATIO = 0.15;
const HPAD_FIXED = 6;
const MIN_BOX = 12;

// ---------------------------------------------------------------------------
// OCR normalisation helpers
// ---------------------------------------------------------------------------

// Fix OCR digit slips only (O→0, l/I→1 adjacent to a digit) WITHOUT removing
// spacing — used when we still need the spaces for pattern matching (e.g. card groups).
function fixDigitSlips(text) {
  let s = String(text);
  let prev;
  do {
    prev = s;
    s = s.replace(/(?<=\d)[Ol]|[Ol](?=\d)/g, (m) => (m === 'O' ? '0' : '1'));
    s = s.replace(/(?<=\d)I|I(?=\d)/g, '1');
  } while (s !== prev);
  return s;
}

// Replace common OCR digit slips AND remove spaces/dashes between consecutive
// digits. Iterates until stable. Use for patterns that need a clean digit run.
function normDigits(text) {
  let s = fixDigitSlips(String(text));
  let prev;
  do {
    prev = s;
    s = s.replace(/(\d)[ \t\-]+(\d)/g, '$1$2');
  } while (s !== prev);
  return s;
}

// Normalise a matched value to a stable key for cross-frame tracking:
// lower-case, collapse separators, apply digit-slip fixes.
function normaliseValue(text) {
  return normDigits(text.toLowerCase().replace(/[\s\-.()+]/g, ''));
}

// ---------------------------------------------------------------------------
// Union box
// ---------------------------------------------------------------------------

function unionBox(words) {
  if (!words || words.length === 0) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const w of words) {
    x1 = Math.min(x1, w.x);
    y1 = Math.min(y1, w.y);
    x2 = Math.max(x2, w.x + w.w);
    y2 = Math.max(y2, w.y + w.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}


// ---------------------------------------------------------------------------
// Luhn check for card detection
// ---------------------------------------------------------------------------

function luhn(digits) {
  let sum = 0;
  let odd = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (odd) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    odd = !odd;
  }
  return sum % 10 === 0;
}

// ---------------------------------------------------------------------------
// Secret patterns (checked in order; first match wins)
// ---------------------------------------------------------------------------

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_\-]{20,}\b/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{20,}\b/,
  /\brk_(?:live|test)_[A-Za-z0-9]{20,}\b/,
  /\bghp_[A-Za-z0-9]{36,}\b/,
  /\bgho_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{36,}\b/,
  /\bxox[abp]-[A-Za-z0-9\-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z\-_]{30,}\b/,
  /\bya29\.[A-Za-z0-9_\-]{50,}\b/,
  // JWT: three base64url segments separated by dots
  /\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\b/,
  /\bcs_(?:live|test)_[A-Za-z0-9]{20,}\b/,
];

// Generic: ≥24-char token with both upper+lower letters and at least one digit
const GENERIC_SECRET_RE = /\b(?=[A-Za-z0-9]{24,}\b)(?=[A-Za-z0-9]*[a-z])(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{24,}\b/;

function matchSecret(text) {
  for (const re of SECRET_PATTERNS) {
    const m = re.exec(text);
    if (m) return m;
  }
  return GENERIC_SECRET_RE.exec(text);
}

// ---------------------------------------------------------------------------
// Pattern matching for one line
// ---------------------------------------------------------------------------

// Sensitive URL params that make a link private
const LINK_PARAM_RE = /[?&](token|key|secret|session|sig|auth|code|password|otp)=/i;

// A URL whose path segment (after the last /) is ≥ RANDOM_PATH_MIN mixed chars
function isPrivateLink(url) {
  if (LINK_PARAM_RE.test(url)) return true;
  const pathM = url.match(/\/([A-Za-z0-9_\-]{24,})(?:[/?#]|$)/);
  return Boolean(pathM);
}

// Phone: Indian 10-digit (6-9 start) with optional +91/0 prefix, or international +cc
const INDIAN_PHONE_RE = /(?<!\d)(?:\+91[\s\-]?|0)?([6-9]\d{9})(?!\d)/;
const INTL_PHONE_RE   = /(?<!\d)(\+(?!91)[1-9]\d{1,2}[\s\-]?\d{7,12})(?!\d)/;

// Card: grouped 4-4-4-4 (13-19 digits total), or bare 13-19 digits that pass Luhn
const CARD_GROUPED_RE = /\b(\d{4})[\s\-](\d{4})[\s\-](\d{4})[\s\-](\d{1,7})\b/;

// Aadhaar: exactly 12 digits, optionally spaced 4-4-4
const AADHAAR_RE = /\b(\d{4})[\s\-]?(\d{4})[\s\-]?(\d{4})\b/;

// PAN card: ABCDE1234F (5 letters, 4 digits, 1 letter)
const PAN_RE = /\b([A-Z]{5}\d{4}[A-Z])\b/;

// IFSC: 4 uppercase letters + 0 + 6 alphanumeric
const IFSC_RE = /\b([A-Z]{4}0[A-Z0-9]{6})\b/;

// Bank account number: 9-18 digits
const BANK_ACCT_RE = /\b(\d{9,18})\b/;

// Email
const EMAIL_RE = /\b([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})\b/;

// UPI: localpart@provider with NO top-level domain (to distinguish from email). OCR noise on a filmed screen makes
// "word@word" often ("…answers@Qbre" on 23 Oct footage), so it counts only with a real UPI app's handle, or with a
// phone number before the @ (those IDs are private whatever the handle).
const UPI_RE = /\b([\w.\-]{2,}@[A-Za-z]{2,})\b(?!\.[A-Za-z])/;
const UPI_HANDLES = new Set(['okaxis', 'oksbi', 'okhdfcbank', 'okicici', 'ybl', 'ibl', 'axl', 'apl', 'yapl', 'paytm', 'pthdfc', 'ptsbi', 'ptaxis', 'ptyes', 'upi', 'fbl', 'kotak', 'kmbl', 'sbi', 'hdfcbank', 'icici', 'axisbank', 'axisb', 'yesbank', 'idfcbank', 'indus', 'pnb', 'barodampay', 'freecharge', 'jupiteraxis', 'waaxis', 'waicici', 'wahdfcbank', 'wasbi', 'naviaxis', 'slc', 'superyes', 'airtel', 'jio', 'postbank', 'aubank', 'federal', 'rbl', 'dbs', 'citi', 'hsbc', 'sc', 'boi', 'cnrb', 'ubi', 'mahb', 'idbi', 'uco', 'iob', 'centralbank']);
const isUpiId = (id) => {
  const [local, handle] = id.split('@');
  return UPI_HANDLES.has(String(handle).toLowerCase()) || /^\+?\d{10,12}$/.test(local);
};

// URL (for link detection)
const URL_RE = /https?:\/\/\S+/g;

// OTP: 4-8 standalone digits
const OTP_DIGITS_RE = /\b(\d{4,8})\b/;

// ---------------------------------------------------------------------------
// Classify one line (returns array of {kind, text, match} or empty)
// ---------------------------------------------------------------------------

// Lines that look like a date/time to avoid false positives
const DATE_RE   = /\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/;
const TIME_RE   = /\b\d{1,2}:\d{2}(?::\d{2})?\b/;
// Price-like: currency symbol before digits
const PRICE_RE  = /[₹$€£]\s*[\d,]+/;

function classifyLine(lineText, prevLineText, nextLineText) {
  const results = [];
  // Normalised version: OCR slips fixed, separators between digits removed
  const norm = normDigits(lineText);

  // --- email (check before UPI to match the longer pattern first) ---
  {
    const m = EMAIL_RE.exec(lineText);
    if (m) {
      results.push({ kind: 'email', text: m[1], match: m });
      return results;
    }
  }

  // --- link ---
  {
    const re = new RegExp(URL_RE.source, 'g');
    let m;
    while ((m = re.exec(lineText)) !== null) {
      if (isPrivateLink(m[0])) {
        results.push({ kind: 'link', text: m[0], match: m });
        return results;
      }
    }
  }

  // --- secret (before generic digit patterns so sk- keys are not misparsed) ---
  {
    const m = matchSecret(lineText);
    if (m) {
      results.push({ kind: 'secret', text: m[0], match: m });
      return results;
    }
  }

  // --- PAN: 5 letters + 4 digits + 1 letter, exact ---
  {
    const m = PAN_RE.exec(lineText);
    if (m) {
      results.push({ kind: 'pan', text: m[1], match: m });
      return results;
    }
  }

  // --- IFSC ---
  {
    const m = IFSC_RE.exec(lineText);
    if (m) {
      results.push({ kind: 'bank', text: m[1], match: m });
      return results;
    }
  }

  // --- card: 4-4-4-4 grouping; try original text first, then with digit slips fixed ---
  {
    const slipFixed = fixDigitSlips(lineText); // slips replaced, spaces kept
    const m = CARD_GROUPED_RE.exec(lineText) ?? CARD_GROUPED_RE.exec(slipFixed);
    if (m) {
      // Count only digit characters (after fixing slips) for the length check
      const digits = normDigits(m[1] + m[2] + m[3] + m[4]).replace(/\D/g, '');
      if (digits.length >= CARD_MIN && digits.length <= CARD_MAX) {
        results.push({ kind: 'card', text: m[0], match: m });
        return results;
      }
    }
  }

  // --- phone BEFORE aadhaar: +91/0 prefix or 6-9 start is a strong phone signal ---
  {
    const mIndian = INDIAN_PHONE_RE.exec(norm);
    if (mIndian) {
      results.push({ kind: 'phone', text: mIndian[0], match: mIndian });
      return results;
    }
    const mIntl = INTL_PHONE_RE.exec(norm);
    if (mIntl) {
      results.push({ kind: 'phone', text: mIntl[1], match: mIntl });
      return results;
    }
  }

  // --- bank account (keyword on same line) — before aadhaar so "Account: 123…" wins ---
  {
    if (BANK_KEYWORD_RE.test(lineText)) {
      const m = BANK_ACCT_RE.exec(norm);
      if (m) {
        results.push({ kind: 'bank', text: m[1], match: m });
        return results;
      }
    }
  }

  // --- aadhaar: exactly 12 digits in 4-4-4 format (no +91 prefix, no date) ---
  {
    const m = AADHAAR_RE.exec(norm);
    if (m) {
      const digits = normDigits(m[1] + m[2] + m[3]).replace(/\D/g, '');
      // Reject if the match is part of a longer unbroken digit run
      const around = norm.slice(Math.max(0, m.index - 1), m.index + m[0].length + 1);
      const extraDigit = /\d{13,}/.test(around.replace(/[\s\-]/g, ''));
      if (digits.length === AADHAAR_DIGITS && !DATE_RE.test(lineText) && !extraDigit) {
        results.push({ kind: 'aadhaar', text: m[0], match: m });
        return results;
      }
    }
  }

  // --- OTP (keyword on same line or immediately before) ---
  {
    if (OTP_KEYWORD_RE.test(lineText) || (prevLineText && OTP_KEYWORD_RE.test(prevLineText))) {
      const m = OTP_DIGITS_RE.exec(lineText);
      if (m) {
        results.push({ kind: 'otp', text: m[1], match: m });
        return results;
      }
    }
  }

  // --- UPI (localpart@provider without TLD) ---
  {
    const m = UPI_RE.exec(lineText);
    if (m && isUpiId(m[1])) {
      results.push({ kind: 'upi', text: m[1], match: m });
      return results;
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// findPrivate
// ---------------------------------------------------------------------------

/**
 * Scan one OCR'd frame page for private content.
 * Returns [{ kind, label, box: { x, y, w, h }, vk }]. `vk` tells two values apart (a salted hash of the value, so the
 * same email on the next frame is the same item and "Not private" frees only that value); it is never the value.
 * Raw OCR text is used only here and never returned.
 */
export function findPrivate(page, { phrases = [], salt = '' } = {}) {
  const { lines = [] } = page;
  const valueKey = (kind, value) => crypto.createHash('sha256').update(`${salt}\n${kind}\n${value}`).digest('hex').slice(0, 16);
  const results = detectChatLists(lines, page.w).map((c) => ({ kind: c.kind, label: c.label, box: c.box, vk: valueKey(c.kind, c.value) }));

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // Skip the chat-list header itself (already handled structurally)
    if (CHAT_HEADER_RE.test(line.text.trim())) continue;
    // A line with anything private in it is blurred whole: a second value on it, or a word OCR split off with its
    // punctuation ("43210."), is never left sharp (security review, 24 Oct).
    const box = unionBox(line.words);
    if (!box) continue;
    for (const c of allFinds(line.text, i > 0 ? lines[i - 1].text : null)) {
      results.push({ kind: c.kind, label: maskLabel(c.kind, c.text), box, vk: valueKey(c.kind, normaliseValue(c.text)) });
    }
    phrases.forEach((phrase, k) => {
      if (phraseMatch(line.text, phrase)) results.push({ kind: 'phrase', label: `always-blur word #${k + 1}`, box, vk: valueKey('phrase', String(k)) });
    });
  }

  return results;
}

// Every private value on one line, of every kind: classifyLine finds the first, which is then taken out of the text
// and the line looked at again (it stops on its own, or when a value it normalised cannot be taken out).
const MAX_FINDS_PER_LINE = 12;
function allFinds(lineText, prevText) {
  const finds = [];
  let rest = lineText;
  for (let n = 0; n < MAX_FINDS_PER_LINE; n += 1) {
    const [c] = classifyLine(rest, prevText, null);
    if (!c) break;
    finds.push(c);
    const without = rest.replace(c.text, ' '.repeat(c.text.length));
    if (without === rest) break;
    rest = without;
  }
  return finds;
}

// ---------------------------------------------------------------------------
// Chat-list detection
// ---------------------------------------------------------------------------

// A chat list is its header's own column: at least this many lines under it (a new account's sidebar may hold two)...
const MIN_CHAT_LINES = 2;
// ...whose left edges sit within this share of the frame's width of the header's (a list is left-aligned)...
const CHAT_COLUMN_SLACK = 0.05;
// ...each no further below the one before than this many line heights (a bigger gap ends the list)...
const CHAT_MAX_GAP = 2.5;
// ...and real text: shorter "lines" are OCR noise (a key on a filmed keyboard, an icon).
const CHAT_MIN_CHARS = 3;

const linePos = (line) => {
  const top = Math.min(...line.words.map((w) => w.y));
  const bottom = Math.max(...line.words.map((w) => w.y + w.h));
  return { left: Math.min(...line.words.map((w) => w.x)), top, bottom, height: bottom - top };
};

/**
 * Chat history lists (a sidebar's Recents / Today / Yesterday): each known header line with at least MIN_CHAT_LINES
 * left-aligned lines close under it. The box covers those lines only (never the rest of the frame), so a card of
 * features next to it, or a keyboard filmed below the screen, is never swept in.
 */
function detectChatLists(lines, frameW) {
  const real = lines.filter((l) => l.words.length > 0 && l.text.trim().length >= CHAT_MIN_CHARS);
  const out = [];
  for (const header of real.filter((l) => CHAT_HEADER_RE.test(l.text.trim()))) {
    const h = linePos(header);
    const below = real
      .filter((l) => l !== header)
      .map((l) => ({ line: l, pos: linePos(l) }))
      .filter(({ pos }) => pos.top >= h.bottom - h.height * 0.25 && Math.abs(pos.left - h.left) <= CHAT_COLUMN_SLACK * (frameW || 1000))
      .sort((a, b) => a.pos.top - b.pos.top);
    const list = [];
    let prevBottom = h.bottom;
    for (const item of below) {
      if (item.pos.top - prevBottom > CHAT_MAX_GAP * Math.max(h.height, 1)) break;
      list.push(item.line);
      prevBottom = item.pos.bottom;
    }
    if (list.length < MIN_CHAT_LINES) continue;
    const items = list.filter((l) => !CHAT_HEADER_RE.test(l.text.trim()));
    const box = unionBox(items.flatMap((l) => l.words));
    // `value` (its titles) only tells one list from another in findPrivate's hash; it is never returned.
    if (box) out.push({ kind: 'chat_list', label: 'chat list', box, value: items.map((l) => l.text.toLowerCase()).join('\n') });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The blur itself
// ---------------------------------------------------------------------------

// The frame shrunk this many times and blown back up: each block becomes one averaged colour, larger than a line of
// screen text, so no letter survives (the clean copy holds no trace of what was hidden).
const BLUR_BLOCK = 40;
// Then softened, so it reads as a frosted blur rather than squares.
const BLUR_SOFTEN = 6;
// The mask's soft edge, drawn outside each box: inside the box the blur is complete. (delogo smeared long streaks
// across big boxes, a chat list, on 23 Oct footage.)
const MASK_FEATHER = 6;

/** The FFmpeg filter graph that blurs `windows` of a w×h video, from [0:v] to [v]; '' with nothing to blur. */
export function blurGraph(windows, { w, h }) {
  if (!windows.length) return '';
  const boxes = windows.map((b) => {
    const x = Math.max(0, Math.round(b.x - MASK_FEATHER));
    const y = Math.max(0, Math.round(b.y - MASK_FEATHER));
    const bw = Math.min(w - x, Math.round(b.w + 2 * MASK_FEATHER));
    const bh = Math.min(h - y, Math.round(b.h + 2 * MASK_FEATHER));
    return `drawbox=x=${x}:y=${y}:w=${bw}:h=${bh}:color=white:t=fill:enable='between(t,${b.t0.toFixed(2)},${b.t1.toFixed(2)})'`;
  });
  // Big text (a headline-sized email) needs bigger blocks: never smaller than 3/4 of the tallest box.
  const block = Math.max(BLUR_BLOCK, Math.ceil(Math.max(...windows.map((b) => b.h)) * 0.75));
  return [
    '[0:v]split=3[base][src][m]',
    `[src]scale=${Math.max(2, Math.ceil(w / block))}:${Math.max(2, Math.ceil(h / block))}:flags=area,scale=${w}:${h}:flags=bilinear,boxblur=${BLUR_SOFTEN}:1[soft]`,
    // drawbox paints grey in TV levels (16 black, 235 white): the lut makes the mask 0 / 255, so outside a box nothing
    // of the blur shows and inside it nothing of the detail does.
    `[m]format=gray,drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill,${boxes.join(',')},lut=c0='if(gt(val,127),255,0)',boxblur=${MASK_FEATHER}:1[mask]`,
    '[soft][mask]alphamerge[blur]',
    '[base][blur]overlay=0:0:format=auto,format=yuv420p[v]',
  ].join(';');
}

// ---------------------------------------------------------------------------
// Phrase matching with edit-distance tolerance
// ---------------------------------------------------------------------------

function editDistance(a, b) {
  const la = a.length;
  const lb = b.length;
  const row = Array.from({ length: lb + 1 }, (_, i) => i);
  for (let i = 1; i <= la; i += 1) {
    let prev = i;
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const next = Math.min(prev + 1, row[j] + 1, row[j - 1] + cost);
      row[j - 1] = prev;
      prev = next;
    }
    row[lb] = prev;
  }
  return row[lb];
}

function phraseMatch(lineText, phrase) {
  const lower = lineText.toLowerCase();
  const target = phrase.toLowerCase();
  const maxDist = Math.max(1, Math.floor(target.length / 8));
  // Try substring match first (exact, case-insensitive)
  if (lower.includes(target)) return phrase;
  // Try sliding window of same length for OCR slip tolerance
  for (let i = 0; i <= lower.length - target.length; i += 1) {
    const window = lower.slice(i, i + target.length);
    if (editDistance(window, target) <= maxDist) return lineText.slice(i, i + target.length);
  }
  return null;
}

// ---------------------------------------------------------------------------
// maskLabel
// ---------------------------------------------------------------------------

/**
 * Return a label that identifies the kind of private data without exposing
 * the full value. Never more than 2 visible characters at each end of the
 * sensitive portion, and never the full value.
 */
export function maskLabel(kind, text) {
  const s = String(text ?? '');
  switch (kind) {
    case 'email': {
      // Enough to tell two emails apart in Studio: the first letter and the ending (.com, .in). Never the domain
      // (a work domain names his employer) and never a one-letter address in full.
      const atIdx = s.indexOf('@');
      if (atIdx < 0) return bulletMask(s, 1, 1);
      const tld = (s.slice(atIdx).match(/\.[A-Za-z]{2,}$/) ?? [''])[0];
      return `${s.slice(0, 1)}•••@•••${tld}`;
    }
    case 'phone': {
      // Show +91 or first digit, mask middle, show last 2 digits
      const prefixM = s.match(/^(\+\d{1,3}[\s\-]?|0)/);
      const prefix = prefixM ? prefixM[0] : '';
      const rest = s.slice(prefix.length).replace(/[\s\-]/g, '');
      if (rest.length <= 3) return `${prefix}${'•'.repeat(3)}`;
      return `${prefix}${rest.slice(0, 1)}${'•'.repeat(Math.max(3, rest.length - 3))}${rest.slice(-2)}`;
    }
    case 'card': {
      const digits = normDigits(s).replace(/\D/g, '');
      return `${'•'.repeat(digits.length - 4)} ${digits.slice(-4)}`;
    }
    case 'aadhaar': {
      // The last 4 only, as UIDAI's own masked Aadhaar shows (8 digits plus the check digit left ~1,000 guesses).
      const digits = normDigits(s).replace(/\D/g, '');
      return `•••• •••• ${digits.slice(-4)}`;
    }
    case 'pan':
      return `${s.slice(0, 2)}${'•'.repeat(s.length - 4)}${s.slice(-2)}`;
    case 'bank': {
      // IFSC: show prefix (4 letters); account: show last 4
      if (/^[A-Z]{4}0/.test(s)) return `${s.slice(0, 4)}${'•'.repeat(s.length - 4)}`;
      return `${'•'.repeat(Math.max(3, s.length - 4))}${s.slice(-4)}`;
    }
    case 'secret': {
      // Show known prefix (sk-, AKIA, etc.), mask the rest
      const prefixM = s.match(/^(sk[-_][a-z0-9]*[-_]?|rk[-_]|ghp_|gho_|github_pat_|xox[abp]-|AKIA|AIza|ya29\.|eyJ|cs_(?:live|test)_)/i);
      if (prefixM) {
        const pfx = prefixM[0];
        return `${pfx.slice(0, Math.min(pfx.length, 6))}${'•'.repeat(3)}`;
      }
      return bulletMask(s, 2, 2);
    }
    case 'otp':
      return '•'.repeat(s.replace(/\s/g, '').length);
    case 'upi': {
      const atIdx = s.indexOf('@');
      if (atIdx < 0) return bulletMask(s, 1, 1);
      const local = s.slice(0, atIdx);
      const provider = s.slice(atIdx);
      return `${local.slice(0, 1)}${'•'.repeat(Math.max(2, local.length - 1))}${provider}`;
    }
    case 'link':
      return bulletMask(s, 8, 0);
    case 'phrase':
      // Never a letter or the length of his own words: findPrivate labels them "word #n" (their place in Setup).
      return 'always-blur word';
    case 'chat_list':
      return 'chat list';
    default:
      return bulletMask(s, 2, 2);
  }
}

function bulletMask(s, showStart, showEnd) {
  const total = s.length;
  if (total <= showStart + showEnd + 2) return `${s.slice(0, 1)}${'•'.repeat(3)}`;
  const middle = total - showStart - showEnd;
  return `${s.slice(0, showStart)}${'•'.repeat(Math.max(3, middle))}${showEnd > 0 ? s.slice(-showEnd) : ''}`;
}

// ---------------------------------------------------------------------------
// privacyTracks
// ---------------------------------------------------------------------------

// The same detail gone from the screen this long (seconds) and back is a new appearance: a blur of its own, not one
// stretched over everything in between. Shorter gaps are OCR missing it on a frame or two, and stay one track.
const TRACK_GAP = 3;

/**
 * Track private items across sampled frames. page=null means unchanged (not read).
 * Returns items = [{ id, kind, label, vk, t0, t1, keys: [{ t, box }] }].
 * An item's time runs from the frame read before it was first seen to the frame read after it was last seen: between
 * two frames read nobody knows when it appeared (typing changes too little to make a frame be read), so the blur
 * covers the whole gap. `salt` makes `vk` (findPrivate) differ between recordings.
 */
export function privacyTracks(samples, { step, duration, phrases = [], salt = '' }) {
  // Every appearance, in order (its id is given at the end: p1, p2, … per scan), and the open one per trackKey.
  const tracks = [];
  const byKey = new Map();
  const readTimes = samples.filter((s) => s.page !== null && s.page !== undefined).map((s) => s.t);
  const readBefore = (t) => readTimes.filter((r) => r < t).at(-1) ?? 0;
  const readAfter = (t) => readTimes.find((r) => r > t) ?? duration;

  let lastPage = null;
  let lastDetections = [];

  for (const sample of samples) {
    let detections;
    if (sample.page !== null && sample.page !== undefined) {
      lastPage = sample.page;
      detections = findPrivate(lastPage, { phrases, salt });
      lastDetections = detections;
    } else {
      // Unchanged frame: carry forward the last known detections
      detections = lastDetections;
    }

    // Match each detection to a tracked item or create a new one
    for (const det of detections) {
      // The same value (by its salted hash), never just the same masked label: two emails starting with "g" differ.
      const trackKey = `${det.kind}:${det.vk}`;

      const open = byKey.get(trackKey);
      if (open && sample.t - open.lastT <= TRACK_GAP) {
        const item = open;
        item.lastT = sample.t;
        // Add a new key position only when the box has moved significantly
        const lastKey = item.keys.at(-1);
        if (!lastKey || boxMoved(lastKey.box, det.box)) {
          item.keys.push({ t: sample.t, box: det.box });
        } else {
          // Still present, update time only
          lastKey.t = sample.t;
        }
      } else {
        const item = { kind: det.kind, label: det.label, vk: det.vk, firstT: sample.t, lastT: sample.t, keys: [{ t: sample.t, box: det.box }] };
        tracks.push(item);
        byKey.set(trackKey, item);
      }
    }
  }

  // Never less than a step either side (a frame read right next to it), plus a little after its last frame.
  return tracks.map((item, i) => ({
    id: `p${i + 1}`,
    kind: item.kind,
    label: item.label,
    vk: item.vk,
    t0: Math.max(0, Math.round(Math.min(readBefore(item.firstT), item.firstT - step) * 100) / 100),
    t1: Math.min(duration, Math.round((Math.max(readAfter(item.lastT), item.lastT + step) + 0.15) * 100) / 100),
    keys: item.keys,
  }));
}

function boxMoved(a, b) {
  return Math.abs(a.x - b.x) > 8 || Math.abs(a.y - b.y) > 8;
}

// ---------------------------------------------------------------------------
// blurWindows
// ---------------------------------------------------------------------------

/**
 * Convert tracked items into blur windows (the boxes blurGraph blurs, each for its time).
 * Returns [{ x, y, w, h, t0, t1, item }].
 * Kept items (his "Not private", matched by kind + vk: that value only) are skipped.
 */
export function blurWindows(items, { w: frameW, h: frameH, keep = [] }) {
  const keepSet = new Set(keep.filter((k) => k.vk).map((k) => `${k.kind}:${k.vk}`));
  const windows = [];

  for (const item of items) {
    if (item.vk && keepSet.has(`${item.kind}:${item.vk}`)) continue;
    if (item.keys.length === 0) continue;

    // Swept union of all detected boxes for this item
    const allBoxes = item.keys.map((k) => k.box);
    const swept = unionBoxes(allBoxes);
    if (!swept) continue;

    // Padding based on the height of the FIRST key box (spec: box height)
    const refH = item.keys[0].box.h;
    const vpad = Math.round(VPAD_RATIO * refH);
    const hpad = Math.round(HPAD_RATIO * refH + HPAD_FIXED);

    let bx = swept.x - hpad;
    let by = swept.y - vpad;
    let bw = swept.w + 2 * hpad;
    let bh = swept.h + 2 * vpad;

    // Minimum size
    if (bw < MIN_BOX) bw = MIN_BOX;
    if (bh < MIN_BOX) bh = MIN_BOX;

    // Clamp to 1 px inside the frame
    bx = Math.max(1, bx);
    by = Math.max(1, by);
    if (bx + bw > frameW - 1) bw = frameW - 1 - bx;
    if (by + bh > frameH - 1) bh = frameH - 1 - by;
    // Re-apply minimum after clamping (keep positive)
    if (bw < 1) bw = 1;
    if (bh < 1) bh = 1;

    windows.push({
      x: Math.round(bx),
      y: Math.round(by),
      w: Math.round(bw),
      h: Math.round(bh),
      t0: item.t0,
      t1: item.t1,
      item: item.id,
    });
  }

  return windows;
}

function unionBoxes(boxes) {
  if (!boxes || boxes.length === 0) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const b of boxes) {
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
