// "Change the slides": what may move, be copied or be taken out, and the document each change makes. Pure: a document and its look in; a new frozen document,
// or '' for "allowed" and one plain sentence for "not". The rules are the server's own (src/imageposts/spec.js: 4 to 9 slides, the cover first, the call to
// action last, the order some looks need); test/v5-pictures-arrange-model.test.js asks the server's check about every move, copy and removal of every look.
import { LIMITS } from '../../../v2/features/posts/posts.api.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { fmt } from '../../strings/en.js';
import { freezeDeep } from './picture.doc.model.js';

const A = MAKE.slides;
const MAX = LIMITS.slidesMax;
const MIN = LIMITS.slidesMin;

const place = (list, from, to) => { const rest = list.filter((_, i) => i !== from); return [...rest.slice(0, to), list[from], ...rest.slice(to)]; };
const placesOf = (slides, type) => slides.flatMap((s, i) => (s.type === type ? [i] : []));
const isEnd = (slides, i) => i === 0 || i === slides.length - 1;

// The order a look needs: the answer of a Quiz is second, a Top 3 counts 3, 2, 1 right after its cover, a mistake stands before the right way.
const IN_ORDER = Object.freeze({
  quiz: (slides) => placesOf(slides, 'answer')[0] === 1,
  top3: (slides) => [3, 2, 1].every((rank, i) => slides[i + 1]?.type === 'rank' && slides[i + 1].rank === rank),
  mistake: (slides) => { const tone = (t) => slides.findIndex((s) => s.type === 'example' && s.tone === t); return tone('bad') < tone('good'); },
});
// The slides a look has a fixed number of: they are not copied and not taken out.
const COUNTED = Object.freeze({ quiz: 'answer', top3: 'rank', mistake: 'example' });

/** May the slide at `from` stand at `to`? */
export function moveProblem(doc, template, from, to) {
  const { slides } = doc;
  const last = slides.length - 1;
  if (from === to) return '';
  if (from === 0 || to <= 0) return A.firstStays;
  if (from === last || to >= last) return A.lastStays;
  const holds = IN_ORDER[template];
  return holds?.(slides) && !holds(place(slides, from, to)) ? A.order[template] : ''; // a post that is out of order already is for the app to judge
}

export function copyProblem(doc, template, i) {
  const { slides } = doc;
  if (isEnd(slides, i)) return A.endsCopy;
  if (COUNTED[template] === slides[i].type) return A.once[template];
  return slides.length >= MAX ? fmt(A.atMax, { max: MAX }) : '';
}

export function outProblem(doc, template, i) {
  const { slides } = doc;
  const { type } = slides[i];
  const only = (n) => placesOf(slides, type).length <= n;
  if (isEnd(slides, i)) return A.endsOut;
  if (COUNTED[template] === type) return A.needs[template];
  if (template === 'chat' && type === 'chat' && only(2)) return A.needs.chat;
  if (['chat', 'mistake'].includes(template) && type === 'prompt' && only(1)) return A.needs.prompt;
  return slides.length <= MIN ? fmt(A.atMin, { min: MIN }) : '';
}

/** Per slide: why not ('' = allowed) for one place earlier, one place later, a copy and out; `fixed` = it can go nowhere, so it lies taped to the desk. */
export const slotsOf = (doc, template) => doc.slides.map((s, i, all) => Object.freeze({
  earlier: moveProblem(doc, template, i, i - 1), later: moveProblem(doc, template, i, i + 1), copy: copyProblem(doc, template, i), out: outProblem(doc, template, i),
  fixed: all.every((_, to) => to === i || moveProblem(doc, template, i, to) !== ''),
}));

const withSlides = (doc, slides) => freezeDeep({ ...doc, slides });
const asNew = ({ id, ...slide }) => slide; // a copy is a slide of its own: the app gives it its own id

export const moved = (doc, from, to) => withSlides(doc, place(doc.slides, from, to));
export const copied = (doc, i) => withSlides(doc, [...doc.slides.slice(0, i + 1), asNew(doc.slides[i]), ...doc.slides.slice(i + 1)]);
export const without = (doc, i) => withSlides(doc, doc.slides.filter((_, k) => k !== i));

/** Where a dragged slide lands: the number of other slides whose middle is left of the pointer. `middles` = the middle of every slide, in order. */
export const dropPlace = (middles, from, x) => middles.filter((m, i) => i !== from && m < x).length;
