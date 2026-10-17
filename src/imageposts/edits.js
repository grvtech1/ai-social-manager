// Edits he makes on the post page that change the slides, after which they are drawn again (no AI): another of the
// AI's hooks on the cover, or a real photo on the cover (looks whose cover shows one) or as a slide of its own.
// Each goes through updateSpec, so a post already approved goes back to his review and a live one cannot change.
import { conflict, invalid } from '../core/errors.js';
import { enqueue } from '../jobs/queue.js';
import { MAX_SLIDES } from './spec.js';
import { getImagePost, updateSpec } from './store.js';
import { TEMPLATE_RULES } from './templates/rules.js';

const redraw = (db, id) => enqueue(db, { type: 'imagepost.make', payload: { postId: id, rewrite: false }, idempotencyKey: `imagepost-make:${id}`, allowRepeat: true, maxAttempts: 1 });

// Only a post he is looking at changes here: one set aside (rejected, failed) never comes back from a stale tab.
const EDIT_STATES = new Set(['review', 'approved']);
const STATE_NOTE = Object.freeze({
  published: 'This post is already published', publishing: 'This post is being published', generating: 'This post is still being made',
  rejected: 'This post was set aside', failed: 'This post did not finish',
});

function specOf(db, id) {
  const post = getImagePost(db, id);
  if (!post.spec) throw conflict('This post has no slides yet');
  if (!EDIT_STATES.has(post.state)) throw conflict(`${STATE_NOTE[post.state] ?? `This post is ${post.state}`}: it cannot change here`, 'Open the post that is waiting for your review.');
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
    if (!TEMPLATE_RULES[template]?.cover.includes('photo')) throw conflict(`The ${template} cover has no place for a photo`, 'Add it as a slide instead (or use the Breaking News look).');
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

/** Put another of the AI's hooks on the cover; the one it replaces joins the others. Returns { post, job }. */
export function swapHook(db, id, hook) {
  const post = specOf(db, id);
  const options = post.spec.hookOptions ?? [];
  if (typeof hook !== 'string' || !options.includes(hook)) throw invalid('That hook is not one of this post\'s other hooks');
  const [cover, ...rest] = post.spec.slides;
  const next = { ...post.spec, slides: [{ ...cover, hook }, ...rest], hookOptions: [cover.hook, ...options.filter((h) => h !== hook)] };
  const updated = updateSpec(db, id, next);
  db.audit('owner', 'imagepost.hook', id, { hook });
  return { post: updated, job: redraw(db, id) };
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
  const updated = updateSpec(db, id, { ...post.spec, slides: nextSlides });
  db.audit('owner', 'imagepost.photo', id, { assetId, use });
  return { post: updated, job: redraw(db, id) };
}
