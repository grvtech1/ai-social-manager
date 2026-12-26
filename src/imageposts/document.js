// The shared image document (Phase 09): slide ids the app gives, and the four revisions of a post, derived (never
// stored). Pure: no database, no drawing, no settings, so a files-only check can use it.
import { canonicalJson, newId, sha256 } from '../core/util.js';
import { AppError, invalid } from '../core/errors.js';

const hashOf = (value) => sha256(canonicalJson(value));

/** Changes kept to undo (the last few; older ones fall off). */
export const MAX_UNDO = 5;
const OWN_KEYS = ['format', 'guide', 'altText'];
const KEPT_ON_REWRITE = ['forkOf', 'madeFrom', 'import', 'aiLabel'];

/** The answer of a design tool while the switch is off (a route that is not switched on, like Suggest edits). */
export const designToolsOff = () => new AppError('design_tools_off', 'Design tools for image posts are switched off.', { status: 404, hint: 'Turn them on in Settings, AI.' });

/** The switch imagePosts.designTools: anything but true means off. */
export function assertDesignTools(settings) {
  if (settings?.imagePosts?.designTools !== true) throw designToolsOff();
}

/**
 * The spec as a caller may write it: the app's own keys never come from the caller. A slide id stays only when the post
 * already holds it (so an id can move with its slide); format, guide and altText are the stored post's own, or absent.
 * Two slides that keep one id are refused.
 */
export function keepOwnKeys(spec, stored = null) {
  const { format: _format, guide: _guide, altText: _altText, ...rest } = spec;
  const own = Object.fromEntries(OWN_KEYS.filter((key) => stored?.[key] !== undefined).map((key) => [key, stored[key]]));
  if (!Array.isArray(rest.slides)) return { ...rest, ...own };
  const held = new Set((stored?.slides ?? []).map((s) => s.id).filter(Boolean));
  const slides = rest.slides.map(({ id, ...slide }) => (held.has(id) ? { ...slide, id } : slide));
  const kept = slides.map((s) => s.id).filter(Boolean);
  if (new Set(kept).size !== kept.length) throw invalid('Two slides have the same id.');
  return { ...rest, ...own, slides };
}

/**
 * The record of how a post was made, after a write. rewrite:true = the AI wrote the content: what it wrote replaces the
 * old, undo and the rest go, and where the post came from (forkOf, madeFrom, import) stays. rewrite:false = a shallow
 * overlay: the new keys win and nothing is cleared.
 */
export function mergeGeneration(existing, incoming, { rewrite }) {
  if (!rewrite) return { ...(existing ?? {}), ...incoming };
  const kept = Object.fromEntries(KEPT_ON_REWRITE.filter((key) => existing?.[key] !== undefined).map((key) => [key, existing[key]]));
  return { ...kept, ...incoming };
}

/**
 * Every slide with an id, as a new spec: a slide's own id is kept; a slide without one takes the id of the previous
 * slide at the same position and of the same type, when no other slide holds it; else a new id. Two slides with one
 * id are refused. A hook link that named a slide by position (slide-<n>) now names the id that slide just got.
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
  return { ...spec, slides, ...linkToIds(spec, slides) };
}

/** The hook link of a spec, moved from a slide's place (slide-<n>) to the id that slide was given; {} when nothing moves. */
function linkToIds(spec, slides) {
  const ref = spec.hookChoice?.answerRef;
  const place = /^slide-(\d+)$/.exec(ref?.slideId ?? '');
  const n = place ? Number(place[1]) - 1 : -1;
  if (n < 0 || !slides[n] || spec.slides[n].id) return {};
  return { hookChoice: { ...spec.hookChoice, answerRef: { ...ref, slideId: slides[n].id } } };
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
