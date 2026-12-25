// One save for the whole post (slides, caption and hashtags together), made against the version he was looking at.
// It refuses a version that moved on, an approved post he has not agreed to take back, and a post that is live (the
// checks every other edit makes). Only changed slides send the post back to be drawn: a caption alone keeps the pictures.
import { conflict } from '../core/errors.js';
import { canonicalJson } from '../core/util.js';
import { redraw, specOf } from './edits.js';
import { assertNotImported, getImagePost, updateCaption, updateSpec } from './store.js';

/** The post he may save into: while it is being drawn a save is taken too (the draw gives way to the newest words, store.js writeRender). */
function postToSave(db, id) {
  const post = getImagePost(db, id);
  if (post.state !== 'generating') return specOf(db, id);
  if (!post.spec) throw conflict('This post has no slides yet');
  assertNotImported(post);
  return post;
}

const same = (a, b) => canonicalJson(a) === canonicalJson(b);

/** Returns { post, job }; job is null when only the caption or hashtags changed (the pictures stay) or nothing changed. */
export function saveDocument(db, id, { expectedHash, slides, caption, hashtags, takeBackApproval = false }) {
  const post = postToSave(db, id);
  if (post.specHash !== expectedHash) throw conflict('This post changed since you opened it', 'Open it again to see the latest version, then make your change.');
  const slidesChanged = !same(slides, post.spec.slides);
  const captionChanged = caption !== post.spec.caption || !same(hashtags, post.spec.hashtags);
  if (!slidesChanged && !captionChanged) return { post, job: null };
  if (post.state === 'approved' && takeBackApproval !== true) throw conflict('This post is approved, and saving a change takes the approval back', 'Confirm that, or leave the post as it is.');
  // A post being drawn has no pictures: whatever he changed, the draw must run again for the newest words.
  if (!slidesChanged && post.state !== 'generating') return { post: updateCaption(db, id, { caption, hashtags }), job: null };
  const updated = updateSpec(db, id, { ...post.spec, slides, caption, hashtags }, { action: 'document' });
  return { post: updated, job: redraw(db, id) };
}
