// The shared image document (Phase 09): slide ids the app gives, and the four revisions of a post, derived (never
// stored). Pure: no database, no drawing, no settings, so a files-only check can use it.
import { canonicalJson, newId, sha256 } from '../core/util.js';
import { invalid } from '../core/errors.js';

const hashOf = (value) => sha256(canonicalJson(value));

/**
 * Every slide with an id, as a new spec: a slide's own id is kept; a slide without one takes the id of the previous
 * slide at the same position and of the same type, when no other slide holds it; else a new id. Two slides with one
 * id are refused.
 */
export function ensureSlideIds(spec, previousSlides = []) {
  const given = spec.slides.map((s) => s.id).filter(Boolean);
  if (new Set(given).size !== given.length) throw invalid('Two slides have the same id.');
  const used = new Set(given);
  const slides = spec.slides.map((slide, i) => {
    if (slide.id) return slide;
    const before = previousSlides[i];
    const id = before?.id && before.type === slide.type && !used.has(before.id) ? before.id : newId('sl');
    used.add(id);
    return { ...slide, id };
  });
  return { ...spec, slides };
}

/**
 * What changed in a post, in four parts: source (the sources and what each slide cites), design (what is drawn),
 * caption (caption and hashtags; never redraws) and delivery (the format and the drawn pictures, in order).
 */
export function documentRevisions(post) {
  const spec = post.spec ?? {};
  const slides = spec.slides ?? [];
  const cites = Object.fromEntries(slides.map((s, i) => [s.id ?? `legacy-${i + 1}`, s.sourceIds ?? []]));
  return {
    source: hashOf({ sources: spec.sources ?? [], cites }),
    design: hashOf({ template: spec.template, brand: spec.brand, language: spec.language, title: spec.title, slides, guide: spec.guide }),
    caption: hashOf({ caption: spec.caption, hashtags: spec.hashtags ?? [] }),
    delivery: hashOf({ format: spec.format ?? 'carousel', slides: (post.slides ?? []).map((d) => [d.id ?? null, d.sha256]) }),
  };
}
