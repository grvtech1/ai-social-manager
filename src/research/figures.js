// Figures and dates in a text, and figures worked out from others. A figure is a value with a unit: "$0.60" is "$0.6",
// "10 lakh" is "1M", "34 ghante" is "34 hours" and "36 months" is not "36 hours". 18 Oct 2026: the facts check called
// "$0.60" missing from a page that says "$0.6", and every ₹ price worked out from a US price and a stated rate
// ("$1 = ₹94.96") "not in its source".

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}(?:,?\\s+(\\d{4}))?\\b`, 'gi');
const MONTH_DAY = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'gi');
// Digits that are not a figure: an ISO date (2026-10-16) or a clock time (01:00).
const NOT_FIGURES = [/\b\d{4}-\d{2}-\d{2}\b/g, /\b\d{1,2}:\d{2}\b/g];
// A figure: 41, 41.5, 23,000, ₹1,499, $0.60, 72%, 10 lakh, $10M, 2.5x. Never the tail of a word or a version tag
// ("A20", "v1.1").
const NUMBER = /(?:([₹$€£])\s?)?(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?!\d)(?:\s?(%)|\s?(percent|per\s?cent|crore|lakh|million|billion|bn|mn)\b|([kmbx])\b)?/gi;
const SIZE = { crore: 1e7, lakh: 1e5, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, k: 1e3 };
// The word after a figure that says what it counts, in English or Hinglish ("34 hours", "34 ghante", "48MP").
const UNIT_WORDS = {
  h: ['h', 'hr', 'hrs', 'hour', 'hours', 'ghanta', 'ghante', 'ghanton'], // hinglish-ok: unit-word list for parsing Hinglish figure text in scripts/sources (not UI)
  min: ['min', 'mins', 'minute', 'minutes', 'minat'],
  s: ['sec', 'secs', 'second', 'seconds'],
  day: ['day', 'days', 'din'],
  week: ['week', 'weeks', 'hafta', 'hafte'],
  month: ['month', 'months', 'mahina', 'mahine', 'mahino'],
  year: ['year', 'years', 'yr', 'yrs', 'saal'],
  gb: ['gb'], tb: ['tb'], mb: ['mb'], mp: ['mp', 'megapixel', 'megapixels'], mah: ['mah'], fps: ['fps'], hz: ['hz'], nm: ['nm', 'nanometer'], mm: ['mm'], cm: ['cm'],
  tokens: ['token', 'tokens'],
  pt: ['point', 'points', 'pts', 'percentage'],
  '₹': ['rupee', 'rupees', 'rs', 'inr'],
  $: ['dollar', 'dollars', 'usd'],
  x: ['guna', 'times'],
};
const UNIT_OF = Object.fromEntries(Object.entries(UNIT_WORDS).flatMap(([unit, ws]) => ws.map((w) => [w, unit])));

const monthOf = (word) => MONTHS.findIndex((m) => m.startsWith(String(word).toLowerCase().replace(/\.$/, '').slice(0, 3)));

/** The dates in a text: [{ text, index, day, month (0–11), year|null }]. */
export function datesIn(text) {
  const out = [];
  const seen = new Set();
  const add = (m, day, mon, year) => {
    const month = monthOf(mon);
    const d = Number(day);
    if (month < 0 || d < 1 || d > 31) return;
    const key = `${m.index}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ text: m[0], index: m.index, day: d, month, year: year ? Number(year) : null });
  };
  for (const m of String(text).matchAll(DAY_MONTH)) add(m, m[1], m[2], m[3]);
  for (const m of String(text).matchAll(MONTH_DAY)) add(m, m[2], m[1], m[3]);
  return out;
}

// Numbers a page spells out ("up to nine hours", "twenty-four languages").
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SPELLED = new RegExp(`\\b(?:(${TENS.join('|')})(?:[\\s-](${ONES.slice(1, 10).join('|')}))?|(${ONES.join('|')}))\\b`, 'gi');

/** The unit word right after a figure ("hours" in "34 hours"): { unit, raw } or null. */
function unitAfter(s, end) {
  const m = s.slice(end, end + 16).match(/^[\s-]?([a-z]+)/i);
  const unit = m && UNIT_OF[m[1].toLowerCase()];
  return unit ? { unit, raw: m[0] } : null;
}

/**
 * Every figure in a text, single digits and years too: [{ text, label, digits, index, value, unit, decimals, size }].
 * label is the figure with its unit word ("9 h"); spelled: also numbers written as words, as pages do for small ones
 * ("nine hours" is 9 hours).
 */
export function figuresIn(text, { spelled = false } = {}) {
  const s = String(text ?? '');
  // Dates and times, by start: the figures come in order, so one pointer walks them (a page of 20,000 times stays fast).
  const skip = [DAY_MONTH, MONTH_DAY, ...NOT_FIGURES].flatMap((re) => [...s.matchAll(re)].map((m) => [m.index, m.index + m[0].length])).sort((a, b) => a[0] - b[0]);
  let k = 0;
  const out = [];
  for (const m of s.matchAll(NUMBER)) {
    const at = m.index + (m[1] ? m[0].indexOf(m[2]) : 0);
    while (k < skip.length && skip[k][1] <= at) k += 1;
    if (k < skip.length && skip[k][0] <= at) continue;
    const digits = m[2].replace(/,/g, '').replace(/\.$/, '');
    const word = (m[3] ?? m[4] ?? m[5] ?? '').toLowerCase().replace(/\s+/g, '');
    const size = SIZE[word] ?? 1;
    const after = unitAfter(s, m.index + m[0].length);
    const unit = m[1] ?? (word === '%' || word === 'percent' ? '%' : word === 'x' ? 'x' : after?.unit ?? '');
    const label = `${m[0]}${after && !m[1] && !word ? after.raw : ''}`.trim();
    out.push({ text: m[0].trim(), label, digits, index: m.index, value: Number(digits) * size, unit, decimals: digits.split('.')[1]?.length ?? 0, size });
  }
  if (spelled) {
    for (const m of s.matchAll(SPELLED)) {
      const value = m[3] ? ONES.indexOf(m[3].toLowerCase()) : (TENS.indexOf(m[1].toLowerCase()) + 2) * 10 + (m[2] ? ONES.indexOf(m[2].toLowerCase()) : 0);
      const after = unitAfter(s, m.index + m[0].length);
      out.push({ text: m[0], label: `${m[0]}${after?.raw ?? ''}`, digits: String(value), index: m.index, value, unit: after?.unit ?? '', decimals: 0, size: 1 });
    }
  }
  return out;
}

/** The figures of a claim worth checking: years and bare single digits ("1 tip", "2 takes") are left out; "5 million", "2x", "$3" and "5%" are figures. */
export function numbersIn(text) {
  const s = String(text ?? '');
  const rateBase = (f) => f.digits === '1' && /^\s*[=≈~]\s*(?:[₹$€£]|Rs\.?)/i.test(s.slice(f.index + f.text.length)); // the "$1" of "$1 = ₹94.96" is a rate's base, not a price
  const marked = (f) => f.size > 1 || /(?:%|per\s?cent)$/i.test(f.text) || /\dx$/i.test(f.text) || (/^[₹$€£]/.test(f.text) && !rateBase(f)); // a size, a percent, a price or a multiplier says what the digit counts
  return figuresIn(text).filter((f) => f.digits && !/^(19|20)\d\d$/.test(f.digits) && (f.digits.replace('.', '').length >= 2 || marked(f)));
}

const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
/** Two figures may be the same fact: equal values, and no units that disagree ("36 months" is not "36 hours"). */
export const sameFigure = (a, b) => near(a.value, b.value) && (!a.unit || !b.unit || a.unit === b.unit);

/** True when a figure is specific enough not to turn up by chance on another page: three significant digits or more. */
export const specificFigure = (f) => f.digits.replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length >= 3;

// "$1 = ₹94.96": a stated exchange rate.
const RATE = /([₹$€£])\s?1\s?(?:=|≈|~)\s?([₹$€£])\s?(\d[\d,]*(?:\.\d+)?)/g;

/** The exchange rates a text states: [{ from, to, value, decimals, text }]. */
export function ratesIn(text) {
  return [...String(text ?? '').matchAll(RATE)].map((m) => {
    const digits = m[3].replace(/,/g, '');
    return { from: m[1], to: m[2], value: Number(digits), decimals: digits.split('.')[1]?.length ?? 0, text: m[0] };
  });
}

// How far a figure may be from its true value. An operand: a price is exact ("$0.60"); a rate, a percentage or a
// measure is rounded at its last decimal ("94.96", "84.2%"). A result: rounded at its last digit ("₹1,700" to the
// hundred, "83" to the unit, "12.4" to the tenth), never coarser than a tenth of itself.
const CURRENCY = new Set(['₹', '$', '€', '£']);
const opPrec = (f) => (f.decimals && !CURRENCY.has(f.unit) ? 10 ** -f.decimals * f.size : 0);
function resultPrec(f) {
  if (f.decimals) return 10 ** -f.decimals * f.size;
  const whole = Number(f.digits);
  const zeros = f.digits.match(/0+$/)?.[0].length ?? 0;
  return Math.min(10 ** zeros, Math.max(1, whole / 10)) * f.size;
}

/** Each way to combine two figures (and the stated rates) in one step: [{ value, err, unit, how }]. */
function steps(a, b) {
  const out = [];
  const [pa, pb] = [opPrec(a), opPrec(b)];
  if (a.unit === b.unit) {
    out.push({ value: a.value + b.value, err: (pa + pb) / 2, unit: a.unit, how: `${a.text} + ${b.text}` });
    out.push({ value: a.value - b.value, err: (pa + pb) / 2, unit: a.unit, how: `${a.text} − ${b.text}` });
    // Two percentages differ by points ("12.4 points ka fark").
    if (a.unit === '%') out.push({ value: a.value - b.value, err: (pa + pb) / 2, unit: 'pt', how: `${a.text} − ${b.text}` });
    if (b.value) {
      const r = a.value / b.value;
      const err = (pa / Math.abs(b.value) + (Math.abs(a.value) * pb) / b.value ** 2) / 2;
      out.push({ value: r, err, unit: 'x', how: `${a.text} ÷ ${b.text}` });
      if (a.unit !== '%') out.push({ value: r * 100, err: err * 100, unit: '%', how: `${a.text} ÷ ${b.text}` }, { value: (r - 1) * 100, err: err * 100, unit: '%', how: `(${a.text} ÷ ${b.text} − 1)` });
    }
  }
  if (b.unit === '%' && a.unit !== '%') {
    const p = b.value / 100;
    const pp = pb / 100;
    for (const [f, sign] of [[1 + p, '+'], [1 - p, '−']]) {
      out.push({ value: a.value * f, err: (Math.abs(f) * pa + Math.abs(a.value) * pp) / 2, unit: a.unit, how: `${a.text} × (1 ${sign} ${b.text})` });
      if (f) out.push({ value: a.value / f, err: (pa / Math.abs(f) + (Math.abs(a.value) * pp) / f ** 2) / 2, unit: a.unit, how: `${a.text} ÷ (1 ${sign} ${b.text})` });
    }
    out.push({ value: a.value * p, err: (Math.abs(p) * pa + Math.abs(a.value) * pp) / 2, unit: a.unit, how: `${b.text} of ${a.text}` });
  }
  return out;
}

function atRates(a, rates) {
  return rates.flatMap((r) => {
    const pr = r.decimals ? 10 ** -r.decimals : 0;
    const pa = opPrec(a);
    if (a.unit === r.from) return [{ value: a.value * r.value, err: (r.value * pa + Math.abs(a.value) * pr) / 2, unit: r.to, how: `${a.text} × ${r.value} (${r.text})` }];
    if (a.unit === r.to && r.value) return [{ value: a.value / r.value, err: (pa / r.value + (Math.abs(a.value) * pr) / r.value ** 2) / 2, unit: r.from, how: `${a.text} ÷ ${r.value} (${r.text})` }];
    return [];
  });
}

// A result counts in its own unit; a plain number may also be a ratio ("83 guna") or a difference in points.
const unitFits = (want, got) => want === got || (!want && got === 'x');

/**
 * How `target` is worked out in one step from `operands` (figures already shown to be right) or a stated rate, or
 * null: a sum or difference of like figures, a ratio ("83 guna", "2.5x", a percentage), a price at a stated rate, or
 * a percentage added, taken off or taken of a figure. A result within the rounding of its figures counts
 * ("lagbhag ₹1,700" for ₹1,663). The figures come from the claim itself (`own`); only a ratio may take its other
 * figure from a claim on the same source (`shared`: "peak mein 42 guna" from the peak price in the claim before). A
 * plain number ("19 scores") is never worked out: from a few dozen figures, some pair gives any small number by chance.
 */
export function workedOut(target, own, { shared = [], rates = [] } = {}) {
  if (!target.unit) return null;
  const tol = resultPrec(target) / 2;
  const usable = (list) => list.filter((o) => o !== target && !near(o.value, target.value));
  const [mine, theirs] = [usable(own), usable(shared)];
  const fits = (c) => unitFits(target.unit, c.unit) && Math.abs(c.value - target.value) <= c.err + tol + 1e-9 * Math.abs(target.value);
  const found = (c) => (c ? { how: `${target.text} ≈ ${c.how}` } : null);
  for (const a of mine) {
    const hit = atRates(a, rates).find(fits);
    if (hit) return found(hit);
  }
  const pairs = [...mine.flatMap((a) => mine.map((b) => [a, b]))];
  if (target.unit === 'x') pairs.push(...mine.flatMap((a) => theirs.flatMap((b) => [[a, b], [b, a]])));
  for (const [a, b] of pairs) {
    if (a === b || near(a.value, b.value)) continue;
    const hit = steps(a, b).find(fits);
    if (hit) return found(hit);
  }
  return null;
}
