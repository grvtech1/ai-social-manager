// A number on a news slide must be in the source of that slide: "5%" is not "17.5%", "₹1,500" is not "₹15,000". Values are compared, not digits
// ("5 lakh" is "500,000"), with the same helper as the numbers of a video (src/qc/post-facts.js). Pure: the evidence rows are given.
import { figuresIn, numbersIn, sameFigure, small } from '../research/figures.js';
import { sourceText, textState } from '../research/source-words.js';
import { slideText } from './spec.js';

const NO_FACTS = new Set(['prompt', 'cta']); // a text to copy and a question: "under 100 words" is no news

/**
 * [{ slide, said, sure }]: the numbers (slides from 1) that the source of their slide does not say, or no source of the post when the slide names none.
 * evidence: the rows of the post's sources. sure: false when only a part of a source's page is saved, so the number may stand further down in it.
 */
export function numbersNotInSource(spec, evidence = []) {
  const rows = new Map(evidence.map((e) => [e.id, e]));
  const of = (ids) => (spec.sources ?? []).filter((s) => !ids?.length || ids.includes(s.id)).map((s) => rows.get(s.evidenceId)).filter(Boolean);
  return (spec.slides ?? []).flatMap((slide, i) => {
    if (NO_FACTS.has(slide.type)) return [];
    const sources = of(slide.sourceIds);
    if (!sources.length) return []; // no source is saved: there is nothing to compare with
    const says = sources.flatMap((e) => figuresIn(sourceText(e), { spelled: true }));
    const sure = sources.every((e) => textState(e) === 'full');
    return numbersIn(slideText(slide).filter(Boolean).join('\n'), { counted: true })
      .filter((f) => !(small(f) && !f.unit) && !says.some((g) => sameFigure(f, g)))
      .map((f) => ({ slide: i + 1, said: f.label, sure }));
  });
}
