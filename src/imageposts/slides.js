// Which slides a post is drawn as. Pure: no drawing, no settings, no database, so a files-only check can use it.
import { TEMPLATE_RULES } from './templates/rules.js';

export const isTemplated = (post) => Boolean(post?.template && post.template !== 'classic');

/** The slides as drawn: where the template draws the call to action as a bar, it rides on the last content slide. */
export function templateSlides(post) {
  if (!TEMPLATE_RULES[post.template].ctaInline) return [...post.slides];
  return [...post.slides.slice(0, -2), { ...post.slides.at(-2), ctaBar: post.slides.at(-1) }];
}

/**
 * The slides as drawn: a news post gets a sources slide just before its call to action (a single picture is one slide, never
 * with it). A post in a template is drawn by its template (its sources sit on its slides; its call to action may be a bar on
 * the last slide).
 */
export function slidesForPost(post) {
  if (isTemplated(post)) return templateSlides(post);
  const slides = [...post.slides];
  if (post.kind === 'news' && post.format !== 'single' && (post.sources ?? []).length) slides.splice(slides.length - 1, 0, { type: 'sources' });
  return slides;
}

/**
 * The name of each drawn slide, parallel to slidesForPost: the slide's id, or legacy-<n> for a slide saved before ids
 * (n from 1 among the post's own slides); 'sources' for the Sources page; a call to action drawn as a bar keeps its host's.
 */
export function slideRefsForPost(post) {
  const named = { ...post, slides: post.slides.map((s, i) => ({ ...s, id: s.id ?? `legacy-${i + 1}` })) };
  return slidesForPost(named).map((s) => (s.type === 'sources' ? 'sources' : s.id));
}
