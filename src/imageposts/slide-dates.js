// A date, a year and a number written as a word on a news slide, beside its source (used by slide-numbers.js). Words are read less surely than
// digits, so all of this is only for a person to look at. Pure.
import { datesIn, figuresIn, HI_MONTHS, isYear, sameFigure } from '../research/figures.js';
import { HI_AFTER_DATE, HI_LETTERS, hindiPattern, plain } from './slide-hindi.js';

const DAY_MS = 86_400_000;
// The other days written with a date: "16-18 October", "16, 17 and 18 October", "October 16 se 18".
const DAY_BEFORE = /(?<![\d.,₹$€£])(\d{1,2})(?:st|nd|rd|th)?\s?([-–—,&]|to|se|and|aur|से|और|तथा)\s?$/i; // hinglish-ok: "16 se 18 October"
const DAY_AFTER = /^\s?([-–—,&]|to|se|and|aur|से|और|तथा)\s?(\d{1,2})(?:st|nd|rd|th)?(?![\d%a-z]|[.,]\d)/i; // hinglish-ok: "October 16 se 18"
// "1 April se 12 lakh", "5 December aur 30 products": on a slide, after these words, a number is a day only when nothing else is counted by it.
const LOOSE = /^(?:se|aur|से|और|तथा)$/i; // hinglish-ok: words read between two days
const THROUGH = /^(?:[-–—]|to|se|से)$/i; // every day between is meant
// "may", "march", "mar" and "jan" are words too ("7 may surprise you", "5 jan"): on a slide a month only with a capital and nothing but a time word
// after it. A page is read as it is: one date more there only asks less.
const DOUBTFUL = /(?<![a-z])(may|march|mar|jan)(?![a-z])/i;
const ENDS_DATE = new RegExp(`^\\s*(?:$|[.,;:!?)|\\n।]|\\d{4}|(?:ko|se|tak|ka|ki|ke|mein|me|par|pe|hai|tha|onwards?)(?![a-z])|${HI_AFTER_DATE})`, 'i'); // hinglish-ok: words read after a date
function certain(text, d) {
  const word = d.text.match(DOUBTFUL)?.[1];
  return !word || (/^[A-Z]/.test(word) && ENDS_DATE.test(text.slice(d.index + d.text.length)));
}

/** [{ day, through }]: the days written before or after a date as part of it. slide: read less freely (LOOSE). */
function besideDays(text, d, slide) {
  const out = [];
  let head = text.slice(Math.max(0, d.index - 40), d.index);
  for (let m = head.match(DAY_BEFORE); m; m = head.match(DAY_BEFORE)) {
    out.push({ day: Number(m[1]), through: THROUGH.test(m[2]) });
    head = head.slice(0, m.index);
  }
  let tail = text.slice(d.index + d.text.length, d.index + d.text.length + 200); // a short piece: a page is long
  for (let m = tail.match(DAY_AFTER); m; m = tail.match(DAY_AFTER)) {
    const rest = tail.slice(m[0].length);
    if (slide && LOOSE.test(m[1]) && !ENDS_DATE.test(rest) && !DAY_AFTER.test(rest)) break;
    out.push({ day: Number(m[2]), through: THROUGH.test(m[1]) });
    tail = rest;
  }
  return out.filter((o) => o.day >= 1 && o.day <= 31);
}

/** "16-Oct-2026" written with spaces, as the dates are read. */
const spaced = (text) => text.replace(/(\d)-(?=(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?![a-z]))/gi, '$1 ')
  .replace(/(?<![a-z])((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)-(?=\d{4})/gi, '$1 ');

/** The days a text names: [{ day, month (0–11), year|null, text }], each day of a list or a range, with fill also every day between. doubt: a
 * slide, where a month that is also a word must look like a date. */
function daysIn(text, { fill = false, doubt = false } = {}) {
  return datesIn(text).filter((d) => !doubt || certain(text, d)).flatMap((d) => {
    const others = besideDays(text, d, doubt).flatMap((o) => {
      if (!fill || !o.through) return [o.day];
      const [from, to] = [Math.min(d.day, o.day), Math.max(d.day, o.day)];
      return Array.from({ length: to - from + 1 }, (_, i) => from + i);
    });
    return [d, ...others.filter((day) => day !== d.day).map((day) => ({ ...d, day, text: d.text.replace(/(?<!\d)\d{1,2}(?!\d)/, String(day)) }))];
  });
}

const isoDays = (text) => [...text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)].map((m) => ({ year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) }));
/** "16/10/2026" and "16.10.2026" on a page, the day first; with a month over 12 it is no date. */
const numericDays = (text) => [...text.matchAll(/(?<![\d./])(\d{1,2})([./])(\d{1,2})\2(\d{4})(?![\d/]|\.\d)/g)]
  .map((m) => ({ day: Number(m[1]), month: Number(m[3]) - 1, year: Number(m[4]) })).filter((d) => d.day >= 1 && d.day <= 31 && d.month >= 0 && d.month <= 11);
const published = (rows) => rows.map((e) => Date.parse(e.published_at ?? '')).filter(Number.isFinite);
/** The day a source was published, moved by each of `offs` days (a day each side: another time zone). */
const nearPublished = (rows, offs) => published(rows).flatMap((at) => offs.map((off) => {
  const d = new Date(at + off * DAY_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
}));

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** "On Monday", "from Tuesday": a day of that name within a week before or after the page was published. */
const weekdaysNamed = (source, rows) => published(rows).flatMap((at) => [2, 3, 4, 5, 6, -2, -3, -4, -5, -6, -7].map((off) => new Date(at - off * DAY_MS))
  .filter((d) => new RegExp(`(?<![a-z])${WEEKDAYS[d.getUTCDay()]}(?![a-z])`, 'i').test(source))
  .map((d) => ({ year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() })));

const RELATIVE = new RegExp(`(?<![a-z])(?:today|yesterday|tomorrow|tonight|aaj)(?![a-z])|(?<![${HI_LETTERS}])(?:आज|कल)(?![${HI_LETTERS}])`, 'i'); // hinglish-ok: words read in pages
/** The dates of a slide line that no source names, as the slide writes them. The day of publishing counts; a day each side of it only when the page
 * says "today" or has no date of its own (else "1 January" would pass for a sale that starts on 31 December). */
export function datesMissing(line, source, rows) {
  const named = daysIn(spaced(line), { doubt: true });
  if (!named.length) return []; // the page is read only for a line that has a date
  const page = spaced(source);
  const written = [...daysIn(page, { fill: true }), ...isoDays(page), ...numericDays(page)];
  const known = [...written, ...nearPublished(rows, !written.length || RELATIVE.test(page) ? [-1, 0, 1] : [0]), ...weekdaysNamed(page, rows)];
  const has = (d) => known.some((k) => k.month === d.month && k.day === d.day && (!d.year || !k.year || d.year === k.year));
  return named.filter((d) => !has(d)).map((d) => d.text);
}

// A month with no day ("November mein"): wrong only if the page names months and this is none of them, nor the month it was published.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_ALONE = new RegExp(`(?<![A-Za-z])(${MONTHS.join('|')})(?=\\s+(?:(?:mein|se|tak|ko|20\\d\\d)(?![a-z])|${HI_AFTER_DATE}))`, 'g'); // hinglish-ok: words read after a month
const MONTH_NAMED = new RegExp(`(?<![A-Za-z])(${MONTHS.map((m) => m.slice(0, 3)).join('|')})[a-z]*`, 'g');
const HI_MONTH = `(?<![${HI_LETTERS}])(${HI_MONTHS.join('|')})(?![${HI_LETTERS}])`;
const HI_MONTH_ALONE = new RegExp(`${HI_MONTH}(?=\\s+(?:${HI_AFTER_DATE}|(?:mein|se|tak|ko|20\\d\\d)(?![a-z])))`, 'g'); // hinglish-ok: words read after a month
const HI_MONTH_NAMED = new RegExp(HI_MONTH, 'g');
const hindiMonth = (word) => HI_MONTHS.findIndex((m) => new RegExp(`^(?:${m})$`).test(word));
/** 0–11 for "October", "Oct" or "अक्टूबर". */
const monthIndex = (word) => {
  const at = MONTHS.findIndex((m) => m.slice(0, 3) === word.slice(0, 3));
  return at >= 0 ? at : hindiMonth(word);
};
export function monthsMissing(line, source, rows) {
  const alone = [...line.matchAll(MONTH_ALONE), ...line.matchAll(HI_MONTH_ALONE)]
    .filter((m) => !/\d(?:st|nd|rd|th)?\s?$/i.test(line.slice(0, m.index))); // "16 October" is a date
  if (!alone.length) return [];
  const latin = [...source.matchAll(MONTH_NAMED)].filter((m) => MONTHS.includes(m[0]) || m[0].length <= 4);
  const named = [...latin, ...source.matchAll(HI_MONTH_NAMED)].map((m) => monthIndex(m[1]));
  if (!named.length) return [];
  const known = new Set([...named, ...published(rows).map((at) => new Date(at).getUTCMonth())]);
  return alone.filter((m) => !known.has(monthIndex(m[1]))).map((m) => m[1]);
}

const LAST_YEAR = /(?<![a-z])(?:last|past|previous) year|pich+h?le saal|पिछले (?:साल|वर्ष)/i; // hinglish-ok: words read in pages
const NEXT_YEAR = /(?<![a-z])(?:next|coming) year|agle saal|अगले (?:साल|वर्ष)/i; // hinglish-ok: words read in pages
/** The years of a slide line that no source says: not written, not the year it was published, not the year before or after that it names. */
export function yearsMissing(line, source, says, rows) {
  const named = figuresIn(line).filter(isYear);
  if (!named.length) return [];
  const years = published(rows).map((at) => new Date(at).getUTCFullYear());
  const known = new Set([...years, ...numericDays(source).map((d) => d.year), ...years.flatMap((y) => [...(LAST_YEAR.test(source) ? [y - 1] : []), ...(NEXT_YEAR.test(source) ? [y + 1] : [])])]);
  return named.filter((f) => !known.has(f.value)
    && !new RegExp(`(?<![\\d.,])${f.digits}(?!\\d|[.,]\\d)`).test(source) && !says.some((g) => g.value === f.value)).map((f) => f.digits);
}

// Numbers written as words. "ek", "one" and "एक" count only with a size ("ek lakh"): "ek din" is mostly "one day", some time.
const WORDS = { ek: 1, one: 1, thirteen: 13, fourteen: 14, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, sixty: 60, seventy: 70, eighty: 80, ninety: 90, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, chhah: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, ten: 10, gyarah: 11, eleven: 11, barah: 12, baarah: 12, twelve: 12, pandrah: 15, fifteen: 15, bees: 20, twenty: 20, pachis: 25, pachees: 25, tees: 30, thirty: 30, chalis: 40, chaalis: 40, forty: 40, pachas: 50, pachaas: 50, fifty: 50, sattar: 70, assi: 80, nabbe: 90, sau: 100, dedh: 1.5, dhai: 2.5 }; // hinglish-ok: number words read in slides, not UI text
const SIZES = { sau: 1e2, hundred: 1e2, thousand: 1e3, hazaar: 1e3, hazar: 1e3, hajaar: 1e3, lakh: 1e5, lac: 1e5, million: 1e6, crore: 1e7, billion: 1e9, trillion: 1e12 }; // hinglish-ok: size words read in slides
// The same in Hindi letters, as `plain` writes them.
const HI_WORDS = { एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15, पन्द्रह: 15, सोलह: 16, सत्रह: 17, अठारह: 18, उन्नीस: 19, बीस: 20, पच्चीस: 25, तीस: 30, चालीस: 40, पचास: 50, साठ: 60, सत्तर: 70, अस्सी: 80, नब्बे: 90, सौ: 100, डेढ: 1.5, ढाई: 2.5 }; // hinglish-ok: number words read in slides, not UI text
const HI_SIZES = { सौ: 1e2, हजार: 1e3, लाख: 1e5, करोड: 1e7, मिलियन: 1e6, बिलियन: 1e9, ट्रिलियन: 1e12 }; // hinglish-ok: size words read in slides
const NUMBER_OF = { ...WORDS, ...HI_WORDS };
const SIZE_OF = { ...SIZES, ...HI_SIZES };
const NEEDS_SIZE = new Set(['ek', 'one', 'एक']); // hinglish-ok: words read in slides
/** One pattern for the Latin words and the Hindi ones. */
const anyOf = (latin, hindi) => [...latin, ...hindi.map(hindiPattern)].join('|');
const ENDS = `(?![a-z${HI_LETTERS}])`;
const WORD = new RegExp(`(?<![a-z${HI_LETTERS}])(${anyOf(Object.keys(WORDS), Object.keys(HI_WORDS))})${ENDS}`, 'gi');
const SIZE = new RegExp(`^[ -](${anyOf(Object.keys(SIZES), Object.keys(HI_SIZES))})s?${ENDS}`, 'i');
const MORE_NUMBER = new RegExp(`^[ -](?:${anyOf(Object.keys(WORDS).filter((w) => w !== 'do'), Object.keys(HI_WORDS).filter((w) => w !== 'दो'))})${ENDS}`, 'i');
const WORD_BEFORE = new RegExp(`([a-z${HI_LETTERS}]+)[ -]*$`, 'i');
const PART_BEFORE = new Set([...Object.keys(NUMBER_OF), ...Object.keys(SIZE_OF), 'saadhe', 'sade', 'saade', 'sawa', 'paune', 'aadha', 'साढे', 'सवा', 'पौने', 'आधा']); // hinglish-ok: "do-teen", "saadhe teen": a part of a longer number
const BEFORE_VERB_DO = new Set(['कर', 'दे', 'बता', 'भेज', 'डाल', 'रख', 'छोड', 'लिख', 'लगा', 'हटा', 'बना', 'सीख', 'समझा', 'दिखा', 'करवा', 'चला', 'सुन', 'पढ', 'ले', 'उठा', 'मत', 'kar', 'de', 'bata', 'bhej', 'daal', 'dal', 'rakh', 'chhod', 'likh', 'laga', 'hata', 'bana', 'seekh', 'samjha', 'dikha', 'karwa', 'chala', 'sun', 'padh', 'le', 'utha', 'kijiye', 'mat', 'to', 'will', 'can', 'should', 'what', 'you', 'we', 'they', 'i', 'please', 'toh']); // hinglish-ok: "kar do" asks, it counts nothing
const ENGLISH_TENS = new Set([20, 30, 40, 50, 60, 70, 80, 90]);
const ENGLISH_ONES = /^[ -](one|two|three|four|five|six|seven|eight|nine)(?![a-z])/i;
const ONE_OF = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const HALF = /(?<![a-z])half (?:a |an |1 )?(million|billion)(?![a-z])/i; // a page's "half a million" (read here as "half 1 million")
const TIMES_WORDS = [[/(?<![a-z])(?:twice|doubl(?:e|es|ed|ing)|dugna)(?![a-z])/i, 2], [/(?<![a-z])(?:thrice|tripl(?:e|es|ed|ing))(?![a-z])/i, 3]]; // hinglish-ok: words read in pages

/** The number that starts at a number word, or null when the words count nothing: it needs a size ("paanch lakh") or a unit ("saat din"). */
function numberAt(text, m) {
  const word = plain(m[1].toLowerCase());
  const before = text.slice(Math.max(0, m.index - 14), m.index).match(WORD_BEFORE)?.[1].toLowerCase();
  const prev = before && plain(before);
  if (PART_BEFORE.has(prev) || ((word === 'do' || word === 'दो') && BEFORE_VERB_DO.has(prev))) return null;
  let value = NUMBER_OF[word];
  let rest = text.slice(m.index + m[0].length);
  let said = m[0];
  const ones = /y$/.test(word) && ENGLISH_TENS.has(value) ? rest.match(ENGLISH_ONES) : null; // "twenty-five"
  if (ones) {
    value += ONE_OF.indexOf(ones[1].toLowerCase()) + 1;
    said += ones[0];
    rest = rest.slice(ones[0].length);
  }
  const whole = value;
  for (let size = rest.match(SIZE); size; size = rest.match(SIZE)) {
    value *= SIZE_OF[plain(size[1].toLowerCase())];
    said += size[0];
    rest = rest.slice(size[0].length);
  }
  if (MORE_NUMBER.test(rest)) return null; // "teen hazaar paanch sau" is one number of several words: not read
  if (NEEDS_SIZE.has(word) && value === whole) return null;
  const [figure] = /^[ -]/.test(rest) ? figuresIn(`${value}${rest.slice(0, 24)}`) : [];
  const unit = figure?.unit ?? '';
  if ((value === whole && !unit) || (value === 100 && unit === '%')) return null; // "sau percent" only says "all"
  return { value, unit, said: unit ? `${said}${figure.label.slice(figure.text.length)}` : said };
}

const numberWords = (text) => [...text.matchAll(WORD)].map((m) => numberAt(text, m)).filter(Boolean);

/** The numbers a slide line writes as words that no source says, in words or digits. */
export function wordsMissing(line, source, says) {
  const numbers = numberWords(line);
  if (!numbers.length) return [];
  const half = source.match(HALF)?.[1].toLowerCase();
  const known = [...says, ...numberWords(source), ...TIMES_WORDS.filter(([re]) => re.test(source)).map(([, value]) => ({ value, unit: 'x' })),
    ...(half ? [{ value: half === 'million' ? 5e5 : 5e8, unit: '' }] : [])];
  // as with digits: a small one ("do minute mein") is asked about only when the source has another of its unit
  const idle = (n) => n.value < 10 && Number.isInteger(n.value) && !!n.unit && !known.some((g) => g.unit === n.unit);
  return numbers.filter((n) => !known.some((g) => sameFigure(n, g)) && !idle(n)).map((n) => n.said);
}
