// Instagram's "AI info" label on a picture post. The tick is on by itself when a picture drawn into the slides is known
// to be made by AI; his own tick, once he has set it, wins. It is sent with the carousel (publishing/instagram.js).
import { conflict } from '../core/errors.js';
import { nowIso } from '../core/util.js';
import { mergeGeneration } from './document.js';
import { creatorFor, shotsFor } from './media.js';
import { getImagePost } from './store.js';

/** True when his creator photo or an added picture, as given to the renderer, is marked as made by AI. */
export const hasAiPicture = (creator, shots = {}) => Boolean(creator?.aiMade) || Object.values(shots).some((s) => s.aiMade);

const keep = (db, post, patch) => db.run('UPDATE image_posts SET generation_json = ?, updated_at = ? WHERE id = ?',
  JSON.stringify(mergeGeneration(post.generation, patch, { rewrite: false })), nowIso(), post.id);

/** Kept at each draw, so a picture changed in Settings afterwards says nothing about the slides already drawn. */
export const noteAiPicture = (db, id, aiPicture) => keep(db, getImagePost(db, id), { aiPicture });

/** A post drawn before this was kept is judged by the pictures it would be drawn with now. */
function judgedNow(db, settings, post) {
  if (!post.spec || post.importStatus) return false;       // imported artwork: the app drew no picture into it
  let shots = {};
  try {
    shots = shotsFor(db, post.spec);
  } catch {
    // an added picture is gone: the slides cannot be drawn again, and only his creator photo can still be judged
  }
  return hasAiPicture(creatorFor(db, settings), shots);
}

export function aiLabelFor(db, settings, post) {
  const { aiLabel, aiPicture } = post.generation ?? {};
  return aiLabel ?? aiPicture ?? judgedNow(db, settings, post);
}

export function setAiLabel(db, id, on) {
  const post = getImagePost(db, id);
  if (post.igPostedAt || post.igState?.carouselId || post.state === 'publishing') {
    throw conflict('The AI label can not be changed now.', 'Instagram already has this post, or is taking it. It keeps the label as it was sent.');
  }
  keep(db, post, { aiLabel: on });
  db.audit('owner', 'imagepost.ai_label', id, { on });
  return getImagePost(db, id);
}
