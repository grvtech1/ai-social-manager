// source-numbers.mjs - reads the numbers of a source text WITH their signs, to prove a number on screen (lib/object-stop.mjs). When the text can be read in two ways ("Kota - 18 °C", "3,5",
// "10 -18") the number is dropped, not guessed: a refused object costs a retry, a wrong sign or size on screen costs trust. Pure, no I/O.
// Not judged here (the app's proof check does): the unit, and words that scale a number ("1.5 billion").
// A word of decrease or increase that is tied to a number ("fell by 18%", "18% ghat gaya", "rose 5") sets its sign; a written sign that disagrees with it, or two words that disagree, drop the number.

const INVISIBLE = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;        // soft hyphen, zero-width and direction marks: they may hide between a minus and its digits
// one written number: digits with groups by space ("1 500"), or with . , ' inside; digits of another script are found too, and never read as a value
const RUN = /\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,'’]\d+)*|\p{Nd}+/gu;
// what is read: 1234, 1,234,567 or 12,34,567 (lakh), with an optional .decimals; "3,5", "18,19", "0,500", "1 500" and "10.5.2026" are not
const PLAIN = /^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3})(?:\.\d+)?$/;
const SPOILED = /^e[-+−]?\d|^[^.;,\d]{0,20}\bbelow (?:zero|freezing)/i;                  // "1e5", "18 degrees below zero"

const CURRENCY = /(?:(?<!\p{L})(?:(?:US|A|C|S|HK|NZ)?\$|Rs\.?|INR|USD|EUR|GBP)|[₹€£¥])\s*$/iu;
const DASH = /([-‐‑‒–—―−﹣－])(\s*)$/u;
const MINUS_WORD = /(?<!\p{L})(?:minus|negative)\s*$/iu;
const NUMBER_END = /\d(?:\p{L}{1,4}|\s*(?:%|‰|°\s*[CFK]?|[₹$€£¥]))?$/iu;                  // "10", "5%", "10 °C", "10kWh": a dash after it makes a range
// words of change, English and Hinglish in Roman script (`kam` and `zyada` only after a number: "kam se kam 18" is "at least 18")
const DEC = 'fell|fall(?:s|ing|en)?|drop(?:s|ped|ping)?|declin(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|reduc(?:e|es|ed|ing|tion)|dip(?:s|ped|ping)?|down|lowered|lower|lost|cuts?|shr(?:ank|unk|ink|inks|inking)|slump(?:s|ed)?|plunge[ds]?|plunging|sank|sinks?|tumbl(?:e|es|ed)|ghat(?:a|i|e|na)|ghat\\s*gay[aei]|ghat\\s*gya|gir(?:a|i|e)|gir\\s*gay[aei]|gir\\s*gya|giravat|girawat|kam\\s+(?:hua|hui|hue|ho\\s*gay[aei]|hogay[aei]|ho\\s*gya|kiya|kiye)';
const INC = 'rose|ris(?:e|es|en|ing)|grew|grow(?:s|n|th|ing)?|increas(?:e|es|ed|ing)|up|gain(?:s|ed|ing)?|jump(?:s|ed|ing)?|surg(?:e|es|ed|ing)|climb(?:s|ed|ing)?|higher|rais(?:e|es|ed|ing)|hik(?:e|es|ed)|boost(?:s|ed)?|improv(?:e|es|ed|ement)|soar(?:s|ed|ing)?|spike[ds]?|badh(?:a|i|e|na|ot(?:ri|ari))|badh\\s*gay[aei]|badh\\s*gya|barh(?:a|i|e)|barh\\s*gay[aei]|izafa|vriddhi|zyada\\s+(?:hua|hui|hue)';
const FILL = '(?:by|of|about|around|nearly|almost|over|roughly|approximately|approx\\.?|just|another|further|sharply|slightly|steadily|again|a|an|the|as much as|lagbhag|karib|kareeb|takriban)';
const FOR_BEFORE = new RegExp(`(?<![\\p{L}\\d])(?:(${DEC})|(${INC}))(?:\\s+${FILL})*\\s*$`, 'iu');
const UNIT_WORD = '(?:(?!(?:of|the|in|on|at|and|to|from|is|was|are|by|for|a|an|has|have|had|will|ne|ko|me|mein|hai|tha|se|aur|par)(?![\\p{L}\\d]))\\p{L}{1,7}\\.?\\s+)';
const FOR_AFTER = new RegExp(`^\\s*(?:%|‰|°\\s*[CFK]?|percent|per\\s*cent|pc|pts?|points?)?\\s*${UNIT_WORD}?(?:(?:ki|ka|ke)\\s+)?(?:(${DEC}|less|fewer|cheaper|kam(?!\\s+se\\s+kam))|(${INC}|more|extra|costlier|zyada|jyada))(?![\\p{L}\\d])`, 'iu');
const WRITTEN_SIGN = /(?:[+＋\-‐‑‒–—―−﹣－]|(?<!\p{L})(?:minus|negative))\s*$/iu;

/** the direction a word of change gives the number at [at, at + len): 1, -1, null (no such word) or 'unclear' (two words that disagree) */
function direction(s, at, len) {
  const head = s.slice(0, at).replace(CURRENCY, '').replace(WRITTEN_SIGN, ''), b = FOR_BEFORE.exec(head), a = FOR_AFTER.exec(s.slice(at + len));
  const side = (m) => (m ? (m[1] !== undefined ? -1 : 1) : null), x = side(b), y = side(a);
  return x !== null && y !== null && x !== y ? 'unclear' : x ?? y;
}

const OPEN = /(?:^|[\s([{"'“‘:=<>≤≥~≈,;|→])$/u;                                          // after these a dash that touches its number is a minus

/** the sign of the dash that ends in `head` + dash + gap: 1 (a range), -1, 0 (cannot tell) or 'name' ("GPT-5") */
function dashSign(head, dash, gap, currency) {
  const spaced = /\s$/.test(head), h = head.trimEnd();
  if (NUMBER_END.test(h)) return spaced === (gap !== '') && !(spaced && dash === '−') ? 1 : 0;        // "10-18", "5% - 10%"; "10 -18" can be either
  if (dash === '—' || dash === '―' || MINUS_WORD.test(head)) return 0;
  if (OPEN.test(head.replace(CURRENCY, ''))) return gap === '' || (dash === '−' && !/\d\s*\p{L}{1,4}$/u.test(h)) ? -1 : 0;      // "- 18" may be a bullet or a separator; a real minus sign is not
  return /\p{L}$/u.test(head) && !currency && gap === '' ? 'name' : 0;
}

/** the sign the text before a number gives it: 1, -1, 0 (cannot tell) or 'name' (part of a name: "CO2", "GPT-5") */
function signOf(before) {
  const rest = before.replace(CURRENCY, ''), currency = rest !== before, dash = DASH.exec(rest);        // the sign may stand before the currency: "-$5", "−₹ 500"
  if (dash) return dashSign(rest.slice(0, dash.index), dash[1], dash[2], currency);
  const word = MINUS_WORD.exec(rest);
  if (word) return NUMBER_END.test(rest.slice(0, word.index).trimEnd()) || /non[-\s]*$/i.test(rest.slice(0, word.index)) ? 0 : -1;
  if (/±\s*$/.test(rest) || /[.,$]$/.test(before) && !currency || /[-‐‑‒–−]\s*\p{Lu}{1,3}[.$]?\s*$/u.test(rest)) return 0;      // "±5", ".5", "-CHF 5"
  return !currency && /\p{L}$/u.test(rest) ? 'name' : 1;
}

const YEAR = /^(?:19|20)\d{2}$/;
const YEAR_UNIT = /^(?:years?|yrs?|saal|sal|varsh|साल|वर्ष|AD|CE|FY)$/iu;
const isYearUnit = (unit) => typeof unit === 'string' && YEAR_UNIT.test(unit.trim());
/** whether the number at [at, at + len) is written with the unit: "2000 kWh", "2000kWh", "5%", "₹2000", "Rs 2000" */
function atUnit(s, at, len, unit) {
  const u = String(unit).trim();
  if (!u) return false;
  if (/^[₹$€£¥]$/.test(u)) return CURRENCY.test(s.slice(0, at).replace(DASH, '').replace(WRITTEN_SIGN, ''));
  const esc = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*${esc}(?![\\p{L}\\d])`, 'iu').test(s.slice(at + len)) || (u === '%' && /^\s*%/.test(s.slice(at + len)));
}

/** every number of a text, in order: { value: signed number, or null when it cannot be read for sure; name: true when it is part of a name } */
export function numberTokens(text, unit) {
  const s = String(text).replace(INVISIBLE, '');
  return [...s.matchAll(RUN)].map((m) => {
    const before = s.slice(0, m.index), dir = direction(s, m.index, m[0].length);
    let sign = signOf(before);
    if (sign !== 'name' && dir !== null) sign = dir === 'unclear' || sign !== 1 || /[+＋]\s*$/.test(before.replace(CURRENCY, '')) ? 0 : dir;      // a written sign next to a word of change: cannot tell
    const year = YEAR.test(m[0]) && sign === 1 && !isYearUnit(unit) && unit !== undefined && !atUnit(s, m.index, m[0].length, unit);      // "in 2026" does not prove 2,026 kWh
    const clear = sign !== 0 && !year && PLAIN.test(m[0]) && !SPOILED.test(s.slice(m.index + m[0].length));
    return { value: clear ? (sign === -1 ? -1 : 1) * Number(m[0].replace(/,/g, '')) : null, name: sign === 'name' };
  });
}

/** the signed numbers a text proves (with the shown unit: a year-like number counts only when it is written with that unit, or the unit is a year) */
export const signedNumbers = (text, unit) => numberTokens(text, unit).filter((n) => n.value !== null && !n.name).map((n) => n.value);
