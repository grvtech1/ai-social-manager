// Edits he makes on the post page that change the slides, after which they are drawn again (no AI): another of the
// AI's hooks on the cover, or a real photo on the cover (looks whose cover shows one) or as a slide of its own.
// Each goes through updateSpec, so a post already approved goes back to his review and a live one cannot change.
import { isDeepStrictEqual } from 'node:util';
import { conflict, invalid } from '../core/errors.js';
import { enqueue } from '../jobs/queue.js';
import { hookOffer, makeHookChoice, specUnits } from '../content/hook-answer.js';
import { angleOf } from './hooks.js';
import { MAX_SLIDES, MIN_SLIDES, validateImagePost } from './spec.js';
import { assertNotImported, getImagePost, restoreSpec, updateSpec } from './store.js';
import { TEMPLATE_RULES } from './templates/rules.js';

export const redraw = (db, id) => enqueue(db, { type: 'imagepost.make', payload: { postId: id, rewrite: false }, idempotencyKey: `imagepost-make:${id}`, allowRepeat: true, maxAttempts: 1 });

/** Saves a change of the slides together with its redraw, or neither: a post never waits for a draw that was not queued. Returns { post, job }. */
export const saveAndRedraw = (db, id, change) => db.tx(() => {
  const post = change();
  return { post, job: redraw(db, id) };
});

// Only a post he is looking at changes here: one set aside (rejected, failed) never comes back from a stale tab.
const EDIT_STATES = new Set(['review', 'approved']);
const STATE_NOTE = Object.freeze({
  published: 'This post is already published', publishing: 'This post is being published', generating: 'This post is still being made',
  rejected: 'This post was set aside', failed: 'This post did not finish',
});

export function specOf(db, id) {
  const post = getImagePost(db, id);
  if (!post.spec) throw conflict('This post has no slides yet');
  if (!EDIT_STATES.has(post.state)) throw conflict(`${STATE_NOTE[post.state] ?? `This post is ${post.state}`}: it cannot change here`, 'Open the post that is waiting for your review.');
  assertNotImported(post);
  return post;
}

/**
 * Everything a photo needs from the post, checked BEFORE anything is downloaded (security review, 17 Oct): the post
 * can change, its cover can show a photo (use cover) or there is room for one more slide (use slide). Returns the post.
 */
export function checkAddPhoto(db, id, use) {
  const post = specOf(db, id);
  const slides = post.spec.slides;
  if (use === 'cover') {
    const template = post.template ?? 'classic';
    if (!TEMPLATE_RULES[template]?.cover.includes('photo')) throw conflict(`The ${template} cover has no place for a photo`, 'Add it as a slide instead (or use the Newsroom or Breaking News look).');
  } else if (use === 'slide') {
    if (slides.length < 2) throw conflict('This post has no slides to put a photo between yet');
    if (slides.length >= MAX_SLIDES) throw conflict(`This post already has ${MAX_SLIDES} slides, the most it can have`, 'Remove a slide (Edit slide text) first, or put the photo on the cover.');
  } else {
    throw invalid('use must be cover or slide');
  }
  return post;
}

/** The slides with the photo on the cover, or as a new slide after slide `after` (never first, never after the cta). */
function slidesWithPhoto(slides, { use, assetId, credit, after, heading, caption }) {
  if (use === 'cover') return [{ ...slides[0], photo: { assetId, credit } }, ...slides.slice(1)];
  const at = Math.min(Math.max(1, Number(after) + 1), slides.length - 1);
  const shot = { type: 'shot', assetId, heading: heading || null, caption: caption || null, credit };
  return [...slides.slice(0, at), shot, ...slides.slice(at)];
}

/** Put another of the AI's hooks on the cover; the one it replaces joins the others. His pick is recorded (hookChoice). Returns { post, job }. */
export function swapHook(db, id, hook) {
  const post = specOf(db, id);
  const options = post.spec.hookOptions ?? [];
  if (typeof hook !== 'string' || !options.includes(hook)) throw invalid('That hook is not one of this post\'s other hooks');
  const [cover, ...rest] = post.spec.slides;
  const offer = hookOffer(hook, { units: specUnits(post.spec), angle: angleOf(hook, { kind: post.kind, template: post.template }) });
  const hookChoice = makeHookChoice(offer, { chosenBy: 'owner', contentRevision: post.specHash ?? 0, format: 'image_post' });
  const next = { ...post.spec, slides: [{ ...cover, hook }, ...rest], hookOptions: [cover.hook, ...options.filter((h) => h !== hook)], hookChoice };
  return saveAndRedraw(db, id, () => {
    const updated = updateSpec(db, id, next, { action: 'hook' });
    db.audit('owner', 'imagepost.hook', id, { hook });
    return updated;
  });
}

/**
 * A real photo (an asset of kind image, with its credit line) on the cover, in place of an earlier one, or as a new
 * slide after slide `after` (never before the cover or after the call to action). Returns { post, job }.
 */
export function addPhoto(db, id, { assetId, credit, use = 'slide', after = 0, heading = null, caption = null }) {
  const post = checkAddPhoto(db, id, use);
  const asset = db.get('SELECT kind FROM assets WHERE id = ?', assetId);
  if (asset?.kind !== 'image') throw invalid('That is not a photo of this app (add the photo first)');
  if (typeof credit !== 'string' || !credit.trim()) throw invalid('A photo needs its credit line (who took it and the licence)');
  const nextSlides = slidesWithPhoto(post.spec.slides, { use, assetId, credit: credit.trim(), after, heading, caption });
  return saveAndRedraw(db, id, () => {
    const updated = updateSpec(db, id, { ...post.spec, slides: nextSlides }, { action: 'photo' });
    db.audit('owner', 'imagepost.photo', id, { assetId, use });
    return updated;
  });
}

// ---- move and duplicate a slide (wave 4) ----
// Both change the order or the number of slides, so they go through updateSpec like every edit above: the validation of spec.js runs (4 to 9 slides, cover
// first, call to action last, the rules of the look), an approved post goes back to his review, and the pictures are drawn again. spec.js words its
// complaints for the AI ("slides.2: ..."); here every refusal is a plain sentence he can act on.
const MOVE_NOTE = Object.freeze({
  quiz: 'In a Quiz post the answer slide stays second.',
  top3: 'In a Top 3 post the rank slides stay in order, right after the cover.',
  mistake: 'In a Mistake vs right post the wrong example stays before the right one.',
});
const COPY_NOTE = Object.freeze({
  quiz: 'A Quiz post has exactly one answer slide, so it cannot be copied.',
  top3: 'A Top 3 post has exactly three rank slides, so a rank slide cannot be copied.',
  mistake: 'A Mistake vs right post has one wrong and one right example, so they cannot be copied.',
});
const FIXED_ENDS = 'The cover stays first and the last slide stays last.';

function slideNumber(slides, n, what) {
  if (!Number.isInteger(n)) throw invalid('Slide numbers must be whole numbers.');
  if (n < 0 || n >= slides.length) throw invalid(`There is no slide ${n + 1} in this post.`, { [what]: n });
  return n;
}

const isEnd = (slides, i) => i === 0 || i === slides.length - 1;

/** Rebuilds the post with `slides`, or says in plain words why the look refuses it. */
function apply(db, id, post, slides, note, action, details) {
  const spec = { ...post.spec, slides };
  const checked = validateImagePost({ ...spec, kind: post.kind, template: post.template });
  if (!checked.ok) throw invalid(note[post.template] ?? 'That change would break the post, so it was not made.');
  return saveAndRedraw(db, id, () => {
    const updated = updateSpec(db, id, spec, { action: action.replace(/^imagepost\./, '') });
    db.audit('owner', action, id, details);
    return updated;
  });
}

/** Moves the slide at `index` to place `to` (both 0-based). Returns { post, job }. */
export function moveSlide(db, id, { index, to }) {
  const post = specOf(db, id);
  const { slides } = post.spec;
  slideNumber(slides, index, 'index');
  slideNumber(slides, to, 'to');
  if (isEnd(slides, index) || isEnd(slides, to)) throw invalid(FIXED_ENDS);
  if (index === to) throw invalid('That slide is already there.');
  const next = slides.filter((_, i) => i !== index);
  next.splice(to, 0, slides[index]);
  return apply(db, id, post, next, MOVE_NOTE, 'imagepost.move', { index, to });
}

/** Puts a copy of the slide at `index` right after it (up to 9 slides). Returns { post, job }. */
export function duplicateSlide(db, id, { index }) {
  const post = specOf(db, id);
  const { slides } = post.spec;
  slideNumber(slides, index, 'index');
  if (isEnd(slides, index)) throw invalid('The cover and the last slide cannot be copied.');
  if (slides.length >= MAX_SLIDES) throw invalid(`A post has at most ${MAX_SLIDES} slides.`);
  const { id: _own, ...copy } = structuredClone(slides[index]); // a copy is its own slide: it never carries the id of the one it was made from
  const next = [...slides.slice(0, index + 1), copy, ...slides.slice(index + 1)];
  return apply(db, id, post, next, COPY_NOTE, 'imagepost.duplicate', { index });
}

/**
 * Takes a copy back (the Undo of "Duplicate slide N"). Only his own photos could be removed on the page, so a copied text slide would stay for good. This removes the
 * slide at `index` only when it still has an identical twin right next to it: the copy just made, or any unchanged duplicate. An original slide, a copy he has edited
 * since, the cover and the last slide stay. Like every slide edit it works on the slides the server holds now, goes back to his review and is drawn again.
 */
export function removeCopy(db, id, { index }) {
  const post = specOf(db, id);
  const { slides } = post.spec;
  slideNumber(slides, index, 'index');
  if (isEnd(slides, index)) throw invalid('The cover and the last slide cannot be removed.');
  const sameSlide = ({ id: _a, ...one }, { id: _b, ...other }) => isDeepStrictEqual(one, other); // a copy's id differs from its twin's
  const twin = [slides[index - 1], slides[index + 1]].some((s) => s !== undefined && sameSlide(s, slides[index]));
  if (!twin) throw invalid('Only an unchanged copy of a slide can be taken back. This slide has no copy next to it, or it was changed after it was copied.');
  if (slides.length <= MIN_SLIDES) throw invalid(`A post needs at least ${MIN_SLIDES} slides.`);
  return apply(db, id, post, slides.filter((_, i) => i !== index), {}, 'imagepost.uncopy', { index });
}

/**
 * Takes back the last change (the one in the undo list), when `specHash` is the hash of the post he is looking at: a post that
 * changed since (or was already undone) is refused and nothing is taken from the list. Like every slide edit it goes back to his
 * review (the approval is not restored) and is drawn again. Returns { post, job }.
 */
export function undoLast(db, id, { specHash }) {
  if (specHash !== getImagePost(db, id).specHash) throw conflict('This post changed. Look again, then undo.');
  specOf(db, id);
  return saveAndRedraw(db, id, () => restoreSpec(db, id));
}
