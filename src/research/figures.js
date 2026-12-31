// Figures and dates in a text, and figures worked out from others. A figure is a value with a unit: "$0.60" is "$0.6",
// "10 lakh" is "1M", "34 ghante" is "34 hours" and "36 months" is not "36 hours". 18 Oct 2026: the facts check called
// "$0.60" missing from a page that says "$0.6", and every ₹ price worked out from a US price and a stated rate
// ("$1 = ₹94.96") "not in its source".

// Hindi written in Hindi letters is read too. Devanagari digits become 0-9 (one character for one, so places stay), and
// a Devanagari word ends where no Devanagari letter follows (\b knows Latin letters only). A nukta may be typed as its
// own mark or as one letter (हज़ार, हजार), so both are taken.
const DEVANAGARI = /[\u0900-\u097F]/;
const latinDigits = (text) => {
  const s = String(text ?? '');
  return DEVANAGARI.test(s) ? s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)) : s;
};
// A text with no Devanagari is not searched for Hindi dates at all.
const hindiDates = (s) => (DEVANAGARI.test(s) ? [HI_DAY_MONTH, HI_MONTH_DAY] : []);
const HI_END = String.raw`(?![\u0900-\u0963\u0970-\u097F])`; // the full stop । (\u0964) ends a word, it is no letter
// अरब is a billion, but "15 अरब देश" are Arab countries.
const HI_SIZES = [['लाख', 'lakh'], ['करो(?:ड़?|\u095C)', 'crore'], ['ह(?:ज़?|\u095B)ार', 'thousand'], ['मिलियन', 'million'], ['बिलियन', 'billion'], [String.raw`अरब(?!\s+(?:देश|मुल्क|अमीरात))`, 'billion'],
  ['प्रतिशत', 'percent'], ['पर्?से(?:ं|न्)ट', 'percent'], ['(?:फ\u093C?|\u095E)ीसदी?', 'percent']]; // hinglish-ok: words read in scripts, not UI text
export const HI_SIZE = HI_SIZES.map(([hi]) => hi).join('|');
const hiSize = (word) => HI_SIZES.find(([hi]) => new RegExp(`^(?:${hi})$`).test(word))?.[1];
export const HI_MONTHS = ['जनवरी', '(?:फ़?|\u095E)रवरी', 'मार्च', 'अप्र[ैे]ल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सित(?:ं|म्)बर', 'अक्[टत]ूबर', 'नव(?:ं|म्)बर', 'दिस(?:ं|म्)बर']; // hinglish-ok: month names read in scripts, not UI text
const HI_MONTH_RE = `(${HI_MONTHS.join('|')})`;
// A month only beside a day number. A number that carries a size or a decimal after the month is a figure, not a day.
const HI_DAY = '(3[01]|[12]\\d|0?[1-9])';
const HI_DAY_MONTH = new RegExp(String.raw`(?<![\d.,₹$€£])${HI_DAY}\s*${HI_MONTH_RE}${HI_END}(?:,?\s*(\d{4})(?!\d))?`, 'g');
const HI_MONTH_DAY = new RegExp(String.raw`(?<![\u0900-\u0963\u0970-\u097F])${HI_MONTH_RE}\s*${HI_DAY}(?![\d%]|[.,]\d|\s?(?:${HI_SIZE}|lakh|crore|million|billion))(?:,?\s*(\d{4})(?!\d))?`, 'g');

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}(?:,?\\s+(\\d{4}))?\\b`, 'gi');
const MONTH_DAY = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'gi');
// Digits that are not a figure: an ISO date (2026-10-16) or a clock time (01:00).
const NOT_FIGURES = [/\b\d{4}-\d{2}-\d{2}\b/g, /\b\d{1,2}:\d{2}\b/g];
// A figure: 41, 41.5, 23,000, ₹1,499, $0.60, 72%, 10 lakh, $10M, 2.5x. Never the tail of a word or a version tag
// ("A20", "v1.1").
// Commas group digits only in real groups: Western (1-3 digits, then groups of 3: 1,234,567) or Indian (1-2 digits, groups of 2,
// then a last group of 3: 12,34,567). Any other comma ends the figure ("10,20" is 10 and 20).
const DIGITS = String.raw`(?:\d{1,2}(?:,\d{2})+,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const NUMBER = new RegExp(String.raw`(?:([₹$€£])\s?)?(?<![\w.])(${DIGITS})(?!\d)(?:\s?(%)|\s?(percent|per\s?cent|pratishat|fisadi|feesadi|crore|lakh|million|billion|bn|mn)\b|([kmbx])\b)?`, 'gi');
// The same, with the Hindi size words: used only for a text that has Devanagari, so plain text costs nothing more.
const HI_NUMBER = new RegExp(String.raw`(?:([₹$€£])\s?)?(?<![\w.])(${DIGITS})(?!\d)(?:\s?(%)|\s?(percent|per\s?cent|pratishat|fisadi|feesadi|crore|lakh|million|billion|bn|mn)\b|([kmbx])\b|\s?(${HI_SIZE})${HI_END})?`, 'gi');
const PERCENT = new Set(['%', 'percent', 'pratishat', 'fisadi', 'feesadi']); // hinglish-ok: percent words read in scripts, not UI text
const SIZE = { crore: 1e7, lakh: 1e5, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9, b: 1e9, k: 1e3, thousand: 1e3 };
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
  '₹': ['रुपये', 'रुपए', 'रुपया', 'रूपये', 'रूपए', 'रुपयों', 'rupee', 'rupees', 'rupaye', 'rupaya', 'rupaiye', 'rupaiya', 'rupiye', 'rupye', 'rs', 'inr'], // hinglish-ok: unit-word list for parsing Hinglish figure text in scripts/sources (not UI)
  $: ['डॉलर', 'डालर', 'dollar', 'dollars', 'usd'], // hinglish-ok: unit-word list for parsing figure text
  x: ['guna', 'times'],
};
// The same units in Hindi letters, written without a nukta (हफ्ते and हफ़्ते are one word).
const HI_UNIT_WORDS = {
  h: ['घंटा', 'घंटे', 'घंटों', 'घण्टा', 'घण्टे', 'घण्टों'], min: ['मिनट', 'मिनटों', 'मिनिट'], s: ['सेकंड', 'सेकेंड', 'सेकण्ड', 'सेकेण्ड'], // hinglish-ok: unit words read in scripts, not UI text
  day: ['दिन', 'दिनों'], week: ['हफ्ता', 'हफ्ते', 'हफ्तों', 'सप्ताह'], month: ['महीना', 'महीने', 'महीनों', 'माह'], year: ['साल', 'सालों', 'वर्ष', 'वर्षों'], // hinglish-ok: unit words read in scripts, not UI text
  gb: ['जीबी'], tb: ['टीबी'], mb: ['एमबी'], mp: ['मेगापिक्सल', 'मेगापिक्सेल'], mah: ['एमएएच'], tokens: ['टोकन', 'टोकन्स'], pt: ['पॉइंट', 'पॉइंट्स'], x: ['गुना', 'गुणा'], // hinglish-ok: unit words read in scripts, not UI text
};
const UNIT_OF = Object.fromEntries([...Object.entries(UNIT_WORDS), ...Object.entries(HI_UNIT_WORDS)].flatMap(([unit, ws]) => ws.map((w) => [w, unit])));
const noNukta = (word) => word.normalize('NFD').replace(/\u093C/g, '');

const monthOf = (word) => {
  const hindi = !DEVANAGARI.test(word) ? -1 : HI_MONTHS.findIndex((m) => new RegExp(`^(?:${m})$`).test(word));
  return hindi >= 0 ? hindi : MONTHS.findIndex((m) => m.startsWith(String(word).toLowerCase().replace(/\.$/, '').slice(0, 3)));
};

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
  const s = latinDigits(text);
  const hindi = DEVANAGARI.test(s);
  for (const re of hindi ? [DAY_MONTH, HI_DAY_MONTH] : [DAY_MONTH]) for (const m of s.matchAll(re)) add(m, m[1], m[2], m[3]);
  for (const re of hindi ? [MONTH_DAY, HI_MONTH_DAY] : [MONTH_DAY]) for (const m of s.matchAll(re)) add(m, m[2], m[1], m[3]);
  return out;
}

// Numbers a page spells out ("up to nine hours", "twenty-four languages").
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SPELLED = new RegExp(`\\b(?:(${TENS.join('|')})(?:[\\s-](${ONES.slice(1, 10).join('|')}))?|(${ONES.join('|')}))\\b`, 'gi');

/** The unit word right after a figure ("hours" in "34 hours"): { unit, raw, hindi } (hindi: written in Hindi letters) or null. */
function unitAfter(s, end) {
  const m = s.slice(end, end + 16).match(/^[\s-]?(?:([a-z]+)|([\u0900-\u0963\u0970-\u097F]+))/i);
  const unit = m && UNIT_OF[m[1] ? m[1].toLowerCase() : noNukta(m[2])];
  return unit ? { unit, raw: m[0], hindi: !!m[2] } : null;
}

// The word right after a position, as the thing a figure counts ("users" of "5 million users"): lower case, a plural s cut.
const nextWord = (s, end) => {
  const m = s.slice(end, end + 24).match(/^[\s-]?([a-z]+)/i);
  return m ? m[1].toLowerCase().replace(/(?<=...)s$/, '') : '';
};

// The word right before a position ("in" of "in 2025"), lower case, or ''.
const prevWord = (s, at) => s.slice(Math.max(0, at - 20), at).match(/([a-z]+)\.?[\s,-]*$/i)?.[1].toLowerCase() ?? '';

// Hindi words after a year that count nothing ("2019 में", "2025 आया"), and the words for "year" before one ("साल 2025"). Only the year rule reads them.
const HI_NOT_COUNTED = new Set(['में', 'मे', 'से', 'तक', 'के', 'का', 'की', 'को', 'ने', 'पर', 'पे', 'और', 'या', 'भी', 'ही', 'तो', 'है', 'हैं', 'हो', 'था', 'थी', 'थे', 'वाला', 'वाली', 'वाले', 'आ', 'आया', 'आई', 'आए', 'आने', 'गया', 'गई', 'गए', 'चल', 'शुरू', 'शुरु', 'खत्म', 'ख़त्म', '\u0959त्म', 'यानी', 'कि', 'जो', 'जब', 'तब', 'अब', 'यह', 'ये', 'वह', 'वो', 'हम', 'मैं', 'आप', 'लेकिन', 'मगर', 'नहीं', 'सबसे', 'बहुत', 'बस', 'एक', 'जैसा', 'जैसे', 'जैसी']);
const HI_YEAR = new Set(['साल', 'सन', 'सन्', 'वर्ष']);
// 2010 to 2039 before a Hindi word is that year ("2026 बस आने वाला है", "2025 साल में"), never a count of it.
const RECENT = /^20[1-3]\d$/;
/** The Hindi word a bare figure counts ("लोगों" of "2000 लोगों"), or ''. */
function hindiCounted(s, at, end) {
  if (RECENT.test(s.slice(at, end))) return '';
  const after = s.slice(end, end + 30).match(/^[\s-]?([\u0900-\u0963\u0970-\u097F]+)/)?.[1];
  const before = s.slice(Math.max(0, at - 14), at).match(/([\u0900-\u0963\u0970-\u097F]+)[\s,-]*$/)?.[1];
  const dated = before && (HI_YEAR.has(before) || monthOf(before) >= 0);
  return !after || dated || HI_NOT_COUNTED.has(after) || monthOf(after) >= 0 ? '' : after;
}
// "Rs" or "Rs." right before a figure is the rupee sign ("Rsomething" is not).
const RS_BEFORE = /(?<![A-Za-z])Rs\.?\s?$/i;
// The dot of "Rs." before a figure ends no sentence ("Rs. 1,999"), but only where the words before "Rs." clearly lead into a price: the start of
// the text or line, an opening bracket, ":", "=", a "-" after no number (not "499/-") or one of a few words. Anything else ends a sentence there
// ("12 lakh Rs. 300 students"): a safe miss is better than a count read as a price. A "-", "plan", "sirf", "just" or "for only" that follows a
// number ("499 sirf Rs.", "12 lakh - Rs.") leads nowhere: the number was the price. Add a word only with a test.
const anyCase = (words) => words.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const PRICE_WORDS = anyCase('cost|costs|price|priced|at|for|is|of|keemat|daam'); // hinglish-ok: words read in scripts and pages, not UI text
const SUFFIX_WORDS = anyCase('plan|sirf|just'); // hinglish-ok: words read in scripts and pages, not UI text; these can also follow a price, so no number may stand before them
const BEFORE_ONLY = anyCase('cost|costs|priced|at|for|is'); // "for only Rs." leads in, "499 only Rs." does not
const AFTER_NO_NUMBER = String.raw`(?<!(?:[\d\/\-]|(?<![A-Za-z])(?:${anyCase('lakh|lakhs|crore|crores|hazaar|thousand|million|billion|rupee|rupees|rupaye|rs')}))\s*)`; // hinglish-ok: words read in scripts and pages, not UI text
const RS_LEAD = String.raw`(?:^|[\n(\[{:=]|${AFTER_NO_NUMBER}-|(?<![A-Za-z])(?:(?:${PRICE_WORDS})|${AFTER_NO_NUMBER}(?:${SUFFIX_WORDS})|${AFTER_NO_NUMBER}(?:${BEFORE_ONLY})\s+${anyCase('only')})(?=\s))`;
// One rule for every sentence splitter: it matches the place right after that dot.
export const RS_GOES_ON = String.raw`(?<=${RS_LEAD}\s*[Rr][Ss]\.)(?=\s*\d)`;
const AT_RS = new RegExp(RS_GOES_ON, 'y');
/** True when the sentence goes on at `at`, right after the dot of an "Rs.". */
export const rsGoesOn = (text, at) => {
  AT_RS.lastIndex = at;
  return AT_RS.test(text);
};

/**
 * Every figure in a text, single digits and years too: [{ text, label, digits, index, value, unit, decimals, size, next }].
 * next is the word it counts ("user" of "5 million users"), or ''; hindiNext: the same in Hindi letters, read only to tell a year from a count;
 * hindiUnit: its unit is a word in Hindi letters ("3 महीने"), which next cannot say.
 * label is the figure with its unit word ("9 h"); spelled: also numbers written as words, as pages do for small ones
 * ("nine hours" is 9 hours).
 */
export function figuresIn(text, { spelled = false } = {}) {
  const s = latinDigits(text);
  // Dates and times, by start: the figures come in order, so one pointer walks them (a page of 20,000 times stays fast).
  const skip = [DAY_MONTH, MONTH_DAY, ...hindiDates(s), ...NOT_FIGURES].flatMap((re) => [...s.matchAll(re)].map((m) => [m.index, m.index + m[0].length])).sort((a, b) => a[0] - b[0]);
  let k = 0;
  const out = [];
  const hindi = DEVANAGARI.test(s);
  for (const m of s.matchAll(hindi ? HI_NUMBER : NUMBER)) {
    const at = m.index + (m[1] ? m[0].indexOf(m[2]) : 0);
    while (k < skip.length && skip[k][1] <= at) k += 1;
    if (k < skip.length && skip[k][0] <= at) continue;
    const digits = m[2].replace(/,/g, '');
    const word = m[6] ? hiSize(m[6]) : (m[3] ?? m[4] ?? m[5] ?? '').toLowerCase().replace(/\s+/g, '');
    const size = SIZE[word] ?? 1;
    const counted = unitAfter(s, m.index + m[0].length);
    const after = counted?.hindi && counted.unit === 'year' && RECENT.test(m[0]) ? null : counted;
    const rs = !m[1] && RS_BEFORE.test(s.slice(Math.max(0, m.index - 5), m.index)); // "Rs 9,000" is ₹9,000
    const unit = m[1] ?? (rs ? '₹' : PERCENT.has(word) ? '%' : word === 'x' ? 'x' : after?.unit ?? '');
    const label = `${m[0]}${after && !m[1] && !word ? after.raw : ''}`.trim();
    out.push({ text: m[0].trim(), label, digits, index: m.index, value: Number(digits) * size, unit, decimals: digits.split('.')[1]?.length ?? 0, size, next: nextWord(s, m.index + m[0].length), prev: prevWord(s, m.index), hindiNext: hindi ? hindiCounted(s, m.index, m.index + m[0].length) : '', hindiUnit: !!after?.hindi });
  }
  if (spelled) {
    for (const m of s.matchAll(SPELLED)) {
      const value = m[3] ? ONES.indexOf(m[3].toLowerCase()) : (TENS.indexOf(m[1].toLowerCase()) + 2) * 10 + (m[2] ? ONES.indexOf(m[2].toLowerCase()) : 0);
      const after = unitAfter(s, m.index + m[0].length);
      out.push({ text: m[0], label: `${m[0]}${after?.raw ?? ''}`, digits: String(value), index: m.index, value, unit: after?.unit ?? '', decimals: 0, size: 1, next: nextWord(s, m.index + m[0].length), prev: prevWord(s, m.index) });
    }
  }
  return out;
}

/**
 * One-digit figures ("1 tip", "$3", "5%", "2x", "5.0"): a whole number below 10 with no size word. "0.5", "2.5", "5 million",
 * "4K" and "$2 billion" are not small. A small figure turns up by chance, so it anchors no scope word, backs no bigger figure
 * and is no shared figure of a translation.
 */
export const small = (f) => (f.size ?? 1) === 1 && Number.isInteger(Number(f.digits)) && Number(f.digits) < 10;

// Words after a bare digit that count nothing ("step 3 of 5", "the 3rd", "3 pm"): such a digit counts no word, so it is no counted figure.
// Hindi/Urdu small words after a year ("2025 mein" = in 2025) count nothing either.
const NOT_COUNTED = new Set(['mein', 'me', 'ko', 'ne', 'ka', 'ki', 'ke', 'se', 'par', 'pe', 'tak', 'hai', 'hain', 'tha', 'thi', 'aur', 'ya', 'bhi', 'toh', 'of', 'to', 'and', 'or', 'in', 'on', 'at', 'for', 'by', 'with', 'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'has', 'have', 'had', 'will', 'would', 'can', 'could', 'as', 'from', 'that', 'this', 'but', 'if', 'so', 'than', 'then', 'it', 'its', 'we', 'you', 'they', 'he', 'she', 'am', 'pm', 'st', 'nd', 'rd', 'th', 'out', 'up', 'down', 'off', 'not']); // hinglish-ok: words read in scripts, not UI text
/** True when a word right after a figure is something it counts ("users" of "3 users"). */
export const countedWord = (word) => !!word && !NOT_COUNTED.has(word);
const DATE_WORDS = new Set(['in', 'since', 'by', 'from', 'until', 'till', 'of', 'year', 'saal', 'san']); // hinglish-ok: Hindi/Urdu "year" words as read in scripts, not UI
const MONTH_WORDS = new Set([...MONTHS, 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec']);

// A year is a BARE four-digit number (no comma, currency sign, size word, percent or unit word: "₹1,999", "$2,000", "2000K" are figures) that
// is dated by a date word before it ("in 2025"), a month beside it ("October 2025"), or counts no word ("Launched 2025.", "2025 and"). "2000 users", "2000 a month" and "2000 लोग" count something: a figure.
export const isYear = (f) => /^(19|20)\d\d$/.test(f.digits) && !f.text.includes(',') && !f.unit && f.size === 1
  && (DATE_WORDS.has(f.prev) || MONTH_WORDS.has(f.prev) || MONTH_WORDS.has(f.next) || (!f.next && !f.hindiNext) || (NOT_COUNTED.has(f.next) && f.next !== 'a' && f.next !== 'an'));

// "3 of 5" and "1,2,3" hold digits too small to be checked one by one, so each is compared whole. They are kept apart from the figures: a part
// never backs a figure. "out of" is "of".
const PART_OF = new RegExp(String.raw`(?<![\w.,])(\d|${ONES.slice(1, 10).join('|')})\s+(?:out\s+)?of\s+(?:the\s+)?(?:(\d+|${ONES.slice(2, 11).join('|')})(?!\w|[.,]\d))?`, 'gi');
const PART_LIST = /(?<![\w.,])(\d+(?:,\s*\d+)+)(?!\w|[.,]\d)(?:(?:\s*,)?\s*(?:and|&)\s*(\d+)(?!\w|[.,]\d))?/gi; // "1, 2, 3", "1, 2 and 3"
const GROUPED = new RegExp(`^${DIGITS}$`);

/**
 * The "N of M" and digit lists of a text, as strings to compare: "3 of 5", "3 of", "1,2,3". A date or a grouped number ("1,999") is neither.
 * said: how a source may put it, so "one of the best" and "two of the plans" are read too. In a claim number words count only with their total
 * ("three of five"), never in a bare "one of".
 */
export function partsIn(text, { said = false } = {}) {
  const plain = latinDigits(text);
  const s = [DAY_MONTH, MONTH_DAY, ...hindiDates(plain), ...NOT_FIGURES].reduce((t, re) => t.replace(re, ' ; '), plain);
  const digit = (w) => (/^\d/.test(w) ? w : String(ONES.indexOf(w.toLowerCase())));
  const claimed = (m) => /^\d/.test(m[1]) || (!!m[2] && m[1].toLowerCase() !== 'one');
  const ofs = [...s.matchAll(PART_OF)].filter((m) => said || claimed(m)).map((m) => `${digit(m[1])} of${m[2] ? ` ${digit(m[2])}` : ''}`);
  // a list has a one-digit member (longer ones are figures already) and three members, or two written tight ("1,2", not "day 1, 2 users")
  const lists = [...s.matchAll(PART_LIST)].map((m) => ({ head: m[1], members: [...m[1].split(/,\s*/), ...(m[2] ? [m[2]] : [])] }))
    .filter(({ head, members }) => !GROUPED.test(head) && members.some((d) => d.length === 1) && (members.length > 2 || !/\s/.test(head)))
    .map(({ members }) => members.join(','));
  return [...ofs, ...lists];
}

/** True when `parts` has the part: the same "N of M" or list; a bare "N of" is also met by any "N of M". */
export const hasPart = (part, parts) => parts.some((p) => p === part || (part.endsWith(' of') && p.startsWith(`${part} `)));

// The currency that ends a stated rate ("$1 = ₹94.96", "$1 = Rs 94.96"); "Rsomething" is no currency. One definition for the rate and its base.
const RATE_TO = String.raw`(?:[₹$€£]|Rs(?![a-z])\.?)`;
const RATE_EQ = String.raw`\s*(?:=|≈|~)\s*`;
const RATE_BASE = new RegExp(`^${RATE_EQ}${RATE_TO}`, 'i');


/**
 * The figures of a claim worth checking: years and bare single digits ("1 tip", "2 takes") are left out; "5 million", "2x", "$3" and "5%" are figures.
 * counted: a bare single digit that counts a word ("3 users") is a figure too (a claim says what it says: "3 users" is not "2000 users").
 */
export function numbersIn(text, { counted = false } = {}) {
  const s = String(text ?? '');
  const rateBase = (f) => f.digits === '1' && RATE_BASE.test(s.slice(f.index + f.text.length)); // the "$1" of "$1 = ₹94.96" is a rate's base, not a price
  const marked = (f) => f.size > 1 || f.unit === '%' || /(?:%|per\s?cent)$/i.test(f.text) || /\dx$/i.test(f.text) || (/^[₹$€£]/.test(f.text) && !rateBase(f)); // a size, a percent, a price or a multiplier says what the digit counts
  return figuresIn(text).filter((f) => f.digits && !isYear(f) && (f.digits.replace('.', '').length >= 2 || marked(f) || f.unit === '₹' || (counted && (countedWord(f.next) || f.hindiUnit))));
}

// equal values are near (also two infinities); an infinite value is near no finite one
const near = (a, b) => a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
/** Two figures may be the same fact: equal values, and no units that disagree ("36 months" is not "36 hours"). */
export const sameFigure = (a, b) => near(a.value, b.value) && (!a.unit || !b.unit || a.unit === b.unit);

/**
 * A figure of a claim is backed by a figure of the source: the same value, and both count the same thing. A size word ("5 million", "4K",
 * "$2 billion") and a small figure ("3", "$3", "5%", "2x") agree only when both sides carry the same unit; full digits against a size word
 * with no unit on either side also need the same counted word ("5 million users" = "5,000,000 users"; "4K" with another word or none after
 * it backs no "4,000"). A unit on one side only never counts.
 */
export function backs(f, g) {
  if (!sameFigure(f, g)) return false;
  const sized = (x) => (x.size ?? 1) > 1;
  if (!(sized(f) || sized(g) || small(f) || small(g))) return true;
  if (f.unit !== g.unit) return false;
  return !!f.unit || sized(f) === sized(g) || (!!f.next && f.next === g.next);
}

/** The English number words of a text as figures, each with the word it counts: "three users" is { value: 3, next: 'user', text: 'three', index, … }. */
export function spelledIn(text) {
  const s = String(text ?? '');
  return figuresIn(s, { spelled: true }).filter((f) => /^[a-z]/i.test(f.text));
}

/** True when a figure is specific enough not to turn up by chance on another page: three significant digits or more. */
export const specificFigure = (f) => f.digits.replace('.', '').replace(/^0+/, '').replace(/0+$/, '').length >= 3;

/** Four bare digits that may be a year, whatever word follows them ("the 2026 report"). "2,000" and "₹1999" are none. */
export const mayBeYear = (f) => !f.unit && /^(19|20)\d\d$/.test(f.text);

// What backs a figure is the same kind of thing. A figure with a unit and a bare one counting another word are two things ("₹999" is not
// "999 users"); so are counts of two words when the sentence gives the first its own number ("500 users ... 20 shops" has no "20 users").
export const sameKind = (f, g, sentence) => {
  const [u, b] = f.unit ? [f, g] : [g, f];
  if (u.unit) return !!b.unit || !countedWord(b.next) || b.next === u.next;
  return !countedWord(f.next) || !countedWord(g.next) || f.next === g.next || !sentence.some((x) => !x.unit && x.next === f.next);
};

// "$1 = ₹94.96": a stated exchange rate.
const RATE = new RegExp(String.raw`([₹$€£])\s?1${RATE_EQ}(${RATE_TO})\s?(${DIGITS})`, 'gi');

/** The exchange rates a text states: [{ from, to, value, decimals, text }]. */
export function ratesIn(text) {
  return [...String(text ?? '').matchAll(RATE)].map((m) => {
    const digits = m[3].replace(/,/g, '');
    return { from: m[1], to: /^rs/i.test(m[2]) ? '₹' : m[2], value: Number(digits), decimals: digits.split('.')[1]?.length ?? 0, text: m[0] };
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

/** The text with the commas inside its figures hidden ("₹1,499" becomes "₹1_499"), same length: split it at commas without cutting a figure. */
export const maskCommas = (text) => String(text ?? '').replace(NUMBER, (m) => m.replace(/,/g, '_'));
