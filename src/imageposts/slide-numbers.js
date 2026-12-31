// A number on a news slide must be in the source of that slide: "5%" is not "17.5%", "₹1,500" is not "₹15,000". Values are compared, not digits
// ("5 lakh" is "500,000"), with the same helper as the numbers of a video (src/qc/post-facts.js). Pure: the evidence rows are given.
// The same digits with another sign, order or unit are in slide-changes.js; dates, years and numbers written as words in slide-dates.js.
import { figuresIn, HI_SIZE, isYear, numbersIn, sameFigure, small } from '../research/figures.js';
import { sourceText, textState } from '../research/source-words.js';
import { changeOf, inPoints, readAs, saidAs, saidInPoints, saysDown } from './slide-changes.js';
import { datesMissing, monthsMissing, wordsMissing, yearsMissing } from './slide-dates.js';
import { HI_LETTERS } from './slide-hindi.js';
import { slideText } from './spec.js';

const NO_FACTS = new Set(['prompt', 'cta']); // a text to copy and a question: "under 100 words" is no news
const MONEY = new Set(['₹', '$', '€', '£']);
const isMoney = (f) => MONEY.has(f.unit);
const isKind = (f) => f.unit === '%' || isMoney(f);

// Size words that figures.js leaves out: plurals, and one after another ("5 lakh crore", "five hundred million"). T is trillion only right after the digits.
const SIZES = { hundred: 1e2, thousand: 1e3, hazaar: 1e3, hazar: 1e3, hajaar: 1e3, lakh: 1e5, lac: 1e5, million: 1e6, crore: 1e7, cr: 1e7, billion: 1e9, trillion: 1e12, tn: 1e12 }; // hinglish-ok: size words read in posts, not UI text
const HI_SIZES = Object.fromEntries([['हजार', 1e3], ['हज़ार', 1e3], ['लाख', 1e5], ['करोड', 1e7], ['करोड़', 1e7], ['ट्रिलियन', 1e12]].map(([w, n]) => [w.normalize('NFC'), n])); // hinglish-ok: size words read in posts, not UI text
const ONE_SIZE = `(?:${Object.keys(SIZES).join('|')})s?(?![a-z])`;
const SIZE_WORD = new RegExp(`^[ -]?(?:(${Object.keys(SIZES).join('|')})s?(?![a-z])|(${Object.keys(HI_SIZES).join('|')})(?![\\u0900-\\u0963\\u0970-\\u097F]))`, 'i');
const UNIT_WORD = /^[ -]?(?:(percent|per cent|pratishat)|(dollars?|usd)|(rupees?|rupaye|inr))(?![a-z])/i; // hinglish-ok: unit words read in posts, not UI text

const AS_PERCENT = /^[ -]?percentage(?![ -]?points?)/i; // "80 percentage" is 80%, as many write it
function sized(text, f) {
  let rest = text.slice(f.index + f.text.length);
  const percentage = f.unit === 'pt' && AS_PERCENT.test(rest);
  let times = /^T\b(?!-)/.test(rest) ? 1e12 : 1;
  for (let m = rest.match(SIZE_WORD); m; m = rest.match(SIZE_WORD)) {
    times *= m[1] ? SIZES[m[1].toLowerCase()] : HI_SIZES[m[2]];
    rest = rest.slice(m[0].length);
  }
  const [, percent, dollar, rupee] = (!f.unit && rest.match(UNIT_WORD)) || [];
  return { ...f, value: f.value * times, size: f.size * times, unit: percentage ? '%' : f.unit || (percent ? '%' : dollar ? '$' : rupee ? '₹' : '') };
}

// "₹15-20 lakh", "$8 to 10 billion", "10-20%", "₹6 से 9 लाख": both ends have the sign and the size. With spaces it is a range or two things ("iPhone 17 — ₹82,900",
// "₹399 - 5 crore users"), so such a text is read both ways. "and" joins two ends only after "between", "और" only before "के बीच".
const JOINERS = [' ?[-–—] ?', ' to ', ' se (?:lekar )?', ' से (?:लेकर )?', ' and (?<=between [₹$€£]?\\d[\\d,.]* and )',
  ' (?:और|aur) (?=[^.!?\u0964\\n]{0,40}(?:के बीच|ke (?:beech|bich)))']; // hinglish-ok: joining words read in slides and pages
const HI_END_SIZE = `(?:${HI_SIZE}|ट्रिलियन)(?![${HI_LETTERS}])`;
const END_SIZE = `%|per ?cent(?![a-z])|pratishat(?![a-z])|(?:[kmb]|bn|mn)(?![a-z])|${ONE_SIZE}(?: ${ONE_SIZE})*|${HI_END_SIZE}(?: ${HI_END_SIZE})*`; // hinglish-ok: unit words read in posts
const RANGE = new RegExp(`(?<![\\w.,-])([₹$€£]?)(\\d[\\d,.]*)(${JOINERS.join('|')})([₹$€£]?)(\\d[\\d,.]*)( ?(?:${END_SIZE}))?`, 'gi');
const plainNumber = (digits) => Number(digits.replace(/,/g, ''));
const bothEnds = (text, spaced) => text.replace(RANGE, (all, sign, from, dash, sign2, to, size = '') => {
  if (dash.length > 1 && !spaced) return all;
  if (!(size || (/[-–—]/.test(dash) && (sign || sign2))) || (/^ ?[%pपफ]/i.test(size) && (sign || sign2))) return all; // "₹999-50% off" is no range
  return `${sign || sign2}${from}${plainNumber(from) <= plainNumber(to) ? size : ''} - ${sign2 || sign}${to}${size}`; // "₹50,000-1 lakh" is no 50,000 lakh
});
/** The text as the figures are read from it: "Rs. 500" and "INR 500" are ₹500, "USD 40" is $40, and a size word of the next line belongs to no figure of this one. */
const tidy = (text) => text.normalize('NFC').replace(/\n/g, '\n\n').replace(/(?<![A-Za-z])(?:Rs\.?|INR) ?(?=\d)/gi, '₹').replace(/(?<![A-Za-z])USD ?(?=\d)/gi, () => '$');
const A_SIZE = new RegExp(`\\ban? (?=${ONE_SIZE})`, 'gi'); // "a trillion dollar company"

/** "24/7", "Top 10", "#12" and the 1 of "1 dollar = ₹88" count nothing a source would say. */
const isPhrase = (text, f) => (f.prev === 'top' && !isKind(f)) || text[f.index - 1] === '#' || /^(?:24\/7\b|1 (?:dollar|usd) ?[=≈~])/i.test(text.slice(f.index));

/** These digits stand in the source as they are, also in a date or a name ("2026-10-16", "v2.1", "Qwen3.5"). */
const standsIn = (source, f) => new RegExp(`(?<![\\d.,])${f.digits.replace('.', '\\.')}(?!\\d|[.,]\\d)`).test(source);

/** A price that may be worked out from this one in another currency: a rupee price is 60 to 160 times it, the others are near each other. */
function workedOut(f, g) {
  if (!isMoney(f) || !isMoney(g) || f.unit === g.unit) return false;
  if (f.unit !== '₹' && g.unit !== '₹') return Math.max(f.value, g.value) <= 2 * Math.min(f.value, g.value);
  const times = f.unit === '₹' ? f.value / g.value : g.value / f.value;
  return times >= 60 && times <= 160;
}

/**
 * What is wrong with a figure of a slide beside its source: null (it is there), 'look', or 'wrong': a price or percent of which the source has only other
 * values. Not so sure: a price that may be worked out from another currency, "100%", which may only say "all", and nothing ("₹0", "0%"), which a page
 * often writes as "free" or "no". A count is never sure; a small one is
 * asked about only when the source has another of its unit.
 */
function strange(f, source, says) {
  if (says.some((g) => sameFigure(f, g) && (!isKind(f) || g.unit === f.unit))) return null;
  if (!isKind(f)) return (f.size === 1 && standsIn(source, f)) || (small(f) && !says.some((g) => f.unit && g.unit === f.unit)) ? null : 'look';
  if ((f.unit === '%' && f.value === 100) || f.value === 0 || says.some((g) => workedOut(f, g))) return 'look';
  return says.some((g) => g.unit === f.unit) ? 'wrong' : 'look';
}

/** The figures of one reading of a slide that are missing from its source, or say something else there: [{ f, how, said }]. */
function amiss(text, { source, says, slideSaysDown, cited }) {
  const lookedFor = new Set(numbersIn(text, { counted: true }).map((f) => f.index)); // a bare "7" that counts no word need not be in the source
  return figuresIn(text).filter((raw) => !isYear(raw) && !isPhrase(text, raw)).map((raw) => {
    const f = readAs(text, sized(text, raw));
    const missing = lookedFor.has(raw.index) ? strange(f, source, says) : null;
    if (missing) return { f, how: inPoints(f, says) || saidInPoints(f, source) ? 'look' : missing, said: saidAs(text, f) };
    return { f, how: changeOf(text, f, says, { slideSaysDown, cited, sure: isKind(f) }), said: saidAs(text, f) };
  }).filter((n) => n.how);
}

/** The dates, years and number words of a slide that its source does not say. A photo credit is no fact of the news. */
function amissInWords(slide, lines, { source, says }, sources) {
  const credits = new Set([slide.credit, slide.photo?.credit, slide.person?.credit].filter(Boolean));
  return [...new Set(lines.filter((l) => !credits.has(l)).map(tidy)
    .flatMap((line) => [...datesMissing(line, source, sources), ...monthsMissing(line, source, sources), ...yearsMissing(line, source, says, sources), ...wordsMissing(line, source, says)]))];
}

/**
 * [{ slide, said, sure, whole }]: the numbers (slides from 1) that the source of their slide does not say, or says with another sign, order or unit; no
 * source of the post when the slide names none. evidence: the rows of the post's sources. sure: it is wrong (strange), and whole: no page is saved only
 * in part, so it cannot stand further down in it.
 */
export function numbersNotInSource(spec, evidence = []) {
  const rows = new Map(evidence.map((e) => [e.id, e]));
  const of = (ids) => (spec.sources ?? []).filter((s) => !ids?.length || ids.includes(s.id)).map((s) => rows.get(s.evidenceId)).filter(Boolean);
  return (spec.slides ?? []).flatMap((slide, i) => {
    if (NO_FACTS.has(slide.type)) return [];
    const sources = of(slide.sourceIds);
    if (!sources.length) return []; // no source is saved: there is nothing to compare with
    const source = tidy(sources.map(sourceText).join('\n')).replace(A_SIZE, '1 ');
    const says = [false, true].flatMap((spaced) => {
      const text = bothEnds(source, spaced);
      return figuresIn(text, { spelled: true }).map((g) => ({ ...sized(text, g), page: text }));
    });
    const whole = sources.every((e) => textState(e) === 'full' && !e.excerpt.startsWith('%PDF')); // a PDF was saved as its bytes: nobody can read a number there
    const lines = slideText(slide);
    const beside = { source, says, slideSaysDown: saysDown(lines.join(' ')), cited: !!slide.sourceIds?.length };
    const [apart, together] = [amiss(bothEnds(tidy(lines.join('\n')), false), beside), amiss(bothEnds(tidy(lines.join(' ')), true), beside)]; // "₹10,372" over "crore ka mission" is one number, "₹500" over "Crore log" is not
    const figures = apart.map((n) => ({ ...n, again: together.filter((m) => m.f.digits === n.f.digits) })).filter((n) => n.again.length)
      .map(({ how, said, again }) => ({ slide: i + 1, said, sure: how === 'wrong' && again.some((m) => m.how === 'wrong') && whole, whole }));
    return [...figures, ...amissInWords(slide, lines, beside, sources).map((said) => ({ slide: i + 1, said, sure: false, whole }))];
  });
}
