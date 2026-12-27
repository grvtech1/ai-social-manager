// Small letters: which picture has them and which slide's words to open for it. Pure: the detail of GET /api/image-posts/:id in, rows out.
// The app numbers PICTURES (renderIssues "slide 3: heading", and the phone check of a short guide). Pictures are not slides: a Classic news post has a
// Sources page of its own before the last slide, and some looks draw the last slide as a bar on the one before it. So a picture is matched by kind.
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';

const ISSUE = /^slide (\d+): (.+)$/i;

/** The slide (0-based) whose words are on picture `n` (1-based), or null when no words of his are there (the Sources page) or it cannot be told. */
export function slideOfPicture(raw, n) {
  const files = Array.isArray(raw?.slideFiles) ? raw.slideFiles : [];
  const slides = raw?.spec?.slides?.length ?? 0;
  const file = files[n - 1];
  if (!file || file.type === 'sources') return null;
  const at = files.slice(0, n - 1).filter((f) => f.type !== 'sources').length;
  return at < slides ? at : null;
}

/** The parts the drawing names when his words did not fit at a size a person can read (src/imageposts/render.js and templates/; the test pins them). */
export const LETTER_PARTS = new Set(['answer word', 'call to action', 'caption', 'card', 'cell', 'column name', 'comment ask', 'event', 'follow button', 'heading',
  'headline', 'hook', 'item', 'label', 'list item', 'message', 'name', 'note', 'number', 'option', 'point', 'prompt', 'question', 'quote', 'row label', 'source title',
  'sources line', 'stamp', 'statement', 'step', 'subject', 'subtitle', 'tag', 'text', 'trademark line', 'truth', 'why']);
/** The two boxes of a before-and-after slide are named by their labels. A box without one is drawn under a default name that starts with a capital; the
 * drawing's other part names do not. */
function boxName(raw, n, part) {
  const s = raw?.spec?.slides?.[slideOfPicture(raw, n)];
  if (s?.type !== 'compare') return false;
  return s.beforeLabel === part || s.afterLabel === part || ((!s.beforeLabel || !s.afterLabel) && /^[A-Z]/.test(part));
}

const row = (raw, n, part, text) => Object.freeze({ text, part, picture: n - 1, slide: slideOfPicture(raw, n) });

/** The notes of the app about the drawn slides: [{ text, part, picture (0-based), slide (0-based) | null }]. A note that is not about small letters (a missing
 * picture, no credit line, too much on a slide) stays as it was written. */
export function smallLetters(raw) {
  const drawn = (Array.isArray(raw?.renderIssues) ? raw.renderIssues : []).filter((x) => typeof x === 'string' && x.trim()).map((issue) => {
    const m = ISSUE.exec(issue);
    return m && (LETTER_PARTS.has(m[2].trim()) || boxName(raw, Number(m[1]), m[2].trim())) ? row(raw, Number(m[1]), m[2].trim(), fmt(MORE.small.line, { n: m[1], part: m[2].trim() })) : Object.freeze({ text: null, issue, part: '', picture: 0, slide: null });
  });
  const phone = (Array.isArray(raw?.phoneCheck?.issues) ? raw.phoneCheck.issues : []).filter((i) => typeof i?.sentence === 'string' && Number.isInteger(i.slide))
    .map((i) => row(raw, i.slide, String(i.element ?? ''), i.sentence));
  return Object.freeze([...drawn, ...phone]);
}

/** The box to put him in: the one the note names, else the first of the slide. `fields` = picture.doc.model.js fieldsOf(). */
export const fieldFor = (fields, part) => (fields.find((f) => f.key === part || String(f.label).toLowerCase() === String(part).toLowerCase()) ?? fields[0])?.key ?? null;

/** Why Approve waits although nothing is wrong with the words: a short guide whose letters are small on a phone. He may approve it all the same. */
export function smallOnPhone(raw) {
  if (raw?.spec?.guide !== true) return '';
  if ((raw.value?.items ?? []).some((i) => String(i.id ?? '').startsWith('guide-') && !i.ok && i.fix)) return ''; // the app refuses these whatever he says
  return String(raw.phoneCheck?.issues?.find((i) => i.kind === 'size')?.sentence ?? '');
}
