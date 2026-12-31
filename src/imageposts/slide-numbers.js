// A number on a news slide must be in the source of that slide: "5%" is not "17.5%", "₹1,500" is not "₹15,000". Values are compared, not digits
// ("5 lakh" is "500,000"), with the same helper as the numbers of a video (src/qc/post-facts.js). Pure: the evidence rows are given.
// Not compared here: dates and years, numbers a slide spells out, a changed sign.
import { figuresIn, numbersIn, sameFigure, small } from '../research/figures.js';
import { sourceText, textState } from '../research/source-words.js';
import { slideText } from './spec.js';

const NO_FACTS = new Set(['prompt', 'cta']); // a text to copy and a question: "under 100 words" is no news
const MONEY = new Set(['₹', '$', '€', '£']);
const isMoney = (f) => MONEY.has(f.unit);
const isKind = (f) => f.unit === '%' || isMoney(f);

// Size words that figures.js leaves out, also one after another ("5 lakh crore", "five million"); T is trillion only right after the digits.
const SIZES = { thousand: 1e3, hazaar: 1e3, hazar: 1e3, lakh: 1e5, million: 1e6, crore: 1e7, cr: 1e7, billion: 1e9, trillion: 1e12, tn: 1e12 }; // hinglish-ok: size words read in posts, not UI text
const SIZE_WORD = new RegExp(`^[\\s-]?(${Object.keys(SIZES).join('|')})\\b`, 'i');
function sized(text, f) {
  let rest = text.slice(f.index + f.text.length);
  let times = /^T\b(?!-)/.test(rest) ? 1e12 : 1;
  for (let m = rest.match(SIZE_WORD); m; m = rest.match(SIZE_WORD)) {
    times *= SIZES[m[1].toLowerCase()];
    rest = rest.slice(m[0].length);
  }
  return times === 1 ? f : { ...f, value: f.value * times, size: f.size * times };
}

/** "24/7", "Top 10" and "#12" count nothing a source would say. */
const isPhrase = (text, f) => f.prev === 'top' || text[f.index - 1] === '#' || /^24\/7\b/.test(text.slice(f.index));

/** These digits stand in the source as they are, also in a date or a name ("2026-10-16", "v2.1", "Qwen3.5"). */
const standsIn = (source, f) => new RegExp(`(?<![\\d.,])${f.digits.replace('.', '\\.')}(?!\\d|[.,]\\d)`).test(source);

/**
 * What is wrong with a figure of a slide beside its source: null (it is there), 'look', or 'wrong': a price or percent of which the source has only other
 * values. A price is not sure when the source has another currency too (it may be worked out); a small count only when the source has another of its unit.
 */
function strange(f, source, says) {
  if (says.some((g) => sameFigure(f, g) && (!isKind(f) || g.unit === f.unit))) return null;
  if (!isKind(f)) return standsIn(source, f) || (small(f) && !says.some((g) => f.unit && g.unit === f.unit)) ? null : 'look';
  const other = isMoney(f) && says.some((g) => isMoney(g) && g.unit !== f.unit);
  return !other && says.some((g) => g.unit === f.unit) && !says.some((g) => sameFigure(f, g)) ? 'wrong' : 'look';
}

/**
 * [{ slide, said, sure, whole }]: the numbers (slides from 1) that the source of their slide does not say, or no source of the post when the slide names none.
 * evidence: the rows of the post's sources. sure: it is wrong (strange), and whole: no page is saved only in part, so it cannot stand further down in it.
 */
export function numbersNotInSource(spec, evidence = []) {
  const rows = new Map(evidence.map((e) => [e.id, e]));
  const of = (ids) => (spec.sources ?? []).filter((s) => !ids?.length || ids.includes(s.id)).map((s) => rows.get(s.evidenceId)).filter(Boolean);
  return (spec.slides ?? []).flatMap((slide, i) => {
    if (NO_FACTS.has(slide.type)) return [];
    const sources = of(slide.sourceIds);
    if (!sources.length) return []; // no source is saved: there is nothing to compare with
    const source = sources.map(sourceText).join('\n');
    const says = figuresIn(source, { spelled: true }).map((g) => sized(source, g));
    const whole = sources.every((e) => textState(e) === 'full');
    const text = slideText(slide).filter(Boolean).join('\n');
    return numbersIn(text, { counted: true }).filter((f) => !isPhrase(text, f)).map((f) => [f, strange(sized(text, f), source, says)])
      .filter(([, how]) => how).map(([f, how]) => ({ slide: i + 1, said: f.label, sure: how === 'wrong' && whole, whole }));
  });
}
