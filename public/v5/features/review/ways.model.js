// Where a check that is not passed is put right, as one link. Pure. A video from his recording is put right on the Edit screen, at the sentence
// that plays at the time the check names (`?at=` is read by features/edit/at.route.js); one made from a script on the script, the pictures or
// the captions; the words of the post on Post for both. No link where no screen of this app can change it.
import { WAYS } from '../../strings/en.verdict.js';
import { placesIn } from './jump.model.js';

const PUBLISHED_WORDS = new Set(['title.keyword', 'metadata.limits', 'instagram.caption_hashtags', 'youtube.chapters', 'content.links', 'disclosure.stock']);
// On his recording: what he can cut, hide, move or hear on Edit. `0` = it is about the start of the video.
const EDIT = Object.freeze({
  'recording.unheard': null, 'edit.over_words': null, 'effects.missing': null, 'captions.long': null, 'captions.gaps': null, 'captions.followed': null, 'captions.fit': null, 'captions.face_clearance': null,
  'audio.silence': null, 'critic.word_ends': null, 'critic.story': null, 'critic.static_stretch': null, 'critic.transitions': null, 'cuts.frames': null, 'quality.numbers': null,
  'series.length': null, 'video.duration': null, 'hook.rehook': 6, 'hook.length': 0, 'critic.first_word': 0, 'critic.first_frame_motion': 0,
});
const SCRIPT = /^(?:content|hook|writing|claims|language|cta|facts|package|post|series)\./;
const PICTURES = new Set(['critic.broll', 'demo.present', 'demo.real', 'demo.recording_fit', 'motion.fit', 'motion.quotes', 'pages.highlights', 'slides.fit', 'moves.warnings', 'critic.static_stretch']);

const link = (screen, id, label, more = '') => Object.freeze({ href: `${screen}${encodeURIComponent(id)}${more}`, label });

/** Made outside the app, or posted: no screen here changes this video. */
export const isFixed = (d) => Boolean(d.keepsFinishedReel || d.finishedVideo || d.item?.state === 'published');

/** { href, label } or null. d = GET /api/content/:id; workshop 'edit' (his recording) or 'make'. */
export function wayTo(d, check, workshop) {
  const id = d?.item?.id;
  if (!id) return null;
  if (PUBLISHED_WORDS.has(check.id)) return link('#/post/', id, WAYS.post);
  if (check.id === 'facebook.version') return link('#/post/', id, WAYS.facebook); // where the Facebook version is made and watched
  if (isFixed(d)) return null;
  if (workshop === 'edit') {
    if (!Object.hasOwn(EDIT, check.id)) return null;
    const at = placesIn(check.detail)[0]?.t ?? EDIT[check.id];
    return link('#/edit/', id, WAYS.edit, at === null ? '' : `?at=${at}`);
  }
  if (PICTURES.has(check.id)) return link('#/make/', id, WAYS.pictures);
  if (check.id.startsWith('captions.')) return link('#/captions/', id, WAYS.captions, '?from=check');
  return SCRIPT.test(check.id) ? link('#/script/', id, WAYS.script) : null;
}
