// Which drawn picture belongs to which slide, and the row of prints made from it. Pure. The pictures are NOT the slides: some looks draw the last slide as a bar
// on the one before it (one picture less), and a Classic news post has a Sources page of its own before the last slide (one more). So a picture is matched by
// kind and by what its slide says, never by its number: a slide keeps its last picture while the app draws the post again in another order.
import { ownFile } from '../../../v2/features/posts/posts.api.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';
import { fieldsOf, sameDoc, slideKeyOf } from './picture.doc.model.js';
import { slotsOf } from './arrange.model.js';

const srcOf = (f) => [f?.jpg, f?.png].find(ownFile) ?? null;

/** The pictures of a post that is drawn: { prints: [{ key, type, src }] (one per slide that has one), joined (the last slide is a bar), sources }; null when it has none. */
export function shownOf(raw) {
  const slides = Array.isArray(raw?.spec?.slides) ? raw.spec.slides : [];
  const files = (Array.isArray(raw?.slideFiles) ? raw.slideFiles : []).filter((f) => srcOf(f));
  if (!slides.length || !files.length) return null;
  const own = files.filter((f) => f.type !== 'sources');
  const prints = [];
  for (const slide of slides) {
    const f = own[prints.length];
    if (f && (!f.type || f.type === slide.type)) prints.push(Object.freeze({ key: slideKeyOf(slide), type: slide.type, src: srcOf(f) }));
  }
  const sources = files.find((f) => f.type === 'sources');
  return Object.freeze({ prints: Object.freeze(prints), joined: prints.length === slides.length - 1, sources: sources ? srcOf(sources) : null });
}

/** The picture of every slide of `doc` (or null): the slide's own; for a copy its original's; for changed words the last one of the same kind. */
export function picturesOf(doc, shown) {
  const left = [...(shown?.prints ?? [])];
  const take = (fits) => { const i = left.findIndex(fits); return i < 0 ? null : left.splice(i, 1)[0]; };
  const own = doc.slides.map((s) => { const key = slideKeyOf(s); return take((p) => p.key === key) ?? shown?.prints.find((p) => p.key === key) ?? null; });
  return doc.slides.map((s, i) => (own[i] ?? take((p) => p.type === s.type))?.src ?? null);
}

/** The slides the page shows, dimmed, while the post is drawn again: the last pictures in the order the post has now. `keep` itself when the order is the same. */
export function keptSlides(doc, shown, keep) {
  if (!doc || !shown) return keep;
  const all = picturesOf(doc, shown).filter(Boolean);
  const srcs = shown.sources ? [...all.slice(0, -1), shown.sources, ...all.slice(-1)] : all;
  if (srcs.length === keep.length && srcs.every((src, i) => src === keep[i].src)) return keep;
  return srcs.map((src, i) => Object.freeze({ n: i + 1, src, alt: fmt(PIC.slide.altPlain, { n: i + 1, total: srcs.length }) }));
}

/** The picture that shows slide `at` (0-based): a Sources page stands before the last slide, and a slide drawn as a bar is on the picture before it. */
export const pictureAt = (at, slides, pictures) => Math.max(0, at >= slides - 1 ? pictures - 1 : Math.min(at, pictures - 1));

/** The page's model while the app does not have his last change yet: the slides stand in the order he left them, with the pictures they have. `model` itself when none moved. */
export function asLeft(model, theirs, mine, shown) {
  if (!theirs || !mine || sameDoc(theirs, mine)) return model;
  const slides = keptSlides(mine, shown, model.slides);
  return slides === model.slides ? model : Object.freeze({ ...model, slides: Object.freeze(slides), total: slides.length, dimmed: true });
}

// The line that names a slide: its headline first, a label or a number only when there is nothing better.
const FIRST = ['hook', 'headline', 'heading', 'statement', 'quote', 'name', 'text', 'caption', 'prompt', 'body', 'label', 'word', 'value'];
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export function wordsOf(doc, i) {
  const said = new Map(fieldsOf(doc, i).map((f) => [f.key, String(f.value).replace(/\*/g, '').split('\n')[0].trim()]));
  return clip(FIRST.map((k) => said.get(k)).find(Boolean) ?? '', 70);
}

const hash = (s) => { let h = 5381; for (const c of s) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36); };

/**
 * The desk: { slides: [{ n, id, src, words, joined, picked, fixed }], sources, picked: { n, earlier, later, copy, out } (why not, '' = allowed), total, drawing }.
 * `id` is the slide's own mark: it goes with the slide to its new place, so the page moves the print and does not draw it again.
 */
export function deskOf({ doc, look, shown, at, drawing }) {
  const slots = slotsOf(doc, look);
  const srcs = picturesOf(doc, shown);
  const last = doc.slides.length - 1;
  const seen = new Map();
  const slides = doc.slides.map((s, i) => {
    const key = hash(slideKeyOf(s));
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return Object.freeze({ n: i + 1, id: `pic-pr-${key}-${nth}`, src: srcs[i], words: wordsOf(doc, i), joined: i === last && !srcs[i] && shown?.joined === true, picked: i === at, fixed: slots[i].fixed });
  });
  return Object.freeze({ slides: Object.freeze(slides), sources: shown?.sources ?? null, picked: Object.freeze({ n: at + 1, ...slots[at] }), total: doc.slides.length, drawing: Boolean(drawing) });
}
