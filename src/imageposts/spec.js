// Image posts (Instagram carousel, YouTube image post): what one post is made of, checked before
// anything is drawn or stored. Slides are READ, not heard: one idea per slide, short lines, and a
// news fact always carries the source it came from.
import { z } from 'zod';
import { ICON_NAMES } from './icons.js';

export const IMAGE_POST_KINDS = Object.freeze(['news', 'daily', 'work']);
export const MIN_SLIDES = 4;
export const MAX_SLIDES = 8;                 // Instagram allows 20; short carousels are finished more often
export const MAX_HASHTAGS = 5;
const CAPTION_MAX = 2100;                    // Instagram allows 2,200 with the hashtags; these leave room for them

// The slide fonts (Inter, Noto Sans Devanagari) have no emoji: an emoji would be drawn as an empty box.
const EMOJI = /\p{Extended_Pictographic}/u;
const LINK = /(https?:\/\/|www\.)/i;
const CONTROL = /[\u0000-\u001F\u007F]/;

const slideLine = (max) => z.string().trim().min(1).max(max)
  .refine((s) => !CONTROL.test(s), 'contains a control character')
  .refine((s) => !EMOJI.test(s), 'contains an emoji (the slide font cannot draw it)')
  .refine((s) => !LINK.test(s), 'contains a link (links do not work on an image; sources go in the caption)');
const optLine = (max) => slideLine(max).nullish();
const sourceIds = z.array(z.string().regex(/^s\d{1,2}$/)).max(4).default([]);
// A real icon from the app's own set (src/imageposts/icons.js); none = the slide picks one from its words.
const icon = z.enum(ICON_NAMES).nullish();

const slideSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cover'), badge: slideLine(18), hook: slideLine(80), sub: optLine(110), icon }),
  z.object({ type: z.literal('point'), heading: slideLine(60), body: slideLine(240), sourceIds, icon }),
  z.object({ type: z.literal('list'), heading: slideLine(60), items: z.array(slideLine(80)).min(2).max(4), sourceIds, icon, icons: z.array(z.enum(ICON_NAMES)).max(4).nullish() }),
  z.object({ type: z.literal('steps'), heading: slideLine(60), steps: z.array(slideLine(70)).min(2).max(4), icon }),
  z.object({ type: z.literal('prompt'), label: slideLine(40), prompt: slideLine(320), note: optLine(100), icon }),
  z.object({ type: z.literal('stat'), value: slideLine(14), label: slideLine(100), sourceIds, icon }),
  z.object({ type: z.literal('compare'), heading: optLine(60), beforeLabel: optLine(20), before: slideLine(110), afterLabel: optLine(20), after: slideLine(110) }),
  z.object({ type: z.literal('cta'), headline: slideLine(60), sub: optLine(100) }),
]);

const sourceSchema = z.object({
  id: z.string().regex(/^s\d{1,2}$/),
  url: z.string().url().refine((u) => /^https:\/\//i.test(u), 'must be an https link'),
  publisher: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  publishedAt: z.string().nullish(),
  evidenceId: z.string().nullish(),
});

const hashtag = z.string().trim().transform((s) => s.replace(/^#+/, ''))
  .refine((s) => /^[\p{L}\p{N}_]{2,40}$/u.test(s), 'hashtags are letters, digits or _ (2-40)')
  .transform((s) => `#${s}`);

export const imagePostSchema = z.object({
  kind: z.enum(IMAGE_POST_KINDS),
  language: z.enum(['hinglish', 'en', 'hi']).default('hinglish'),
  title: slideLine(90),
  slides: z.array(slideSchema).min(MIN_SLIDES).max(MAX_SLIDES),
  caption: z.string().trim().min(20).max(CAPTION_MAX)
    .refine((s) => !/[\u0000-\u0009\u000B-\u001F\u007F]/.test(s), 'contains a control character')
    .refine((s) => !LINK.test(s), 'contains a link (Instagram captions cannot link; name the source instead)'),
  hashtags: z.array(hashtag).max(MAX_HASHTAGS).default([]),
  sources: z.array(sourceSchema).max(5).default([]),
});

const FACT_SLIDES = new Set(['point', 'list', 'stat']);

/** Check a post: shape, then the rules a schema cannot say (order of slides, every news fact sourced). */
export function validateImagePost(input) {
  const parsed = imagePostSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'post'}: ${i.message}`) };
  }
  const post = parsed.data;
  const issues = [];
  const { slides } = post;
  if (slides[0].type !== 'cover') issues.push('slides.0: the first slide must be the cover');
  if (slides.at(-1).type !== 'cta') issues.push(`slides.${slides.length - 1}: the last slide must be the call to action (cta)`);
  if (slides.filter((s) => s.type === 'cover').length > 1) issues.push('only one cover slide');
  if (slides.filter((s) => s.type === 'cta').length > 1) issues.push('only one call to action (cta) slide');
  const known = new Set(post.sources.map((s) => s.id));
  if (known.size !== post.sources.length) issues.push('sources: two sources share an id');
  if (post.kind === 'news' && !post.sources.length) issues.push('sources: a news post needs at least one source');
  slides.forEach((s, i) => {
    for (const id of s.sourceIds ?? []) if (!known.has(id)) issues.push(`slides.${i}: cites ${id}, which is not in sources`);
    if (post.kind === 'news' && FACT_SLIDES.has(s.type) && !(s.sourceIds ?? []).length) issues.push(`slides.${i}: a news fact needs a source (sourceIds)`);
  });
  return issues.length ? { ok: false, issues } : { ok: true, value: post };
}

/** "*Gemini* ab reply" → [{w:'Gemini', accent:true}, {w:'ab', accent:false}, ...]; stars mark the coloured words. */
export function accentWords(text) {
  return String(text ?? '').trim().split(/\s+/).filter(Boolean).map((word) => {
    const m = word.match(/^\*(.+?)\*([?!.,:;]*)$/);
    return m ? { w: `${m[1]}${m[2]}`, accent: true } : { w: word.replace(/\*/g, ''), accent: false };
  });
}

/** Every line of text a slide shows (stars removed): for previews, search and checks. */
export function slideText(slide) {
  const plain = (s) => (s ? accentWords(s).map((x) => x.w).join(' ') : null);
  const parts = {
    cover: [slide.badge, plain(slide.hook), slide.sub],
    point: [slide.heading, slide.body],
    list: [slide.heading, ...(slide.items ?? [])],
    steps: [slide.heading, ...(slide.steps ?? [])],
    prompt: [slide.label, slide.prompt, slide.note],
    stat: [slide.value, slide.label],
    compare: [slide.heading, slide.beforeLabel, slide.before, slide.afterLabel, slide.after],
    cta: [slide.headline, slide.sub],
  }[slide.type] ?? [];
  return parts.filter(Boolean);
}

/** The text that goes with the pictures: the caption, then the hashtags on their own line. */
export function captionWithTags(post) {
  return post.hashtags?.length ? `${post.caption}\n\n${post.hashtags.join(' ')}` : post.caption;
}
