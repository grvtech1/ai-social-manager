// A date, a year and a number written as a word on a news slide, beside its source (used by slide-numbers.js). Words are read less surely than
// digits, so all of this is only for a person to look at. Pure.
import { datesIn, figuresIn, isYear, sameFigure } from '../research/figures.js';

const DAY_MS = 86_400_000;
// The other days written with a date: "16-18 October", "16, 17 and 18 October", "October 16 se 18".
const DAY_BEFORE = /(?<![\d.,₹$€£])(\d{1,2})(?:st|nd|rd|th)?\s?([-–—,&]|to|se|and|aur)\s?$/i; // hinglish-ok: "16 se 18 October"
const DAY_AFTER = /^\s?([-–—,&]|to|se|and|aur)\s?(\d{1,2})(?:st|nd|rd|th)?(?![\d%a-z]|[.,]\d)/i; // hinglish-ok: "October 16 se 18"
const THROUGH = /^(?:[-–—]|to|se)$/i; // every day between is meant
// "may", "march", "mar" and "jan" are words too ("7 may surprise you", "5 jan"): a month only with a capital and nothing but a time word after it.
const DOUBTFUL = /(?<![a-z])(may|march|mar|jan)(?![a-z])/i;
const ENDS_DATE = /^\s*(?:$|[.,;:!?)|\n]|\d{4}|(?:ko|se|tak|ka|ki|ke|mein|me|par|pe|hai|tha|onwards?)(?![a-z]))/i; // hinglish-ok: words read after a date
function certain(text, d) {
  const word = d.text.match(DOUBTFUL)?.[1];
  return !word || (/^[A-Z]/.test(word) && ENDS_DATE.test(text.slice(d.index + d.text.length)));
}

/** [{ day, through }]: the days written before or after a date as part of it. */
function besideDays(text, d) {
  const out = [];
  let head = text.slice(Math.max(0, d.index - 40), d.index);
  for (let m = head.match(DAY_BEFORE); m; m = head.match(DAY_BEFORE)) {
    out.push({ day: Number(m[1]), through: THROUGH.test(m[2]) });
    head = head.slice(0, m.index);
  }
  let tail = text.slice(d.index + d.text.length);
  for (let m = tail.match(DAY_AFTER); m; m = tail.match(DAY_AFTER)) {
    out.push({ day: Number(m[2]), through: THROUGH.test(m[1]) });
    tail = tail.slice(m[0].length);
  }
  return out.filter((o) => o.day >= 1 && o.day <= 31);
}

/** "16-Oct-2026" written with spaces, as the dates are read. */
const spaced = (text) => text.replace(/(\d)-(?=(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?![a-z]))/gi, '$1 ')
  .replace(/(?<![a-z])((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)-(?=\d{4})/gi, '$1 ');

/** The days a text names: [{ day, month (0–11), year|null, text }], each day of a list or a range, with fill also every day between. */
function daysIn(text, { fill = false } = {}) {
  return datesIn(text).filter((d) => certain(text, d)).flatMap((d) => {
    const others = besideDays(text, d).flatMap((o) => {
      if (!fill || !o.through) return [o.day];
      const [from, to] = [Math.min(d.day, o.day), Math.max(d.day, o.day)];
      return Array.from({ length: to - from + 1 }, (_, i) => from + i);
    });
    return [d, ...others.filter((day) => day !== d.day).map((day) => ({ ...d, day, text: d.text.replace(/(?<!\d)\d{1,2}(?!\d)/, String(day)) }))];
  });
}

const isoDays = (text) => [...text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)].map((m) => ({ year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) }));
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

const RELATIVE = /(?<![a-z])(?:today|yesterday|tomorrow|tonight|aaj)(?![a-z])/i; // hinglish-ok: words read in pages
/** The dates of a slide line that no source names, as the slide writes them. The day of publishing counts; a day each side of it only when the page
 * says "today" or has no date of its own (else "1 January" would pass for a sale that starts on 31 December). */
export function datesMissing(line, source, rows) {
  const named = daysIn(spaced(line));
  if (!named.length) return []; // the page is read only for a line that has a date
  const page = spaced(source);
  const written = [...daysIn(page, { fill: true }), ...isoDays(page)];
  const known = [...written, ...nearPublished(rows, !written.length || RELATIVE.test(page) ? [-1, 0, 1] : [0]), ...weekdaysNamed(page, rows)];
  const has = (d) => known.some((k) => k.month === d.month && k.day === d.day && (!d.year || !k.year || d.year === k.year));
  return named.filter((d) => !has(d)).map((d) => d.text);
}

// A month with no day ("November mein"): wrong only if the page names months and this is none of them, nor the month it was published.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_ALONE = new RegExp(`(?<![A-Za-z])(${MONTHS.join('|')})(?=\\s+(?:mein|se|tak|ko|20\\d\\d)(?![a-z]))`, 'g'); // hinglish-ok: words read after a month
const MONTH_NAMED = new RegExp(`(?<![A-Za-z])(${MONTHS.map((m) => m.slice(0, 3)).join('|')})[a-z]*`, 'g');
export function monthsMissing(line, source, rows) {
  const alone = [...line.matchAll(MONTH_ALONE)].filter((m) => !/\d(?:st|nd|rd|th)?\s?$/i.test(line.slice(0, m.index))); // "16 October" is a date
  if (!alone.length) return [];
  const short = (m) => m.slice(0, 3);
  const named = new Set([...source.matchAll(MONTH_NAMED)].filter((m) => MONTHS.includes(m[0]) || m[0].length <= 4).map((m) => short(m[1])));
  if (!named.size) return [];
  const known = new Set([...named, ...published(rows).map((at) => short(MONTHS[new Date(at).getUTCMonth()]))]);
  return alone.filter((m) => !known.has(short(m[1]))).map((m) => m[1]);
}

const LAST_YEAR = /(?<![a-z])(?:last|past|previous) year|pich+h?le saal/i; // hinglish-ok: words read in pages
const NEXT_YEAR = /(?<![a-z])(?:next|coming) year|agle saal/i; // hinglish-ok: words read in pages
/** The years of a slide line that no source says: not written, not the year it was published, not the year before or after that it names. */
export function yearsMissing(line, source, says, rows) {
  const named = figuresIn(line).filter(isYear);
  if (!named.length) return [];
  const years = published(rows).map((at) => new Date(at).getUTCFullYear());
  const known = new Set([...years, ...years.flatMap((y) => [...(LAST_YEAR.test(source) ? [y - 1] : []), ...(NEXT_YEAR.test(source) ? [y + 1] : [])])]);
  return named.filter((f) => !known.has(f.value)
    && !new RegExp(`(?<![\\d.,])${f.digits}(?!\\d|[.,]\\d)`).test(source) && !says.some((g) => g.value === f.value)).map((f) => f.digits);
}

// Numbers written as words. "ek" and "one" are left out: "ek din" is mostly "one day", some time.
const WORDS = { thirteen: 13, fourteen: 14, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, sixty: 60, seventy: 70, eighty: 80, ninety: 90, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, chhah: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, ten: 10, gyarah: 11, eleven: 11, barah: 12, baarah: 12, twelve: 12, pandrah: 15, fifteen: 15, bees: 20, twenty: 20, pachis: 25, pachees: 25, tees: 30, thirty: 30, chalis: 40, chaalis: 40, forty: 40, pachas: 50, pachaas: 50, fifty: 50, sattar: 70, assi: 80, nabbe: 90, sau: 100, dedh: 1.5, dhai: 2.5 }; // hinglish-ok: number words read in slides, not UI text
const WORD = new RegExp(`(?<![a-z])(${Object.keys(WORDS).join('|')})(?![a-z])`, 'gi');
const SIZES = { sau: 1e2, hundred: 1e2, thousand: 1e3, hazaar: 1e3, hazar: 1e3, hajaar: 1e3, lakh: 1e5, lac: 1e5, million: 1e6, crore: 1e7, billion: 1e9, trillion: 1e12 }; // hinglish-ok: size words read in slides
const SIZE = new RegExp(`^[ -](${Object.keys(SIZES).join('|')})s?(?![a-z])`, 'i');
const MORE_NUMBER = new RegExp(`^[ -](?:${Object.keys(WORDS).filter((w) => w !== 'do').join('|')})(?![a-z])`, 'i');
const PART_BEFORE = new Set([...Object.keys(WORDS), ...Object.keys(SIZES), 'ek', 'one', 'saadhe', 'sade', 'saade', 'sawa', 'paune', 'aadha']); // hinglish-ok: "do-teen", "saadhe teen": a part of a longer number
const BEFORE_VERB_DO = new Set(['kar', 'de', 'bata', 'bhej', 'daal', 'dal', 'rakh', 'chhod', 'likh', 'laga', 'hata', 'bana', 'seekh', 'samjha', 'dikha', 'karwa', 'chala', 'sun', 'padh', 'le', 'utha', 'kijiye', 'mat', 'to', 'will', 'can', 'should', 'what', 'you', 'we', 'they', 'i', 'please', 'toh']); // hinglish-ok: "kar do" asks, it counts nothing
const ENGLISH_TENS = new Set([20, 30, 40, 50, 60, 70, 80, 90]);
const ENGLISH_ONES = /^[ -](one|two|three|four|five|six|seven|eight|nine)(?![a-z])/i;
const ONE_OF = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const HALF = /(?<![a-z])half (?:a |an |1 )?(million|billion)(?![a-z])/i; // a page's "half a million" (read here as "half 1 million")
const TIMES_WORDS = [[/(?<![a-z])(?:twice|doubl(?:e|es|ed|ing)|dugna)(?![a-z])/i, 2], [/(?<![a-z])(?:thrice|tripl(?:e|es|ed|ing))(?![a-z])/i, 3]]; // hinglish-ok: words read in pages

/** The number that starts at a number word, or null when the words count nothing: it needs a size ("paanch lakh") or a unit ("saat din"). */
function numberAt(text, m) {
  const word = m[1].toLowerCase();
  const prev = text.slice(Math.max(0, m.index - 14), m.index).match(/([a-z]+)[ -]*$/i)?.[1].toLowerCase();
  if (PART_BEFORE.has(prev) || (word === 'do' && BEFORE_VERB_DO.has(prev))) return null;
  let value = WORDS[word];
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
    value *= SIZES[size[1].toLowerCase()];
    said += size[0];
    rest = rest.slice(size[0].length);
  }
  if (MORE_NUMBER.test(rest)) return null; // "teen hazaar paanch sau" is one number of several words: not read
  const [figure] = /^[ -]/.test(rest) ? figuresIn(`${value}${rest.slice(0, 24)}`) : [];
  const unit = figure?.unit ?? '';
  if ((value === whole && !unit) || (value === 100 && unit === '%')) return null; // "sau percent" only says "all"
  return { value, unit, said: unit ? `${said}${figure.label.slice(figure.text.length)}` : said };
}

/** The numbers a slide line writes as words that no source says, in words or digits. */
export function wordsMissing(line, source, says) {
  const numbers = [...line.matchAll(WORD)].map((m) => numberAt(line, m)).filter(Boolean);
  if (!numbers.length) return [];
  const half = source.match(HALF)?.[1].toLowerCase();
  const known = [...says, ...TIMES_WORDS.filter(([re]) => re.test(source)).map(([, value]) => ({ value, unit: 'x' })),
    ...(half ? [{ value: half === 'million' ? 5e5 : 5e8, unit: '' }] : [])];
  // as with digits: a small one ("do minute mein") is asked about only when the source has another of its unit
  const idle = (n) => n.value < 10 && Number.isInteger(n.value) && !!n.unit && !known.some((g) => g.unit === n.unit);
  return numbers.filter((n) => !known.some((g) => sameFigure(n, g)) && !idle(n)).map((n) => n.said);
}
