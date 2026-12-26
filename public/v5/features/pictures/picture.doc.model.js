// UI3 step 9 (S4): the document he edits (slides, caption, hashtags) as whole, deeply frozen values, and who may edit it. Pure: no DOM, no network.
// The field rules (which text a slide has, how a line is cleaned, what a hashtag may be) are the older Posts screen's own; nothing is copied here.
import { LIMITS, addTag, editSlide, slideFields } from '../../../v2/features/posts/posts.api.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';

const R = PIC.edit.readOnly;

/** A deep copy that nothing can change. */
export function freezeDeep(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const v of Object.values(value)) freezeDeep(v);
  return Object.freeze(value);
}

const plain = (v) => JSON.parse(JSON.stringify(v));

/** The document of a post detail: { slides, caption, hashtags }, or null when the post has no spec. */
export function docOf(raw) {
  const spec = raw?.spec;
  if (!spec || !Array.isArray(spec.slides)) return null;
  return freezeDeep(plain({ slides: spec.slides, caption: typeof spec.caption === 'string' ? spec.caption : '', hashtags: Array.isArray(spec.hashtags) ? spec.hashtags : [] }));
}

// Same value whatever the order of the keys: the text is compared, not the object.
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object'
  ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
// What the server does to a saved document: every line and the caption trimmed, a slide that had no id given one. Two documents that differ only so are one.
const trimmedDeep = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map(trimmedDeep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimmedDeep(x)])) : v);
const asServerHolds = (d) => (d && Array.isArray(d.slides) ? { ...d, slides: d.slides.map(({ id, ...rest }) => trimmedDeep(rest)), caption: String(d.caption ?? '').trim() } : d);
export const sameDoc = (a, b) => stable(asServerHolds(a)) === stable(asServerHolds(b));

/** What one slide holds, whatever its id and the spaces around its lines: a slide keeps this key when it moves to another place. */
export const slideKeyOf = (slide) => stable(asServerHolds({ slides: [slide] }).slides[0]);

// A slide without its words: its kind and everything that is not a text field (a photo, the sources it cites).
const frameOf = (slide) => { const words = new Set(slideFields(slide).map((f) => f.key)); return stable(Object.fromEntries(Object.entries(slide).filter(([k]) => k !== 'id' && !words.has(k)))); };
/** Do both documents have the same slides in the same places, whatever their words? Words kept in the browser are kept by place, so they only fit then. */
export const samePlaces = (a, b) => a.slides.length === b.slides.length && a.slides.every((s, i) => frameOf(s) === frameOf(b.slides[i]));

/** What a field holds as one string (a list is one line each). */
export const valueOf = (slide, field) => (field.list ? (Array.isArray(slide?.[field.key]) ? slide[field.key] : []).join('\n') : String(slide?.[field.key] ?? ''));

/** The text fields of slide `index`: [{ key, label, multiline, list, max, value }]. */
export function fieldsOf(doc, index) {
  const slide = doc?.slides?.[index];
  return slide ? slideFields(slide).map((f) => Object.freeze({ ...f, value: valueOf(slide, f) })) : [];
}

/** A new document with one slide's field replaced. A key that is not a text field of that slide changes nothing (the same document comes back). */
export function setField(doc, index, key, text) {
  const slide = doc.slides[index];
  if (!slide || !slideFields(slide).some((f) => f.key === key)) return doc;
  return freezeDeep({ ...doc, slides: editSlide(doc.slides, index, { [key]: text }) });
}

export const setCaption = (doc, text) => freezeDeep({ ...doc, slides: doc.slides, caption: String(text ?? '') });

/** The hashtags typed as words (with or without #, spaces or commas between). -> { doc, error }: an unusable one changes nothing and is said. */
export function setTags(doc, text) {
  const words = String(text ?? '').split(/[\s,]+/).filter(Boolean);
  let tags = [];
  for (const word of words) {
    const next = addTag(tags, word);
    if (next.error) return { doc, error: next.error };
    tags = next.tags;
  }
  return { doc: freezeDeep({ ...doc, slides: doc.slides, hashtags: tags }), error: null };
}

export const tagsText = (doc) => (doc?.hashtags ?? []).join(' ');

const slideTitle = (i, key, label) => fmt(PIC.edit.slideWhere, { n: i + 1, label: label ?? key });

// The slides of two versions as one line: the same ones in another order, or how many. Null when they stand in the same places: then their words are compared.
function slidesBetween(a, b) {
  const C = PIC.edit.conflict;
  const [x, y] = [a.map(slideKeyOf), b.map(slideKeyOf)];
  if (x.join() !== y.join() && [...x].sort().join() === [...y].sort().join()) return { where: C.order, theirs: C.orderTheirs, mine: C.orderMine };
  if (a.length === b.length && a.every((s, i) => s.type === b[i].type)) return null;
  return { where: C.slides, theirs: fmt(C.slidesN, { n: a.length }), mine: fmt(a.length === b.length ? C.slidesOther : C.slidesN, { n: b.length }) };
}

/** What differs between the version the app holds (theirs) and his: [{ where, theirs, mine }]. Another order, number or kind of slides is one line. */
export function changesBetween(theirs, mine) {
  const out = [];
  const a = theirs.slides;
  const b = mine.slides;
  const moved = slidesBetween(a, b);
  if (moved) out.push(moved);
  else {
    a.forEach((s, i) => {
      for (const f of slideFields(s)) {
        const x = valueOf(s, f);
        const y = valueOf(b[i], f);
        if (x !== y) out.push({ where: slideTitle(i, f.key, f.label), theirs: x, mine: y });
      }
    });
  }
  if (theirs.caption !== mine.caption) out.push({ where: 'Caption', theirs: theirs.caption, mine: mine.caption });
  if (tagsText(theirs) !== tagsText(mine)) out.push({ where: 'Hashtags', theirs: tagsText(theirs), mine: tagsText(mine) });
  return out;
}

const EDITABLE = new Set(['review', 'approved', 'generating']);

/** { can, locked, why }: whether the page may offer to change this post's text. An approved post can be changed but is locked until he agrees. */
export function editRules(raw) {
  const state = String(raw?.state ?? '');
  if (raw?.importStatus) return { can: false, locked: false, why: R.imported };
  if (!raw?.spec) return { can: false, locked: false, why: state === 'generating' ? null : R.noSpec }; // still being written: the page says so already
  const job = raw.job && typeof raw.job === 'object' ? raw.job : null;
  if (job && !/\.make$/.test(String(job.type))) return { can: false, locked: false, why: R.posting };
  if (!EDITABLE.has(state)) return { can: false, locked: false, why: R[state] ?? fmt(R.other, { state: state || 'in a state this page does not know' }) };
  return { can: true, locked: state === 'approved', why: null };
}

export const LIMIT = Object.freeze({ caption: LIMITS.captionMax, withTags: LIMITS.captionWithTagsMax, tags: LIMITS.hashtagsMax });

/** The name each field is kept under in the browser (core/drafts.js allows exactly these shapes). */
export const draftName = Object.freeze({ slide: (index, key) => `slide-${index}-${key}`, caption: 'caption', tags: 'hashtags' });
export const isSlideName = (name) => /^slide-\d/.test(name);

/**
 * The saved document with the text kept in the browser put back over it. read(field, savedText) -> { text, serverChanged } | null.
 * -> { doc, fields (the ones brought back), serverChanged (the app's text moved on since he typed) }. Hashtags that are not allowed are not brought back.
 */
export function restoreDoc(doc, read) {
  let next = doc;
  const fields = [];
  let serverChanged = false;
  const take = (name, savedText) => { const kept = read(name, savedText); if (kept) serverChanged = serverChanged || kept.serverChanged === true; return kept; };
  doc.slides.forEach((slide, i) => {
    for (const f of slideFields(slide)) {
      const name = draftName.slide(i, f.key);
      const kept = take(name, valueOf(slide, f));
      if (!kept) continue;
      next = setField(next, i, f.key, kept.text);
      fields.push(name);
    }
  });
  const caption = take(draftName.caption, doc.caption);
  if (caption) { next = setCaption(next, caption.text); fields.push(draftName.caption); }
  const tags = take(draftName.tags, tagsText(doc));
  if (tags) {
    const made = setTags(next, tags.text);
    if (!made.error) { next = made.doc; fields.push(draftName.tags); }
  }
  return { doc: next, fields, serverChanged };
}

/** Every field name of a document a draft can be kept under. */
export const fieldNamesOf = (doc) => [...doc.slides.flatMap((slide, i) => slideFields(slide).map((f) => draftName.slide(i, f.key))), draftName.caption, draftName.tags];
